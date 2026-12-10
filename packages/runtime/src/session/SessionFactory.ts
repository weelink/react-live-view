import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Scope } from 'effect';

import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import type { HostTree } from '../renderer/HostTree.js';
import { diffHostTreeSnapshots } from '../renderer/HostTreeDiff.js';
import type { HostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createReactRenderer } from '../renderer/ReactRenderer.js';
import type { Session } from './Session.js';
import type { SessionConnection, SessionConnectionLease, SessionServerMessage } from './SessionConnection.js';
import { makeSessionConnectionLease } from './SessionConnection.js';
import type { SessionId } from './SessionId.js';

/**
 * Reports an unexpected error raised by a server-side event handler.
 *
 * @param error The error to report.
 */
const reportEventHandlerError = (error: unknown): void => {
  console.error('Unhandled error in a server-side React event handler.', error);
};

/**
 * Reports an error raised while delivering Host Tree updates.
 *
 * @param error The error to report.
 */
const reportDeliveryError = (error: unknown): void => {
  console.error('Failed to deliver a Session Host Tree update.', error);
};

/**
 * Reports an error raised while closing a transport connection.
 *
 * @param error The error to report.
 */
const reportConnectionCloseError = (error: unknown): void => {
  console.error('Failed to close a Session connection.', error);
};

/**
 * Closes a connection without allowing a transport error to escape.
 *
 * @param connection The connection to close.
 */
const closeConnection = (connection: SessionConnection): void => {
  try {
    connection.close();
  } catch (error) {
    reportConnectionCloseError(error);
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

interface ActiveConnection {
  readonly lease: SessionConnectionLease;
  readonly connection: SessionConnection;
}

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
   * Provides the default session factory.
   *
   * Each session receives its own persistent React renderer. The renderer
   * is unmounted and its active connection is closed when the session scope
   * is closed.
   */
  static readonly layer = Layer.succeed(
    SessionFactory,
    SessionFactory.of({
      make: (id) =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;

          let hostRevision = 0;
          let lastSnapshot: HostTreeSnapshot | undefined;
          let activeConnection: ActiveConnection | undefined;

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

              closeConnection(active.connection);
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
              reportDeliveryError(error);
            }
          };

          const renderer = yield* Effect.sync(() =>
            createReactRenderer({
              onCommit: publishCommit,
              onError: reportDeliveryError,
            })
          );

          lastSnapshot = createHostTreeSnapshot(renderer.getHostTree());

          yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => renderer.unmount())
          );

          yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => {
              const active = activeConnection;
              activeConnection = undefined;

              if (active !== undefined) {
                closeConnection(active.connection);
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
              closeConnection(previous.connection);
            }

            try {
              if (activeConnection === active) {
                sendToConnection(active, createSnapshotMessage());
              }
            } catch (error) {
              if (activeConnection === active) {
                activeConnection = undefined;
              }

              closeConnection(connection);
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
            closeConnection(active.connection);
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
                  reportEventHandlerError(error);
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
                    reportEventHandlerError(error);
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
            scope,
            attachConnection,
            detachConnection,
            sendSnapshot,
            dispatchEvent,
          } satisfies Session;
        }),
    })
  );
}
