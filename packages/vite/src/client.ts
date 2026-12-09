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

const RETRY_DELAYS = [250, 500, 1_000, 2_000] as const;

const browserInfo = (message: string): void => {
  console.info(`%c🟢 [react-live-view] %c${message}`, 'color: #16a34a; font-weight: bold', 'color: inherit');
};

const browserWarn = (message: string): void => {
  console.warn(`%c⚠️ [react-live-view] %c${message}`, 'color: #d97706; font-weight: bold', 'color: inherit');
};

const browserError = (message: string, error?: Error): void => {
  console.error(
    `%c❌ [react-live-view] %c${message}`,
    'color: #dc2626; font-weight: bold',
    'color: inherit',
    ...(error === undefined ? [] : [error])
  );
};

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
 * @throws If the connection fails or closes before opening.
 */
const waitForOpen = (socket: WebSocket): Promise<void> =>
  new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      socket.onopen = null;
      socket.onerror = null;
      socket.onclose = null;
    };

    const succeed = (): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      resolve();
    };

    const fail = (error: Error): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(error);
    };

    socket.onopen = succeed;

    socket.onerror = () => {
      fail(new Error('The Live View WebSocket connection failed to open.'));
    };

    socket.onclose = (event) => {
      fail(
        new Error(
          `The Live View WebSocket closed before opening ` +
            `(code: ${event.code}, reason: "${event.reason}", clean: ${event.wasClean}).`
        )
      );
    };
  });

/**
 * Opens a WebSocket, retrying failures that occur before the connection opens.
 *
 * @param url The absolute WebSocket URL.
 * @returns The successfully opened WebSocket.
 * @throws If all connection attempts fail.
 */
const openWebSocketWithRetry = async (url: string): Promise<WebSocket> => {
  for (let attempt = 0; ; attempt += 1) {
    let socket: WebSocket | undefined;

    try {
      socket = new WebSocket(url);
      await waitForOpen(socket);

      browserInfo(attempt === 0 ? 'WebSocket connected.' : `WebSocket connected after ${attempt + 1} attempts.`);

      return socket;
    } catch (cause) {
      socket?.close();

      if (attempt >= RETRY_DELAYS.length) {
        throw cause;
      }

      const delay = RETRY_DELAYS[attempt];

      browserWarn(`WebSocket connection attempt ${attempt + 1} failed. Retrying in ${delay} ms.`);

      await new Promise<void>((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }
};

/**
 * Starts the browser-side Live View runtime.
 *
 * @param options Browser initialization options.
 * @returns A handle for the active browser Session.
 */
export const startBrowserSession = async (options: BrowserSessionOptions = {}): Promise<BrowserSession> => {
  const reportError = (error: Error): void => {
    browserError(error.message, error);
    options.onError?.(error);
  };

  const bootstrap = readBootstrapPayload();
  const bootstrapScriptContent = document.getElementById('rlv-bootstrap')?.textContent ?? '';
  const store = new HostTreeStore(bootstrap.hostTree);

  const webSocketPath = options.webSocketPath ?? '/__rlv/ws';
  const webSocketUrl = createWebSocketUrl(webSocketPath, bootstrap.sessionId);
  const socket = await openWebSocketWithRetry(webSocketUrl);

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
    onError: reportError,
  });

  let closed = false;

  socket.onerror = () => {
    reportError(new Error('The Live View WebSocket encountered an error.'));
  };

  socket.onclose = (event) => {
    if (closed) {
      return;
    }

    const details = `code: ${event.code}, reason: "${event.reason}", clean: ${event.wasClean}`;

    if (event.code === 1000 || event.code === 1001) {
      browserInfo(`WebSocket closed normally (${details}).`);
      return;
    }

    reportError(new Error(`The Live View WebSocket closed unexpectedly (${details}).`));
  };

  socket.onmessage = (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'string') {
      reportError(new Error('The Live View WebSocket received a non-text message.'));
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

  return {
    store,

    close: () => {
      if (closed) {
        return;
      }

      browserInfo('Browser session closed.');
      closed = true;
      root.unmount();
      socket.close();
    },
  };
};
