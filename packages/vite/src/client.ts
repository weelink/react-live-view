import type { SerializableValue, SyncBindingCommit, SyncBindingId } from '@react-live-view/runtime/client';
import {
  type ClientCallMessage,
  type ClientCallResultMessage,
  type ClientEventMessage,
  encodeProtocolMessageJson,
  HostTreeClient,
  type HostTreeSnapshot,
  HostTreeStore,
  HostTreeView,
  PROTOCOL_VERSION,
  SyncBindingRegistry,
  validateHostTreeSnapshot,
} from '@react-live-view/runtime/client';
import { Effect, Exit, Scope } from 'effect';
import type { ComponentType } from 'react';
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

  /**
   * Resolves a stable client component identifier to its React component.
   *
   * The Vite integration supplies a generated registry in production.
   * When omitted, the runtime uses its development module loader.
   */
  readonly clientComponentResolver?: (componentId: string) => Promise<ComponentType<Record<string, unknown>>>;

  /** Receives initialization, protocol, and connection errors. */
  readonly onError?: (error: Error) => void;
}

/** A running browser-side Live View session. */
export interface BrowserSession {
  /** The browser-side Host Tree store. */
  readonly store: HostTreeStore;

  /** Closes the active WebSocket, stops reconnecting, and unmounts the React root. */
  readonly close: () => void;
}

interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: HostTreeSnapshot;
}

const RETRY_DELAYS = [250, 500, 1_000, 2_000] as const;
const MAX_PROTOCOL_MESSAGE_BYTES = 1_048_576;
const MAX_BUFFERED_AMOUNT_BYTES = 1_048_576;
const MAX_PENDING_CLIENT_CALLS = 64;

interface PendingClientCall {
  readonly nodeId: string;
  readonly method: string;
  readonly resolve: (value: SerializableValue) => void;
  readonly reject: (error: Error) => void;
}
/**
 * Returns an identifier for this JavaScript browser runtime.
 *
 * The identifier lives on the Window rather than in the bootstrap HTML,
 * cookies or sessionStorage. A duplicated tab gets a new Window and therefore
 * a new identifier, while HMR and WebSocket reconnects in the same tab reuse it.
 */
