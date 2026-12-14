import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Scope } from 'effect';

import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import type { HostTree } from '../renderer/HostTree.js';
import { diffHostTreeSnapshots } from '../renderer/HostTreeDiff.js';
import type { HostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createReactRenderer } from '../renderer/ReactRenderer.js';
import { SyncBindingRegistry } from '../sync-state/SyncBindingRegistry.js';
import type { Session } from './Session.js';
import type { SessionConnection, SessionConnectionLease, SessionServerMessage } from './SessionConnection.js';
import { makeSessionConnectionLease } from './SessionConnection.js';
import type { SessionId } from './SessionId.js';

interface ActiveConnection {
  readonly lease: SessionConnectionLease;
  readonly connection: SessionConnection;
}

type ErrorReporter = (message: string, error: unknown) => void;

/**
 * Creates and initializes the application resources owned by a session.
 *
 * The factory runs inside the session's scope. Resources acquired by its
 * effect therefore remain alive until that session is closed.
 *
 * @internal
 */
export class SessionFactory extends Context.Service<
  SessionFactory,
  {
    /**
     * Initializes a session.
     *
     * @param id The identifier assigned to the new session.
     * @returns The initialized session.
     */
    readonly make: (id: SessionId) => Effect.Effect<Session, unknown, Scope.Scope>;
  }
>()('@react-live-view/runtime/SessionFactory') {
  /**
   * Provides the default session factory with a supplied error reporter.
   *
   * Renderer callbacks remain synchronous, but all errors they encounter
   * are forwarded to the supplied reporter with their diagnostic context.
   * Asynchronous event-handler failures use the same reporting path.
   *
   * @param onError Receives a diagnostic message and the original error.
   * @returns A layer providing the session factory.
   *
   * @internal
   */
  static readonly layerWithErrorReporter = (onError: ErrorReporter) =>
    Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id) =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            const syncBindings = yield* SyncBindingRegistry.make;

            let hostRevision = 0;
            let lastSnapshot: HostTreeSnapshot | undefined;
            let activeConnection: ActiveConnection | undefined;

            const reportError = (message: string, error: unknown): void => {
              try {
                onError(message, error);
              } catch {
                // Error reporting must not interrupt renderer or cleanup work.
              }
            };

            const createSnapshotMessage = () => ({
              protocolVersion: 1 as const,
              type: 'host-tree-snapshot' as const,
              hostRevision,
              snapshot: lastSnapshot!,
            });

            const sendToConnection = (active: ActiveConnection, message: SessionServerMessage): void => {
              try {
                active.connection.send(message);
              } catch (error) {
                if (activeConnection === active) {
                  activeConnection = undefined;
                }

                closeConnection(active.connection, reportError);
                throw error;
              }
            };

            const publishCommit = (tree: HostTree): void => {
              try {
                const nextSnapshot = createHostTreeSnapshot(tree);

                if (lastSnapshot === undefined) {
                  lastSnapshot = nextSnapshot;
                  return;
                }

                const mutations = diffHostTreeSnapshots(lastSnapshot, nextSnapshot);

                lastSnapshot = nextSnapshot;

                if (mutations.length === 0) {
                  return;
                }

                hostRevision += 1;

                const active = activeConnection;

                if (active === undefined) {
                  return;
                }

                sendToConnection(active, {
                  protocolVersion: PROTOCOL_VERSION,
                  type: 'host-tree-commit',
                  commitId: randomUUID(),
                  hostRevision,
                  mutations,
                });
              } catch (error) {
                reportError('Failed to deliver a Session Host Tree update.', error);
              }
            };

            const renderer = yield* Effect.acquireRelease(
              Effect.sync(() =>
                createReactRenderer({
                  syncBindingRegistry: syncBindings,
                  onCommit: publishCommit,
                  onError: (error) => reportError('An unexpected Session runtime error occurred.', error),
                })
              ),
              (renderer) => Effect.sync(() => renderer.unmount())
            );

            lastSnapshot = createHostTreeSnapshot(renderer.getHostTree());

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                const active = activeConnection;
                activeConnection = undefined;

                if (active !== undefined) {
                  closeConnection(active.connection, reportError);
                }
              })
            );

            const sendSnapshot = (lease: SessionConnectionLease): void => {
              const active = activeConnection;

              if (active === undefined || active.lease !== lease) {
                return;
              }

              sendToConnection(active, createSnapshotMessage());
            };

            const attachConnection = (connection: SessionConnection): SessionConnectionLease => {
              const previous = activeConnection;
              const lease = makeSessionConnectionLease();
              const active = { lease, connection } satisfies ActiveConnection;

              // Replace the active attachment before closing the old one.
              // A late cleanup from the old connection cannot detach this one.
              activeConnection = active;

              if (previous !== undefined) {
                closeConnection(previous.connection, reportError);
              }

              try {
                if (activeConnection === active) {
                  sendToConnection(active, createSnapshotMessage());
                }
              } catch (error) {
                if (activeConnection === active) {
                  activeConnection = undefined;
                }

                closeConnection(connection, reportError);
                throw error;
              }

              return lease;
            };

            const detachConnection = (lease: SessionConnectionLease): void => {
              const active = activeConnection;

              if (active === undefined || active.lease !== lease) {
                return;
              }

              activeConnection = undefined;
              closeConnection(active.connection, reportError);
            };

            const dispatchEvent = (message: ClientEventMessage, lease: SessionConnectionLease): Effect.Effect<void> =>
              Effect.gen(function* () {
                const result = yield* Effect.sync(() => {
                  // A replaced connection must not dispatch events into this Session.
                  if (activeConnection?.lease !== lease) {
                    return undefined;
                  }

                  try {
                    return renderer.dispatchEvent(message.bindingId, message.event);
                  } catch (error) {
                    reportError('Unhandled error in a server-side React event handler.', error);
                    return undefined;
                  }
                });

                if (result === undefined || !result.dispatched || !isPromiseLike(result.result)) {
                  return;
                }

                const handlerFiber = Effect.tryPromise({
                  try: () => Promise.resolve(result.result),
                  catch: (error) => error,
                }).pipe(
                  Effect.catch((error) =>
                    Effect.sync(() => {
                      reportError('Unhandled error in a server-side React event handler.', error);
                    })
                  )
                );

                yield* Effect.forkIn(handlerFiber, scope, {
                  startImmediately: true,
                });
              });

            return {
              id,
              renderer,
              syncBindings,
              scope,
              attachConnection,
              detachConnection,
              sendSnapshot,
              dispatchEvent,
            } satisfies Session;
          }),
      })
    );

  /**
   * Provides the default session factory using console error reporting.
   *
   * Internal application handlers should prefer
   * {@link SessionFactory.layerWithErrorReporter} to route errors through
   * their configured error handler.
   */
  static readonly layer = SessionFactory.layerWithErrorReporter((message, error) => {
    console.error(message, error);
  });
}

/**
 * Closes a connection without allowing a transport error to escape.
 *
 * @param connection The transport adapter to close.
 * @param reportError Reports a failure to close the connection.
 */
const closeConnection = (connection: SessionConnection, reportError: ErrorReporter): void => {
  try {
    connection.close();
  } catch (error) {
    reportError('Failed to close a Session connection.', error);
  }
};

/**
 * Checks whether a handler result is Promise-like.
 *
 * @param value The value returned by an event handler.
 * @returns Whether the value has a callable `then` property.
 */
const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? 'then' in value && typeof (value as { readonly then?: unknown }).then === 'function'
    : false;
