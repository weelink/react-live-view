import { Deferred, Effect, Option, Queue } from 'effect';
import type * as Scope from 'effect/Scope';
import * as Socket from 'effect/socket/Socket';
import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { decodeProtocolMessageJson, encodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { Session } from '../session/Session.js';
import type { SessionConnection, SessionConnectionLease } from '../session/SessionConnection.js';
import type { SessionId } from '../session/SessionId.js';

const MAX_PROTOCOL_MESSAGE_BYTES = 1_048_576;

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
interface ConnectionAdapter {
  readonly events: Queue.Queue<ConnectionEvent>;
  readonly send: (data: string) => Effect.Effect<void, unknown>;
  readonly close: () => Effect.Effect<void, unknown>;
  readonly dispose: () => Effect.Effect<void>;
}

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
   * Checks whether a connection attempt still owns the Session before it attaches.
   *
   * @param sessionId The identifier of the Session.
   * @param token The identity token for this connection attempt.
   * @returns Whether this attempt is still the current connection.
   */
  readonly isCurrentConnection?: (sessionId: SessionId, token: object) => Effect.Effect<boolean, never, R>;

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
   * Connects an Effect Socket directly to a Session. Socket resources are
   * acquired in the connection Fiber's scope, attached to the Session scope.
   *
   * @param sessionId The identifier of the target Session.
   * @param socket The accepted Effect Socket.
   * @returns An Effect that attaches the socket.
   * @internal
   */
  readonly connectSocket: (sessionId: SessionId, socket: Socket.Socket) => Effect.Effect<void, never, R>;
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

  const connectWithSocket = (
    sessionId: SessionId,
    makeConnection: Effect.Effect<Option.Option<ConnectionAdapter>, never, Scope.Scope>,
    sendExpired: () => Effect.Effect<void>
  ) =>
    Effect.gen(function* () {
      const sessionOption = yield* options.getSession(sessionId);

      if (Option.isNone(sessionOption)) {
        yield* sendExpired();
        return;
      }

      const session = sessionOption.value;

      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const connectionToken = {};

          if (options.onConnect !== undefined) {
            const accepted = yield* options.onConnect(sessionId, connectionToken);

            if (!accepted) {
              yield* sendExpired();
              return;
            }
          }

          const connectionProgram = Effect.scoped(
            Effect.gen(function* () {
              // Restore SessionManager's disconnected-retention state even if
              // transport acquisition fails or produces no transport.
              yield* Effect.addFinalizer(() =>
                options.onDisconnect === undefined ? Effect.void : options.onDisconnect(sessionId, connectionToken)
              );

              const connectionOption = yield* makeConnection;
              if (Option.isNone(connectionOption)) {
                return;
              }
              const adapter = connectionOption.value;
              const queue = adapter.events;

              let lease: SessionConnectionLease | undefined;
              let closed = false;

              const enqueue = (event: ConnectionEvent): Effect.Effect<void> =>
                closed ? Effect.void : Effect.map(Queue.offer(queue, event), () => undefined);

              const connection: SessionConnection = {
                send: (message) =>
                  Effect.gen(function* () {
                    const encoded = encodeProtocolMessageJson(message);
                    if (!encoded.ok) {
                      reportError(encoded.error);
                      return;
                    }
                    yield* adapter.send(encoded.value);
                  }).pipe(
                    Effect.catch((error) =>
                      Effect.gen(function* () {
                        reportError(unwrapSocketError(error));
                        yield* enqueue({ type: 'close' });
                        yield* adapter.close().pipe(
                          Effect.catch((closeError) => Effect.sync(() => reportError(closeError)))
                        );
                      })
                    )
                  ),

                close: () =>
                  Effect.gen(function* () {
                    if (closed) {
                      return;
                    }
                    yield* adapter.close();
                    yield* enqueue({ type: 'close' });
                  }).pipe(Effect.catch((error) => Effect.sync(() => reportError(error)))),
              };

              // Register cleanup before acquiring transport listeners.
              // If any listener registration fails, already acquired listeners
              // are still released by the scope finalizer.
              yield* Effect.addFinalizer(() =>
                Effect.gen(function* () {
                  closed = true;
                  yield* adapter.dispose();
                  if (lease !== undefined) {
                    session.detachConnection(lease);
                  }
                })
              );

              // A newer connection attempt may have superseded this one while
              // the Socket reader and writer were being acquired.
              const isCurrentConnection =
                options.isCurrentConnection === undefined
                  ? true
                  : yield* options.isCurrentConnection(sessionId, connectionToken);

              if (!isCurrentConnection) {
                yield* adapter.close().pipe(
                  Effect.catch((error) => Effect.sync(() => reportError(error)))
                );
                return;
              }

              const attachedLease = yield* Effect.try({
                try: () => session.attachConnection(connection),
                catch: (error) => error,
              }).pipe(
                Effect.catch((error) =>
                  Effect.sync(() => {
                    reportError(error);
                    Effect.runFork(adapter.close());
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
                  yield* adapter.close();
                  return;
                }

                const decoded = decodeProtocolMessageJson(event.data);
                if (!decoded.ok) {
                  reportError(decoded.error);
                  yield* adapter.close();
                  return;
                }

                const message = decoded.value;

                switch (message.type) {
                  case 'navigation-location': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid navigation location message direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.location.set({ pathname: message.pathname, search: message.search }),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );
                    break;
                  }

                  case 'client-event': {
                    if (lease !== undefined) {
                      yield* session.dispatchEvent(message, lease);
                    }

                    break;
                  }

                  case 'client-call': {
                    if (lease !== undefined) {
                      yield* session.dispatchServerCall(message, lease);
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
                          Effect.gen(function* () {
                            reportError(error);
                            yield* adapter.close();
                          })
                        )
                      );
                    }

                    break;
                  }

                  case 'sync-binding-register': {
                    if (message.owner !== 'browser' || lease === undefined) {
                      reportError(new Error('Invalid synchronized state registration direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.registerRemoteSyncBinding?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-propose': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state proposal direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.proposeSyncBindingValue?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-publish': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state publication direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.publishRemoteSyncBindingValue?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-reconcile': {
                    if (lease === undefined) {
                      reportError(new Error('Invalid synchronized state reconciliation direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.reconcileRemoteSyncBindings?.(message, lease),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );

                    break;
                  }

                  case 'sync-binding-unregister': {
                    if (message.owner !== 'browser' || lease === undefined) {
                      reportError(new Error('Invalid synchronized state unregistration direction.'));
                      yield* adapter.close();
                      return;
                    }

                    yield* Effect.try({
                      try: () => session.unregisterRemoteSyncBinding?.(message, lease!),
                      catch: (error) => error,
                    }).pipe(
                      Effect.catch((error) =>
                        Effect.gen(function* () {
                          reportError(error);
                          yield* adapter.close();
                        })
                      )
                    );

                    break;
                  }

                  default: {
                    reportError(new Error(`Unexpected client-to-server protocol message: "${message.type}".`));

                    yield* adapter.close();
                    return;
                  }
                }
              }
            })
          );

          yield* Effect.forkIn(connectionProgram, session.scope, {
            startImmediately: true,
          });
        })
      );
    });

  return {
    connectSocket: (sessionId, socket) =>
      connectWithSocket(sessionId, makeSocketConnection(socket, reportError), () =>
        sendSocketSessionExpired(socket, reportError)
      ),
  };
};

/**
 * Sends the terminal Session-expired message directly through a Socket.
 *
 * This path is used before a Session scope exists, so it writes and closes
 * within one scoped Effect rather than starting connection Fibers.
 *
 * @param socket The accepted Effect Socket.
 * @param reportError The connection error reporter.
 * @returns An Effect that sends the terminal message and closes the Socket.
 */
const sendSocketSessionExpired = (socket: Socket.Socket, reportError: (error: unknown) => void): Effect.Effect<void> =>
  Effect.scoped(
    Effect.gen(function* () {
      // Socket.fromWebSocket starts its writer only after the reader is acquired.
      // Acquire the reader even though this terminal path does not consume frames.
      yield* socket.reader;
      const writer = yield* socket.writer;
      const encoded = encodeProtocolMessageJson({
        protocolVersion: PROTOCOL_VERSION,
        type: 'session-expired',
      });
      if (!encoded.ok) {
        reportError(encoded.error);
        return;
      }
      yield* writer.write(encoded.value);
      yield* writer.write(new Socket.CloseEvent());
    }).pipe(Effect.catch((error) => Effect.sync(() => reportError(error))))
  );

/** Acquires and supervises the Socket reader and writer in the Session scope. */
const unwrapSocketError = (error: unknown): unknown => {
  if (!Socket.isSocketError(error) || !('cause' in error.reason)) {
    return error;
  }

  const cause: unknown = error.reason.cause;
  if (cause instanceof Error) {
    return cause;
  }
  if (typeof cause === 'object' && cause !== null && 'error' in cause && cause.error instanceof Error) {
    return cause.error;
  }
  return error;
};

const makeSocketConnection = (
  socket: Socket.Socket,
  reportError: (error: unknown) => void
): Effect.Effect<Option.Option<ConnectionAdapter>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const reader = yield* socket.reader;
    const writer = yield* socket.writer;
    const events = yield* Queue.bounded<ConnectionEvent>(64);
    const outbound = yield* Queue.bounded<{
      readonly frame: string | Socket.CloseEvent;
      readonly written?: Deferred.Deferred<void, Socket.SocketError>;
    }>(64);
    let closed = false;
    let closing = false;
    // Every queued write races this signal so a writer failure also releases
    // callers whose frames were still waiting in the outbound queue.
    const writerFailure = yield* Deferred.make<void, Socket.SocketError>();
    const enqueue = (event: ConnectionEvent): Effect.Effect<void> =>
      Effect.map(Queue.offer(events, event), () => undefined);

    const writerProgram = Effect.gen(function* () {
      while (true) {
        const item = yield* Queue.take(outbound);
        yield* writer.write(item.frame).pipe(
          Effect.tap(() => (item.written === undefined ? Effect.void : Deferred.succeed(item.written, undefined))),
          Effect.tapError((error) => (item.written === undefined ? Effect.void : Deferred.fail(item.written, error)))
        );
        if (item.frame instanceof Socket.CloseEvent) {
          closed = true;
          yield* enqueue({ type: 'close' });
          return;
        }
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          closed = true;
          yield* Deferred.fail(writerFailure, error);
          yield* enqueue({
            type: 'error',
            error:
              unwrapSocketError(error) instanceof Error
                ? (unwrapSocketError(error) as Error)
                : new Error(String(unwrapSocketError(error))),
          });
          // The failure signal above releases pending send/close waiters before
          // the queue is shut down.
          yield* Queue.shutdown(outbound);
        })
      )
    );

    const readerProgram = Effect.gen(function* () {
      while (true) {
        const frames = yield* reader.pull;
        for (const frame of frames) {
          if (typeof frame !== 'string') {
            yield* enqueue({ type: 'error', error: new Error('The Live View WebSocket received a binary message.') });
            const written = yield* Deferred.make<void, Socket.SocketError>();
            yield* Queue.offer(outbound, { frame: new Socket.CloseEvent(1003, 'Text messages only.'), written });
            yield* Deferred.await(written);
            return;
          }
          if (new TextEncoder().encode(frame).byteLength > MAX_PROTOCOL_MESSAGE_BYTES) {
            yield* enqueue({
              type: 'error',
              error: new Error(`The Live View WebSocket message exceeds the ${MAX_PROTOCOL_MESSAGE_BYTES}-byte limit.`),
            });
            const written = yield* Deferred.make<void, Socket.SocketError>();
            yield* Queue.offer(outbound, {
              frame: new Socket.CloseEvent(1009, 'Message too large.'),
              written,
            });
            yield* Deferred.await(written);
            return;
          }
          yield* enqueue({ type: 'message', data: frame });
        }
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (!(Socket.isSocketError(error) && error.reason._tag === 'SocketCloseError')) {
            yield* enqueue({
              type: 'error',
              error:
                unwrapSocketError(error) instanceof Error
                  ? (unwrapSocketError(error) as Error)
                  : new Error(String(unwrapSocketError(error))),
            });
          }
          closed = true;
          yield* enqueue({ type: 'close' });
        })
      )
    );

    const scope = yield* Effect.scope;
    yield* Effect.forkIn(writerProgram, scope);
    yield* Effect.forkIn(readerProgram, scope);
    const close = (): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        if (closed || closing) {
          return;
        }
        closing = true;
        const written = yield* Deferred.make<void, Socket.SocketError>();
        yield* Queue.offer(outbound, { frame: new Socket.CloseEvent(), written });
        yield* Effect.race(Deferred.await(written), Deferred.await(writerFailure));
      });
    return Option.some({
      events,
      send: (data: string) =>
        Effect.gen(function* () {
          if (closed || closing) {
            return yield* Effect.fail(new Error('Cannot send on a closed WebSocket.'));
          }
          const written = yield* Deferred.make<void, Socket.SocketError>();
          yield* Queue.offer(outbound, { frame: data, written });
          yield* Effect.race(Deferred.await(written), Deferred.await(writerFailure));
        }),
      close,
      dispose: () => close().pipe(Effect.catch((error) => Effect.sync(() => reportError(error)))),
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportError(error);
        return Option.none();
      })
    )
  );
