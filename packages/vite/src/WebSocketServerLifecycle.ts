import { WebSocket, type WebSocket as WebSocketClient, type WebSocketServer } from 'ws';

const DEFAULT_GRACEFUL_CLOSE_TIMEOUT_MS = 1_000;
const DEFAULT_FORCED_CLOSE_TIMEOUT_MS = 1_000;
const SHUTDOWN_CLOSE_CODE = 1001;
const SHUTDOWN_CLOSE_REASON = 'Server shutting down.';

export interface WebSocketServerShutdownOptions {
  /** Maximum time to wait for clients to complete the close handshake. */
  readonly gracefulTimeoutMs?: number;

  /** Maximum time to wait after forcibly terminating remaining clients. */
  readonly forcedTimeoutMs?: number;

  /** Receives unexpected errors raised while closing clients or the server. */
  readonly onError?: (error: unknown) => void;
}

const waitForClose = async (closed: Promise<boolean>, timeoutMs: number): Promise<boolean | undefined> => {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      closed,
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
};

const terminate = (client: WebSocketClient, onError: (error: unknown) => void): void => {
  try {
    client.terminate();
  } catch (error) {
    onError(error);
  }
};

/**
 * Stops a WebSocket server and waits for its tracked clients to close.
 *
 * Clients first receive a normal going-away close frame. Clients that do not
 * finish the handshake within the grace period are terminated. Both waits are
 * bounded so a stuck client cannot prevent application runtime cleanup.
 *
 * The server stops accepting new connections before any client is closed.
 *
 * @param server The WebSocket server to close.
 * @param options Shutdown timeouts and error reporting.
 */
export const closeWebSocketServer = async (
  server: WebSocketServer,
  options: WebSocketServerShutdownOptions = {}
): Promise<void> => {
  const gracefulTimeoutMs = options.gracefulTimeoutMs ?? DEFAULT_GRACEFUL_CLOSE_TIMEOUT_MS;
  const forcedTimeoutMs = options.forcedTimeoutMs ?? DEFAULT_FORCED_CLOSE_TIMEOUT_MS;
  const onError = options.onError ?? (() => {});

  if (!Number.isFinite(gracefulTimeoutMs) || gracefulTimeoutMs < 0) {
    throw new RangeError('The graceful WebSocket shutdown timeout must be a finite non-negative number.');
  }

  if (!Number.isFinite(forcedTimeoutMs) || forcedTimeoutMs < 0) {
    throw new RangeError('The forced WebSocket shutdown timeout must be a finite non-negative number.');
  }

  const closed = new Promise<boolean>((resolve) => {
    try {
      // Calling close first prevents the server from accepting additional
      // upgrades while the existing clients perform their close handshakes.
      server.close((error) => {
        if (error !== undefined) {
          onError(error);
          resolve(false);
        } else {
          resolve(true);
        }
      });
    } catch (error) {
      onError(error);
      resolve(false);
    }
  });

  for (const client of server.clients) {
    try {
      if (client.readyState === WebSocket.OPEN) {
        client.close(SHUTDOWN_CLOSE_CODE, SHUTDOWN_CLOSE_REASON);
      } else if (client.readyState === WebSocket.CONNECTING) {
        // A tracked client should normally already be open, but do not leave
        // a connection attempt alive if shutdown catches it mid-handshake.
        terminate(client, onError);
      }
    } catch (error) {
      onError(error);
      terminate(client, onError);
    }
  }

  if ((await waitForClose(closed, gracefulTimeoutMs)) === true) {
    return;
  }

  for (const client of server.clients) {
    terminate(client, onError);
  }

  if ((await waitForClose(closed, forcedTimeoutMs)) !== true) {
    onError(
      new Error(
        `The WebSocket server did not close within ${forcedTimeoutMs}ms after its remaining clients were terminated.`
      )
    );
  }
};
