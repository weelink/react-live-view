import { Effect, Exit, Option, Queue } from 'effect';
import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { decodeProtocolMessageJson, encodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { Session } from '../session/Session.js';
import type { SessionConnection, SessionConnectionLease } from '../session/SessionConnection.js';
import type { SessionId } from '../session/SessionId.js';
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
export interface SessionConnectionHandlerOptions<R = never> {
  /**
   * Retrieves an active Session.
   *
   * @param sessionId The identifier of the Session.
   * @returns An Effect containing the Session when it exists.
   */
  readonly getSession: (sessionId: SessionId) => Effect.Effect<Option.Option<Session>, never, R>;

  /**
   * Atomically registers a connection attempt with the Session manager.
   *
   * @param sessionId The identifier of the Session.
   * @param token The identity token for this connection attempt.
   * @returns Whether the Session is still active and accepted the connection.
   */
  readonly onConnect?: (sessionId: SessionId, token: object) => Effect.Effect<boolean, never, R>;

  /**
   * Marks the connection as disconnected if its token is still current.
   *
   * @param sessionId The identifier of the Session.
   * @param token The identity token for this connection.
   */
  readonly onDisconnect?: (sessionId: SessionId, token: object) => Effect.Effect<void, never, R>;

  /** Reports unexpected connection or transport errors. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Handles transport connections associated with application Sessions.
 */
export interface SessionConnectionHandler<R = never> {
  /**
   * Connects a transport to an existing Session.
   *
   * The returned Effect completes after the connection-processing Fiber has
   * been started. The Fiber is attached to the Session scope and is
   * interrupted automatically when that scope closes.
   *
   * Unknown or expired Session identifiers receive a terminal
   * `session-expired` protocol message before the transport is closed.
   *
   * @param sessionId The identifier of the target Session.
   * @param transport The bidirectional transport.
   * @returns An Effect that attaches the transport.
   */
  readonly connect: (sessionId: SessionId, transport: DuplexTransport) => Effect.Effect<void, never, R>;
}

/**
 * Creates a transport-independent, Effect-native Session connection handler.
 *
 * Incoming transport callbacks only enqueue events. A single Effect Fiber
 * consumes those events in order and dispatches them to the Session.
 *
 * @param options The Session lookup, lifecycle callbacks, and error reporter.
 * @returns A handler that attaches transports to Sessions.
 */
export const createSessionConnectionHandler = <R>(
  options: SessionConnectionHandlerOptions<R>
): SessionConnectionHandler<R> => {
  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      // Error reporting must not prevent connection cleanup.
    }
  };

  const sendSessionExpired = (transport: DuplexTransport): void => {
    const encoded = encodeProtocolMessageJson({
      protocolVersion: PROTOCOL_VERSION,
      type: 'session-expired',
    });

    if (encoded.ok) {
      try {
        transport.send(encoded.value);
      } catch (error) {
        reportError(error);
      }
    } else {
      reportError(encoded.error);
    }

    closeTransport(transport, reportError);
  };

  const connect = (sessionId: SessionId, transport: DuplexTransport) =>
    Effect.gen(function* () {
      const sessionOption = yield* options.getSession(sessionId);

      if (Option.isNone(sessionOption)) {
        sendSessionExpired(transport);
        return;
      }

      const session = sessionOption.value;

      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const connectionToken = {};

          if (options.onConnect !== undefined) {
            const accepted = yield* options.onConnect(sessionId, connectionToken);

            if (!accepted) {
              sendSessionExpired(transport);
              return;
            }
          }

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

              // Register cleanup before acquiring transport listeners.
              // If any listener registration fails, already acquired listeners
              // are still released by the scope finalizer.
              yield* Effect.addFinalizer(() =>
                Effect.gen(function* () {
                  closed = true;
                  closeTransport(transport, reportError);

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

                  if (options.onDisconnect !== undefined) {
                    yield* options.onDisconnect(sessionId, connectionToken);
                  }
                })
              );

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

              const attachedLease = yield* Effect.try({
                try: () => session.attachConnection(connection),
                catch: (error) => error,
              }).pipe(
                Effect.catch((error) =>
                  Effect.sync(() => {
                    reportError(error);
                    closeTransport(transport, reportError);
                    return undefined;
                  })
                )
              );

              if (attachedLease === undefined) {
                return;
              }

              lease = attachedLease;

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

                  case 'sync-binding-register': {
                    if (message.owner !== 'browser' || lease === undefined) {
                      reportError(new Error('Invalid synchronized state registration direction.'));
                      closeTransport(transport, reportError);
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.registerRemoteSyncBinding?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError(error);
                          closeTransport(transport, reportError);
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-propose': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state proposal direction.'));
                      closeTransport(transport, reportError);
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.proposeSyncBindingValue?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError(error);
                          closeTransport(transport, reportError);
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-publish': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state publication direction.'));
                      closeTransport(transport, reportError);
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.publishRemoteSyncBindingValue?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError(error);
                          closeTransport(transport, reportError);
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-reconcile': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state reconciliation direction.'));
                      closeTransport(transport, reportError);
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.reconcileRemoteSyncBindings?.(message, lease),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError(error);
                          closeTransport(transport, reportError);
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-unregister': {
                    if (message.owner !== 'browser' || lease === undefined) {
                      reportError(new Error('Invalid synchronized state unregistration direction.'));
                      closeTransport(transport, reportError);
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.unregisterRemoteSyncBinding?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError(error);
                          closeTransport(transport, reportError);
                        })
                      )
                    );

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

          yield* Effect.onExit(
            Effect.forkIn(connectionProgram, session.scope, {
              startImmediately: true,
            }),
            (exit) =>
              Exit.isFailure(exit) && options.onDisconnect !== undefined
                ? options.onDisconnect(sessionId, connectionToken)
                : Effect.void
          );
        })
      );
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
