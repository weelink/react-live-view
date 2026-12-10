import { Effect, Option, Queue } from 'effect';

import { decodeProtocolMessageJson, encodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { Session } from '../session/Session.js';
import type { SessionConnection, SessionConnectionLease } from '../session/SessionConnection.js';
import type { SessionId } from '../session/SessionId.js';
import type { SessionManager } from '../session/SessionManager.js';
import type { DuplexTransport } from './DuplexTransport.js';

/**
 * An event received from the underlying transport.
 *
 * @internal
 */
type ConnectionEvent =
  | {
      readonly type: 'message';
      readonly data: string;
    }
  | {
      readonly type: 'close';
    }
  | {
      readonly type: 'error';
      readonly error: Error;
    };

/**
 * Dependencies required by the Session connection handler.
 */
export interface SessionConnectionHandlerOptions {
  /**
   * Retrieves an active Session.
   *
   * The lookup is expressed as an Effect so it can participate in the
   * application's Effect runtime without introducing a Promise boundary.
   *
   * @param sessionId The identifier of the Session.
   * @returns An Effect containing the Session when it exists.
   */
  readonly getSession: (sessionId: SessionId) => Effect.Effect<Option.Option<Session>, never, SessionManager>;

  /** Reports unexpected connection or transport errors. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Handles transport connections associated with application Sessions.
 */
export interface SessionConnectionHandler {
  /**
   * Connects a transport to an existing Session.
   *
   * The returned Effect completes after the connection-processing Fiber has
   * been started. The Fiber is attached to the Session scope and is
   * interrupted automatically when that scope closes.
   *
   * Unknown Session identifiers cause the transport to be closed.
   *
   * @param sessionId The identifier of the target Session.
   * @param transport The bidirectional transport.
   * @returns An Effect that attaches the transport.
   */
  readonly connect: (sessionId: SessionId, transport: DuplexTransport) => Effect.Effect<void, never, SessionManager>;
}

/**
 * Creates a transport-independent, Effect-native Session connection handler.
 *
 * Incoming transport callbacks only enqueue events. A single Effect Fiber
 * consumes those events in order and dispatches them to the Session.
 *
 * @param options The Session lookup and optional error reporter.
 * @returns A handler that attaches transports to Sessions.
 */
export const createSessionConnectionHandler = (options: SessionConnectionHandlerOptions): SessionConnectionHandler => {
  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      // Error reporting must not prevent connection cleanup.
    }
  };

  const connect = (sessionId: SessionId, transport: DuplexTransport) =>
    Effect.gen(function* () {
      const sessionOption = yield* options.getSession(sessionId);

      if (Option.isNone(sessionOption)) {
        closeTransport(transport, reportError);
        return;
      }

      const session = sessionOption.value;

      const connectionProgram = Effect.scoped(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<ConnectionEvent>();

          let lease: SessionConnectionLease | undefined;
          let closed = false;

          const unsubscribe: Array<() => void> = [];

          const enqueue = (event: ConnectionEvent): void => {
            if (closed) {
              return;
            }

            Queue.offerUnsafe(queue, event);
          };

          const connection: SessionConnection = {
            send: (message) => {
              const encoded = encodeProtocolMessageJson(message);

              if (!encoded.ok) {
                throw encoded.error;
              }

              transport.send(encoded.value);
            },

            close: () => {
              if (closed) {
                return;
              }

              try {
                transport.close();
              } catch (error) {
                reportError(error);
              }

              enqueue({ type: 'close' });
            },
          };

          yield* Effect.sync(() => {
            unsubscribe.push(
              transport.onMessage((data) =>
                enqueue({
                  type: 'message',
                  data,
                })
              )
            );

            unsubscribe.push(
              transport.onClose(() =>
                enqueue({
                  type: 'close',
                })
              )
            );

            unsubscribe.push(
              transport.onError((error) =>
                enqueue({
                  type: 'error',
                  error,
                })
              )
            );
          });

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              closed = true;

              for (const removeListener of unsubscribe.splice(0)) {
                try {
                  removeListener();
                } catch (error) {
                  reportError(error);
                }
              }

              if (lease !== undefined) {
                session.detachConnection(lease);
              }
            })
          );

          lease = yield* Effect.sync(() => session.attachConnection(connection));

          while (true) {
            const event = yield* Queue.take(queue);

            if (event.type === 'close') {
              return;
            }

            if (event.type === 'error') {
              reportError(event.error);
              closeTransport(transport, reportError);
              return;
            }

            const decoded = decodeProtocolMessageJson(event.data);

            if (!decoded.ok) {
              reportError(decoded.error);
              closeTransport(transport, reportError);
              return;
            }

            const message = decoded.value;

            switch (message.type) {
              case 'client-event': {
                if (lease !== undefined) {
                  yield* session.dispatchEvent(message, lease);
                }

                break;
              }

              case 'request-host-tree-snapshot': {
                if (lease !== undefined) {
                  yield* Effect.try({
                    try: () => session.sendSnapshot(lease!),
                    catch: (error) => error,
                  }).pipe(
                    Effect.catch((error) =>
                      Effect.sync(() => {
                        reportError(error);
                        closeTransport(transport, reportError);
                      })
                    )
                  );
                }

                break;
              }

              default: {
                reportError(new Error(`Unexpected client-to-server protocol message: "${message.type}".`));

                closeTransport(transport, reportError);
                return;
              }
            }
          }
        })
      );

      yield* Effect.forkIn(connectionProgram, session.scope, {
        startImmediately: true,
      });
    });

  return { connect };
};

/**
 * Closes a transport without allowing close failures to escape.
 *
 * @param transport The transport to close.
 * @param reportError The error reporter.
 */
const closeTransport = (transport: DuplexTransport, reportError: (error: unknown) => void): void => {
  try {
    transport.close();
  } catch (error) {
    reportError(error);
  }
};