const getClientInstanceId = (): string => {
  const clientWindow = window as Window & { __reactLiveViewClientInstanceId?: string };

  if (clientWindow.__reactLiveViewClientInstanceId === undefined) {
    const randomBytes = new Uint8Array(16);
    window.crypto.getRandomValues(randomBytes);

    clientWindow.__reactLiveViewClientInstanceId = Array.from(randomBytes, (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
  }

  return clientWindow.__reactLiveViewClientInstanceId;
};

const createCallId = (): string => {
  const randomBytes = new Uint8Array(16);
  window.crypto.getRandomValues(randomBytes);

  return Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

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
 * @param clientId The browser runtime identifier used to distinguish duplicated tabs.
 * @returns An absolute WebSocket URL.
 */
const createWebSocketUrl = (path: string, sessionId: string, clientId: string): string => {
  const url = new URL(path, window.location.href);

  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('sessionId', sessionId);
  url.searchParams.set('clientId', clientId);

  return url.toString();
};

/**
 * Opens a WebSocket and waits until it is ready.
 *
 * The operation is interruptible. Interrupting the Effect removes its event
 * handlers and closes the socket.
 *
 * @param url The absolute WebSocket URL.
 * @param sockets The sockets owned by the browser Session.
 * @returns An Effect that resolves with the opened socket.
 */
const openWebSocket = (url: string, sockets: Set<WebSocket>): Effect.Effect<WebSocket, Error> =>
  Effect.callback<WebSocket, Error>((resume, signal) => {
    const socket = new WebSocket(url);
    sockets.add(socket);

    let settled = false;

    const cleanup = (): void => {
      socket.onopen = null;
      socket.onerror = null;
      socket.onclose = null;
      signal.removeEventListener('abort', abort);
    };

    const succeed = (): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      resume(Effect.succeed(socket));
    };

    const fail = (error: Error): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      sockets.delete(socket);
      resume(Effect.fail(error));
    };

    const abort = (): void => {
      cleanup();
      sockets.delete(socket);
      socket.close();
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

    signal.addEventListener('abort', abort, { once: true });

    return Effect.sync(() => {
      cleanup();
      sockets.delete(socket);
      socket.close();
    });
  });

/**
 * Opens the initial WebSocket, retrying failures up to five times.
 *
 * @param url The absolute WebSocket URL.
 * @param sockets The sockets owned by the browser Session.
 * @param attempt The current zero-based attempt.
 * @returns An Effect that resolves with the opened socket.
 */
const openWebSocketWithRetry = (url: string, sockets: Set<WebSocket>, attempt = 0): Effect.Effect<WebSocket, Error> =>
  Effect.catch(openWebSocket(url, sockets), (error) => {
    if (attempt >= RETRY_DELAYS.length) {
      return Effect.fail(error);
    }

    const delay = RETRY_DELAYS[attempt]!;

    return Effect.gen(function* () {
      browserWarn(`WebSocket connection attempt ${attempt + 1} failed. Retrying in ${delay} ms.`);
      yield* Effect.sleep(`${delay} millis`);

      const socket = yield* openWebSocketWithRetry(url, sockets, attempt + 1);

      browserInfo(`WebSocket connected after ${attempt + 2} attempts.`);

      return socket;
    });
  });

/**
 * Starts the browser-side Live View runtime.
 *
 * The browser Session owns a Scope containing its WebSocket connections,
 * synchronization registry, reconnect supervisor, and React root.
 *
 * @param options Browser initialization options.
 * @returns A handle for the active browser Session.
 */
export const startBrowserSession = async (options: BrowserSessionOptions = {}): Promise<BrowserSession> => {
  const reportError = (error: Error): void => {
    browserError(error.message, error);
    options.onError?.(error);
  };

  const reportSyncError = (error: unknown): void => {
    reportError(error instanceof Error ? error : new Error(String(error)));
  };

  const bootstrap = readBootstrapPayload();
  const bootstrapScriptContent = document.getElementById('rlv-bootstrap')?.textContent ?? '';
  const store = new HostTreeStore(bootstrap.hostTree);
  const pendingClientCalls = new Map<string, PendingClientCall>();

  const hasServerCapability = (nodeId: string, method: string): boolean => {
    const visit = (nodes: HostTreeSnapshot['root']): boolean => {
      for (const node of nodes) {
        if (
          node.type === 'client-component' &&
          node.id === nodeId &&
          (node.serverMethods ?? []).includes(method)
        ) {
          return true;
        }

        if (node.type !== 'text' && visit(node.children)) {
          return true;
        }
      }

      return false;
    };

    return visit(store.getSnapshot().root);
  };

  const rejectAllClientCalls = (reason: Error): void => {
    for (const pending of pendingClientCalls.values()) {
      pending.reject(reason);
    }
    pendingClientCalls.clear();
  };

  const rejectStaleClientCalls = (): void => {
    for (const [callId, pending] of pendingClientCalls) {
      if (!hasServerCapability(pending.nodeId, pending.method)) {
        pendingClientCalls.delete(callId);
        pending.reject(new Error('The Client Component server capability is no longer available.'));
      }
    }
  };

  const webSocketPath = options.webSocketPath ?? '/__rlv/ws';
  const clientId = getClientInstanceId();
  const webSocketUrl = createWebSocketUrl(webSocketPath, bootstrap.sessionId, clientId);

  const scope = Scope.makeUnsafe();
  const sockets = new Set<WebSocket>();

  let activeSocket: WebSocket | undefined;
  let connectionReady = false;
  let retryAttempt = 0;
  let root: Root | undefined;
  let client: HostTreeClient | undefined;

  const closeScope = (): void => {
    Effect.runFork(Scope.close(scope, Exit.void));
  };

  const sendNavigationLocation = (): void => {
    try {
      transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: 'navigation-location',
        pathname: window.location.pathname,
        search: window.location.search,
      });
    } catch (cause) {
      reportSyncError(cause);
    }
  };

  const handleNavigationClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const anchor = target.closest('a[data-rlv-link][href]');
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target !== '' || anchor.hasAttribute('download')) {
      return;
    }

    const destination = new URL(anchor.href, window.location.href);
    if (destination.origin !== window.location.origin || destination.hash !== window.location.hash) {
      return;
    }

    event.preventDefault();
    window.history.pushState(null, '', destination);
    sendNavigationLocation();
  };

  const handlePopState = (): void => sendNavigationLocation();

  const transport = {
    send: (message: Parameters<typeof encodeProtocolMessageJson>[0]) => {
      const socket = activeSocket;

      if (!connectionReady || socket === undefined || socket.readyState !== WebSocket.OPEN) {
        throw new Error('The Live View WebSocket is not ready to send messages.');
      }

      const encoded = encodeProtocolMessageJson(message);

      if (!encoded.ok) {
        throw encoded.error;
      }

      const messageBytes = new TextEncoder().encode(encoded.value).byteLength;
      if (messageBytes > MAX_PROTOCOL_MESSAGE_BYTES) {
        throw new Error(`The Live View protocol message exceeds the ${MAX_PROTOCOL_MESSAGE_BYTES}-byte limit.`);
      }
      if (socket.bufferedAmount + messageBytes > MAX_BUFFERED_AMOUNT_BYTES) {
        throw new Error(`The Live View WebSocket send buffer exceeds the ${MAX_BUFFERED_AMOUNT_BYTES}-byte limit.`);
      }

      socket.send(encoded.value);
    },
  };

  const callServerCapability = (
    nodeId: string,
    method: string,
    args: readonly SerializableValue[]
  ): Promise<SerializableValue> => {
    if (!hasServerCapability(nodeId, method)) {
      return Promise.reject(new Error('The Client Component server capability is no longer available.'));
    }

    if (pendingClientCalls.size >= MAX_PENDING_CLIENT_CALLS) {
      return Promise.reject(new Error('Too many Client Component server calls are pending.'));
    }

    const callId = createCallId();
    const message: ClientCallMessage = {
      protocolVersion: PROTOCOL_VERSION,
      type: 'client-call',
      callId,
      nodeId,
      method,
      args,
    };

    return new Promise<SerializableValue>((resolve, reject) => {
      pendingClientCalls.set(callId, { nodeId, method, resolve, reject });

      try {
        transport.send(message);
      } catch (cause) {
        pendingClientCalls.delete(callId);
        reject(cause instanceof Error ? cause : new Error('The Client Component server call could not be sent.'));
      }
    });
  };

  const handleClientCallResult = (message: ClientCallResultMessage): void => {
    const pending = pendingClientCalls.get(message.callId);

    if (pending === undefined) {
      return;
    }

    pendingClientCalls.delete(message.callId);

    if (!hasServerCapability(pending.nodeId, pending.method)) {
      pending.reject(new Error('The Client Component server capability is no longer available.'));
      return;
    }

    if ('error' in message) {
      pending.reject(new Error(message.error.message));
    } else {
      pending.resolve(message.result);
    }
  };

  /**
   * Sends a committed synchronized state change to the server.
   *
   * Browser-owned bindings publish authoritative values. Replica bindings
   * propose values for the server-owned binding.
   *
   * @param commit The committed binding change.
   */
  const handleSyncStateCommit = (commit: SyncBindingCommit<unknown>): void => {
    try {
      if (commit.role === 'owner') {
        transport.send({
          protocolVersion: PROTOCOL_VERSION,
          type: 'sync-binding-publish',
          bindingId: commit.id,
          revision: commit.snapshot.revision,
          value: commit.snapshot.value as SerializableValue,
        });
      } else {
        transport.send({
          protocolVersion: PROTOCOL_VERSION,
          type: 'sync-binding-propose',
          bindingId: commit.id,
          revision: commit.snapshot.revision,
          value: commit.snapshot.value as SerializableValue,
        });
      }
    } catch (cause) {
      reportSyncError(cause);
    }
  };

  /**
   * Registers a newly mounted browser-owned binding with the server.
   *
   * @param registration The binding registration.
   */
  const handleSyncBindingRegister = (registration: {
    readonly id: SyncBindingId;
    readonly role: 'owner' | 'replica';
    readonly snapshot: { readonly value: unknown; readonly revision: number };
  }): void => {
    if (registration.role !== 'owner') {
      return;
    }

    try {
      transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: 'sync-binding-register',
        bindingId: registration.id,
        owner: 'browser',
        revision: registration.snapshot.revision,
        value: registration.snapshot.value as SerializableValue,
      });
    } catch (cause) {
      reportSyncError(cause);
    }
  };

  /**
   * Unregisters a browser-owned binding when its component unmounts.
   *
   * @param id The binding identity.
   */
  const handleSyncBindingUnregister = (id: SyncBindingId): void => {
    try {
      transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: 'sync-binding-unregister',
        bindingId: id,
        owner: 'browser',
      });
    } catch (cause) {
      reportSyncError(cause);
    }
  };

  /**
   * Waits for a socket to close while processing its incoming messages.
   *
   * @param socket The opened WebSocket.
   * @param isReconnect Whether this is a replacement connection.
   * @returns An interruptible Effect that resolves with the connection readiness.
   */
  const waitForSocketClose = (socket: WebSocket, isReconnect: boolean): Effect.Effect<boolean> =>
    Effect.callback<boolean>((resume, signal) => {
      activeSocket = socket;
      connectionReady = !isReconnect;

      let settled = false;

      const cleanup = (): void => {
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        signal.removeEventListener('abort', abort);
      };

      const handleClose = (event?: CloseEvent): void => {
        if (settled) {
          return;
        }

        settled = true;
        sockets.delete(socket);

        const wasReady = connectionReady;

        const wasActiveSocket = activeSocket === socket;

        if (wasActiveSocket) {
          activeSocket = undefined;
          connectionReady = false;
          rejectAllClientCalls(new Error('The Live View connection closed before the server call completed.'));
        }

        cleanup();

        if (event !== undefined) {
          const details = `code: ${event.code}, reason: "${event.reason}", clean: ${event.wasClean}`;

          browserWarn(`WebSocket disconnected (${details}). Reconnecting.`);
        }

        resume(Effect.succeed(wasReady));
      };

      const abort = (): void => {
        cleanup();
      };

      socket.onclose = handleClose;

      socket.onerror = () => {
        reportError(new Error('The Live View WebSocket encountered an error.'));
      };

      socket.onmessage = (event: MessageEvent<unknown>) => {
        if (typeof event.data !== 'string') {
          reportError(new Error('The Live View WebSocket received a non-text message.'));
          return;
        }

        let messageType: unknown;
        let parsedMessage: Record<string, unknown> | undefined;

        try {
          const parsed: unknown = JSON.parse(event.data);

          if (parsed !== null && typeof parsed === 'object') {
            parsedMessage = parsed as Record<string, unknown>;
            messageType = parsedMessage.type;
          }
        } catch {
          // HostTreeClient reports malformed protocol messages.
        }

        if (messageType === 'navigation-command' && parsedMessage !== undefined) {
          const to = parsedMessage.to;
          const replace = parsedMessage.replace;

          if (typeof to !== 'string' || typeof replace !== 'boolean' || !to.startsWith('/') || to.startsWith('//')) {
            reportError(new Error('The server sent an invalid navigation command.'));
            return;
          }

          const destination = new URL(to, window.location.href);
          if (destination.origin !== window.location.origin) {
            reportError(new Error('The server sent a cross-origin navigation command.'));
            return;
          }

          if (replace) {
            window.history.replaceState(null, '', destination);
          } else {
            window.history.pushState(null, '', destination);
          }

          sendNavigationLocation();
          return;
        }

        const currentClient = client;

        if (currentClient === undefined) {
          reportError(new Error('The Live View Host Tree client is not initialized.'));
          return;
        }

        const result = currentClient.receiveJson(event.data);

        if (messageType === 'session-expired' && result.status !== 'invalid') {
          browserWarn('The server-side Session has expired. Closing the browser session.');
          closeScope();
          return;
        }

        if (
          messageType === 'host-tree-snapshot' &&
          (result.status === 'applied' || result.status === 'ignored') &&
          activeSocket === socket
        ) {
          connectionReady = true;
          retryAttempt = 0;
          sendNavigationLocation();

          if (isReconnect) {
            currentClient.reconcileSyncBindings();
            browserInfo('WebSocket connection restored.');
          }
        }
      };

      signal.addEventListener('abort', abort, { once: true });

      if (socket.readyState === WebSocket.CLOSED) {
        handleClose();
      }

      return Effect.sync(cleanup);
    });

  /**
   * Opens a replacement connection, retrying indefinitely.
   *
   * @returns An Effect that resolves with the next opened socket.
   */
  const reconnect = (): Effect.Effect<WebSocket> =>
    Effect.gen(function* () {
      const delay = RETRY_DELAYS[Math.min(retryAttempt, RETRY_DELAYS.length - 1)]!;

      yield* Effect.sleep(`${delay} millis`);

      const socket = yield* Effect.catch(openWebSocket(webSocketUrl, sockets), (error) => {
        retryAttempt += 1;

        browserWarn(`WebSocket reconnection failed: ${error.message}`);

        return reconnect();
      });

      browserInfo('WebSocket reconnected; waiting for the current Host Tree snapshot.');

      return socket;
    });

  /**
   * Supervises the active WebSocket and reconnects until interrupted.
   *
   * @param socket The currently opened WebSocket.
   * @param isReconnect Whether the socket is a replacement connection.
   * @returns An Effect that runs for the lifetime of the browser Session.
   */
  const superviseConnection = (socket: WebSocket, isReconnect: boolean): Effect.Effect<never> =>
    Effect.gen(function* () {
      const wasReady = yield* waitForSocketClose(socket, isReconnect);

      retryAttempt = wasReady ? 0 : retryAttempt + 1;

      const nextSocket = yield* reconnect();

      return yield* superviseConnection(nextSocket, true);
    });

  const setup = Effect.gen(function* () {
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        rejectAllClientCalls(new Error('The browser Live View session was closed.'));
        root?.unmount();
        root = undefined;

        activeSocket = undefined;
        connectionReady = false;

        for (const socket of sockets) {
          socket.close();
        }

        sockets.clear();
      })
    );

    window.addEventListener('popstate', handlePopState);
    document.addEventListener('click', handleNavigationClick);
    yield* Scope.addFinalizer(scope, Effect.sync(() => {
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('click', handleNavigationClick);
    }));

    // Create the registry once for the lifetime of this browser Session.
    const syncBindingRegistry = yield* Scope.provide(scope)(SyncBindingRegistry.make);

    // The client uses the same registry and is reused after WebSocket reconnects.
    client = new HostTreeClient({
      store,
      transport,
      syncBindingRegistry,
      onServerCallResult: handleClientCallResult,
      onError: reportError,
    });

    const unsubscribeServerCallStore = store.subscribe(rejectStaleClientCalls);
    yield* Scope.addFinalizer(scope, Effect.sync(unsubscribeServerCallStore));

    const initialSocket = yield* openWebSocketWithRetry(webSocketUrl, sockets);

    browserInfo('WebSocket connected.');

    root = hydrateRoot(
      document,
      createElement(HostTreeView, {
        store,
        serverSnapshot: bootstrap.hostTree,
        bootstrapScriptContent,
        clientComponentResolver: options.clientComponentResolver,
        onEvent: (message: ClientEventMessage) => transport.send(message),
        onServerCall: callServerCapability,
        syncBindingRegistry,
        onSyncBindingError: reportSyncError,
        onSyncStateCommit: handleSyncStateCommit,
        onSyncBindingRegister: handleSyncBindingRegister,
        onSyncBindingUnregister: handleSyncBindingUnregister,
      })
    );

    yield* Effect.forkIn(superviseConnection(initialSocket, false), scope);

    return {
      store,
      close: closeScope,
    };
  });

  try {
    return await Effect.runPromise(Scope.provide(scope)(setup));
  } catch (cause) {
    await Effect.runPromise(Scope.close(scope, Exit.void));

    throw cause;
  }
};
