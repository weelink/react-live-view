import {
  type ClientEventMessage,
  encodeProtocolMessageJson,
  HostTreeClient,
  type HostTreeSnapshot,
  HostTreeStore,
  HostTreeView,
  PROTOCOL_VERSION,
  validateHostTreeSnapshot,
} from '@react-live-view/runtime/client';
import { createElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';

/** Options for starting a browser-side Live View session. */
export interface BrowserSessionOptions {
  /**
   * WebSocket endpoint path.
   *
   * @defaultValue `/__rlv/ws`
   */
  readonly webSocketPath?: string;

  /** Receives initialization, protocol, and connection errors. */
  readonly onError?: (error: Error) => void;
}

/** A running browser-side Live View session. */
export interface BrowserSession {
  /** The browser-side Host Tree store. */
  readonly store: HostTreeStore;

  /** Closes the WebSocket and unmounts the React root. */
  readonly close: () => void;
}

interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: HostTreeSnapshot;
}

/**
 * Reads and validates the bootstrap payload embedded in the document.
 *
 * @returns The validated bootstrap payload.
 * @throws If the bootstrap element is missing or invalid.
 */
const readBootstrapPayload = (): BootstrapPayload => {
  const element = document.getElementById('rlv-bootstrap');

  if (element === null) {
    throw new Error('The document does not contain the Live View bootstrap element.');
  }

  const content = element.textContent;

  if (content === null || content.length === 0) {
    throw new Error('The Live View bootstrap element is empty.');
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch (cause) {
    throw new Error('The Live View bootstrap payload is not valid JSON.', { cause });
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('The Live View bootstrap payload must be an object.');
  }

  const payload = parsed as Record<string, unknown>;

  if (payload.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported Live View protocol version: ${String(payload.protocolVersion)}.`);
  }

  if (typeof payload.sessionId !== 'string' || payload.sessionId.length === 0) {
    throw new Error('The Live View bootstrap payload has no valid Session ID.');
  }

  const decodedSnapshot = validateHostTreeSnapshot(payload.hostTree);

  if (!decodedSnapshot.ok) {
    throw new Error('The Live View bootstrap payload contains an invalid Host Tree snapshot.', {
      cause: decodedSnapshot.error,
    });
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    sessionId: payload.sessionId,
    hostTree: decodedSnapshot.value,
  };
};

/**
 * Creates the WebSocket URL for the current document and Session.
 *
 * @param path The configured WebSocket endpoint path.
 * @param sessionId The Session identifier from the bootstrap payload.
 * @returns An absolute WebSocket URL.
 */
const createWebSocketUrl = (path: string, sessionId: string): string => {
  const url = new URL(path, window.location.href);

  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('sessionId', sessionId);

  return url.toString();
};

/**
 * Waits until a WebSocket connection has opened.
 *
 * @param socket The WebSocket being opened.
 */
const waitForOpen = (socket: WebSocket): Promise<void> =>
  new Promise((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('The Live View WebSocket connection failed to open.'));
    socket.onclose = () => reject(new Error('The Live View WebSocket connection closed before opening.'));
  });

/**
 * Starts the browser-side Live View runtime.
 *
 * @param options Browser initialization options.
 * @returns A handle for the active browser Session.
 */
export const startBrowserSession = async (options: BrowserSessionOptions = {}): Promise<BrowserSession> => {
  const onError = options.onError ?? ((error: Error) => console.error(error));
  const bootstrap = readBootstrapPayload();
  const bootstrapScriptContent = document.getElementById('rlv-bootstrap')?.textContent ?? '';
  const store = new HostTreeStore(bootstrap.hostTree);

  const webSocketPath = options.webSocketPath ?? '/__rlv/ws';
  const socket = new WebSocket(createWebSocketUrl(webSocketPath, bootstrap.sessionId));

  try {
    await waitForOpen(socket);
  } catch (cause) {
    socket.close();
    throw cause;
  }

  const transport = {
    send: (message: Parameters<typeof encodeProtocolMessageJson>[0]) => {
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error('The Live View WebSocket is not open.');
      }

      const encoded = encodeProtocolMessageJson(message);

      if (!encoded.ok) {
        throw encoded.error;
      }

      socket.send(encoded.value);
    },
  };

  const client = new HostTreeClient({
    store,
    transport,
    onError,
  });

  socket.onerror = () => onError(new Error('The Live View WebSocket encountered an error.'));
  socket.onclose = () => onError(new Error('The Live View WebSocket connection closed.'));
  socket.onmessage = (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'string') {
      onError(new Error('The Live View WebSocket received a non-text message.'));
      return;
    }

    client.receiveJson(event.data);
  };

  let root: Root;

  try {
    root = hydrateRoot(
      document,
      createElement(HostTreeView, {
        store,
        serverSnapshot: bootstrap.hostTree,
        bootstrapScriptContent,
        onEvent: (message: ClientEventMessage) => transport.send(message),
      })
    );
  } catch (cause) {
    socket.close();
    throw cause;
  }

  let closed = false;

  return {
    store,

    close: () => {
      if (closed) {
        return;
      }

      closed = true;
      root.unmount();
      socket.close();
    },
  };
};
