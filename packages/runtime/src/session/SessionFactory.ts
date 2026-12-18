import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Option, Queue, Scope } from 'effect';

import type {
  ClientCallMessage,
  ClientCallResultMessage,
  ClientEventMessage,
  SyncBindingProposeMessage,
  SyncBindingPublishMessage,
  SyncBindingReconcileMessage,
  SyncBindingRegisterMessage,
  SyncBindingUnregisterMessage,
} from '../protocol/MessageSchema.js';
import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { encodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { SerializableValue } from '../protocol/HostTreeSchema.js';
import type { HostTree } from '../renderer/HostTree.js';
import { diffHostTreeSnapshots } from '../renderer/HostTreeDiff.js';
import type { HostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { createReactRenderer } from '../renderer/ReactRenderer.js';
import { ReducerBindingRegistry, type ReducerBindingRegistryService } from '../sync-reducer/ReducerBindingRegistry.js';
import { SyncBinding, type SyncBindingLifecycle } from '../sync-state/SyncBinding.js';
import type { SyncBindingId } from '../sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../sync-state/SyncBindingRegistry.js';
import type { Session } from './Session.js';
import type { SessionConnection, SessionConnectionLease, SessionServerMessage } from './SessionConnection.js';
import { makeSessionConnectionLease } from './SessionConnection.js';
import type { SessionId } from './SessionId.js';
import { createLocationStore, type BrowserLocation } from '../navigation/LocationStore.js';

interface ActiveConnection {
  readonly lease: SessionConnectionLease;
  readonly connection: SessionConnection;
}

type ErrorReporter = (message: string, error: unknown) => void;

const MAX_PROTOCOL_MESSAGE_BYTES = 1_048_576;

const createBindingRegisterMessage = (binding: SyncBindingLifecycle): SyncBindingRegisterMessage => {
  const snapshot = binding.getSnapshot();

  return {
    protocolVersion: PROTOCOL_VERSION,
    type: 'sync-binding-register',
    bindingId: binding.id,
    owner: 'server',
    revision: snapshot.revision,
    value: snapshot.value as SyncBindingRegisterMessage['value'],
  };
};

const createBindingPublishMessage = (
  bindingId: SyncBindingId,
  snapshot: { readonly value: unknown; readonly revision: number }
): SyncBindingPublishMessage => ({
  protocolVersion: PROTOCOL_VERSION,
  type: 'sync-binding-publish',
  bindingId,
  revision: snapshot.revision,
  value: snapshot.value as SyncBindingPublishMessage['value'],
});

/**
 * Creates and initializes the application resources owned by a session.
 *
 * @internal
 */
export class SessionFactory extends Context.Service<
  SessionFactory,
  {
    /** Initializes a session. */
    readonly make: (
      id: SessionId,
      userId: string | null,
      userReducerBindings: ReducerBindingRegistryService,
      applicationReducerBindings: ReducerBindingRegistryService,
      initialLocation?: BrowserLocation
    ) => Effect.Effect<Session, unknown, Scope.Scope>;
  }
>()('@react-live-view/runtime/SessionFactory') {
  /**
   * Provides the session factory with a supplied error reporter.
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
        make: (
          id,
          userId,
          userReducerBindings,
          applicationReducerBindings,
          initialLocation = { pathname: '/', search: '' }
        ) =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            const location = createLocationStore(initialLocation);
            const syncBindings = yield* SyncBindingRegistry.make;
            const reducerBindings = yield* ReducerBindingRegistry.make;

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

            const outbound = yield* Queue.bounded<{
              readonly active: ActiveConnection;
              readonly message: SessionServerMessage;
            }>(256);

            // One scoped sender preserves ordering and lets Effect Socket apply
            // backpressure without blocking React renderer callbacks.
            yield* Effect.forkIn(
              Effect.forever(
                Effect.gen(function* () {
                  const item = yield* Queue.take(outbound);
                  if (activeConnection === item.active) {
                    yield* item.active.connection.send(item.message).pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => {
                          reportError('Failed to send a Session message.', error);
                          // A send may fail after a replacement connection has
                          // already been attached. Only retire the connection whose
                          // write failed; never close its replacement.
                          if (activeConnection === item.active) {
                            activeConnection = undefined;
                            Effect.runFork(item.active.connection.close());
                          }
                        })
                      )
                    );
                  }
                })
              ),
              scope,
              { startImmediately: true }
            );

            const sendToConnection = (active: ActiveConnection, message: SessionServerMessage): void => {
              if (activeConnection !== active) {
                return;
              }
              if (!Queue.offerUnsafe(outbound, { active, message })) {
                // Do not silently lose protocol state. Force reconnect so the
                // client receives a complete Host Tree and binding snapshot.
                activeConnection = undefined;
                reportError(
                  'The Session outbound mailbox is full; closing the connection for recovery.',
                  new Error('Outbound mailbox capacity exceeded.')
                );
                Effect.runFork(active.connection.close());
              }
            };

            const sendClientCallError = (active: ActiveConnection, callId: string): void => {
              const message: ClientCallResultMessage = {
                protocolVersion: PROTOCOL_VERSION,
                type: 'client-call-result',
                callId,
                error: { message: 'Server capability call failed.' },
              };

              sendToConnection(active, message);
            };

            const sendClientCallResult = (active: ActiveConnection, callId: string, value: unknown): void => {
              const message: ClientCallResultMessage = {
                protocolVersion: PROTOCOL_VERSION,
                type: 'client-call-result',
                callId,
                result: (value === undefined ? null : value) as SerializableValue,
              };
              const encoded = encodeProtocolMessageJson(message);

              if (!encoded.ok) {
                reportError('A Client Component server capability returned a non-serializable result.', encoded.error);
                sendClientCallError(active, callId);
                return;
              }

              const resultBytes = new TextEncoder().encode(encoded.value).byteLength;
              if (resultBytes > MAX_PROTOCOL_MESSAGE_BYTES) {
                reportError(
                  'A Client Component server capability returned a result that exceeds the protocol message limit.',
                  new Error(`The result exceeds ${MAX_PROTOCOL_MESSAGE_BYTES} bytes.`)
                );
                sendClientCallError(active, callId);
                return;
              }

              sendToConnection(active, message);
            };

            const createSnapshotMessage = (): SessionServerMessage => ({
              protocolVersion: PROTOCOL_VERSION,
              type: 'host-tree-snapshot' as const,
              hostRevision,
              snapshot: lastSnapshot!,
            });

            const sendServerOwnedBindings = (active: ActiveConnection): void => {
              const bindings = Effect.runSync(syncBindings.getBindings());

              for (const binding of bindings) {
                if (binding.role !== 'owner') {
                  continue;
                }

                sendToConnection(active, createBindingRegisterMessage(binding));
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

                if (active !== undefined) {
                  sendToConnection(active, {
                    protocolVersion: PROTOCOL_VERSION,
                    type: 'host-tree-commit',
                    commitId: randomUUID(),
                    hostRevision,
                    mutations,
                  });
                }
              } catch (error) {
                reportError('Failed to deliver a Session Host Tree update.', error);
              }
            };

            const onSyncBindingRegister = (registration: {
              readonly id: SyncBindingId;
              readonly snapshot: { readonly value: unknown; readonly revision: number };
            }): void => {
              const active = activeConnection;

              if (active === undefined) {
                return;
              }

              try {
                sendToConnection(active, {
                  protocolVersion: PROTOCOL_VERSION,
                  type: 'sync-binding-register',
                  bindingId: registration.id,
                  owner: 'server',
                  revision: registration.snapshot.revision,
                  value: registration.snapshot.value as SyncBindingRegisterMessage['value'],
                });
              } catch (error) {
                reportError('Failed to register a server-owned synchronized state binding.', error);
              }
            };

            const onSyncBindingUnregister = (bindingId: SyncBindingId): void => {
              const active = activeConnection;

              if (active === undefined) {
                return;
              }

              try {
                sendToConnection(active, {
                  protocolVersion: PROTOCOL_VERSION,
                  type: 'sync-binding-unregister',
                  bindingId,
                  owner: 'server',
                });
              } catch (error) {
                reportError('Failed to unregister a server-owned synchronized state binding.', error);
              }
            };

            const onSyncStateCommit = (commit: {
              readonly id: SyncBindingId;
              readonly role: 'owner' | 'replica';
              readonly snapshot: { readonly value: unknown; readonly revision: number };
            }): void => {
              if (commit.role !== 'owner') {
                return;
              }

              const active = activeConnection;

              if (active === undefined) {
                return;
              }

              try {
                sendToConnection(active, createBindingPublishMessage(commit.id, commit.snapshot));
              } catch (error) {
                reportError('Failed to publish a server-owned synchronized state binding.', error);
              }
            };

            const renderer = yield* Effect.acquireRelease(
              Effect.sync(() =>
                createReactRenderer({
                  syncBindingRegistry: syncBindings,
                  reducerBindingRegistry: reducerBindings,
                  userReducerBindingRegistry: userReducerBindings,
                  applicationReducerBindingRegistry: applicationReducerBindings,
                  userId,
                  locationStore: location,
                  onNavigate: (to, replace = false) => {
                    if (!to.startsWith('/') || to.startsWith('//')) {
                      throw new TypeError('A server navigation target must be an absolute same-origin path.');
                    }

                    const active = activeConnection;
                    if (active !== undefined) {
                      sendToConnection(active, {
                        protocolVersion: PROTOCOL_VERSION,
                        type: 'navigation-command',
                        to,
                        replace,
                      });
                    }
                  },
                  onCommit: publishCommit,
                  onSyncBindingRegister,
                  onSyncBindingUnregister,
                  onSyncStateCommit,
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

              activeConnection = active;

              if (previous !== undefined) {
                closeConnection(previous.connection, reportError);
              }

              try {
                if (activeConnection === active) {
                  sendToConnection(active, createSnapshotMessage());
                  sendServerOwnedBindings(active);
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

            const dispatchServerCall = (message: ClientCallMessage, lease: SessionConnectionLease): Effect.Effect<void> =>
              Effect.gen(function* () {
                const active = activeConnection;

                if (active === undefined || active.lease !== lease) {
                  return;
                }

                let invocation: ReturnType<typeof renderer.dispatchServerCall>;

                try {
                  invocation = renderer.dispatchServerCall(message.nodeId, message.method, message.args);
                } catch (error) {
                  reportError('Unhandled error in a Client Component server capability.', error);
                  sendClientCallError(active, message.callId);
                  return;
                }

                if (!invocation.dispatched) {
                  sendClientCallError(active, message.callId);
                  return;
                }

                // Application work is supervised by the Session scope but does
                // not hold up the ordered inbound connection loop.
                const callFiber = Effect.tryPromise({
                  try: () => Promise.resolve(invocation.result),
                  catch: (error) => error,
                }).pipe(
                  Effect.flatMap((result) =>
                    Effect.sync(() => {
                      if (activeConnection !== active) {
                        return;
                      }

                      // A component may have unmounted or had its capability
                      // removed while the asynchronous application work ran.
                      if (!renderer.hasServerMethod(message.nodeId, message.method)) {
                        sendClientCallError(active, message.callId);
                        return;
                      }

                      sendClientCallResult(active, message.callId, result);
                    })
                  ),
                  Effect.catch((error) =>
                    Effect.sync(() => {
                      reportError('Unhandled error in a Client Component server capability.', error);
                      if (activeConnection === active) {
                        sendClientCallError(active, message.callId);
                      }
                    })
                  )
                );

                yield* Effect.forkIn(callFiber, scope, { startImmediately: true });
              });

            const registerRemoteSyncBinding = (
              message: SyncBindingRegisterMessage,
              lease: SessionConnectionLease
            ): void => {
              if (activeConnection?.lease !== lease || message.owner !== 'browser') {
                return;
              }

              const bindingId = message.bindingId as SyncBindingId;
              const existing = Effect.runSync(syncBindings.getBinding(bindingId));

              if (Option.isSome(existing)) {
                if (existing.value.role !== 'replica') {
                  throw new Error(`Synchronized state binding "${message.bindingId}" is already owned by the server.`);
                }

                const binding = existing.value as SyncBinding<unknown>;
                binding.applyPublication(message.revision, message.value);
                return;
              }

              const binding = new SyncBinding(bindingId, message.value, 'replica');
              binding.applyPublication(message.revision, message.value);
              Effect.runSync(syncBindings.activate(binding));
            };

            const reconcileRemoteSyncBindings = (
              message: SyncBindingReconcileMessage,
              lease: SessionConnectionLease
            ): void => {
              if (activeConnection?.lease !== lease) {
                return;
              }

              const incoming = new Map(
                message.bindings.map((binding) => [binding.bindingId as SyncBindingId, binding] as const)
              );

              if (incoming.size !== message.bindings.length) {
                throw new Error('A synchronized state reconciliation contains duplicate binding IDs.');
              }

              const existingBindings = Effect.runSync(syncBindings.getBindings());

              // Remove browser-owned replicas that are no longer active in the browser.
              for (const binding of existingBindings) {
                if (binding.role !== 'replica') {
                  continue;
                }

                if (!incoming.has(binding.id)) {
                  Effect.runSync(syncBindings.deactivate(binding.id));
                }
              }

              // Register missing replicas and update existing replicas.
              for (const [bindingId, registration] of incoming) {
                const existing = Effect.runSync(syncBindings.getBinding(bindingId));

                if (Option.isSome(existing)) {
                  if (existing.value.role !== 'replica') {
                    throw new Error(
                      `Synchronized state binding "${registration.bindingId}" is already owned by the server.`
                    );
                  }

                  const binding = existing.value as SyncBinding<unknown>;
                  binding.applyPublication(registration.revision, registration.value);
                  continue;
                }

                const binding = new SyncBinding(bindingId, registration.value, 'replica');
                binding.applyPublication(registration.revision, registration.value);
                Effect.runSync(syncBindings.activate(binding));
              }
            };

            const unregisterRemoteSyncBinding = (
              message: SyncBindingUnregisterMessage,
              lease: SessionConnectionLease
            ): void => {
              if (activeConnection?.lease !== lease || message.owner !== 'browser') {
                return;
              }

              const bindingId = message.bindingId as SyncBindingId;
              const existing = Effect.runSync(syncBindings.getBinding(bindingId));

              if (Option.isNone(existing) || existing.value.role !== 'replica') {
                return;
              }

              Effect.runSync(syncBindings.deactivate(bindingId));
            };

            const proposeSyncBindingValue = (
              message: SyncBindingProposeMessage,
              lease: SessionConnectionLease
            ): void => {
              const active = activeConnection;

              if (active === undefined || active.lease !== lease) {
                return;
              }

              const bindingId = message.bindingId as SyncBindingId;
              const existing = Effect.runSync(syncBindings.getBinding(bindingId));

              if (Option.isNone(existing) || existing.value.role !== 'owner') {
                return;
              }

              const binding = existing.value as SyncBinding<unknown>;
              const snapshot = binding.applyProposal(message.revision, message.value);

              // Publish the current authoritative snapshot even when the
              // proposal was stale, so the replica can recover.
              sendToConnection(active, createBindingPublishMessage(bindingId, snapshot));
            };

            const publishRemoteSyncBindingValue = (
              message: SyncBindingPublishMessage,
              lease: SessionConnectionLease
            ): void => {
              if (activeConnection?.lease !== lease) {
                return;
              }

              const bindingId = message.bindingId as SyncBindingId;
              const existing = Effect.runSync(syncBindings.getBinding(bindingId));

              if (Option.isNone(existing) || existing.value.role !== 'replica') {
                return;
              }

              const binding = existing.value as SyncBinding<unknown>;
              binding.applyPublication(message.revision, message.value);
            };

            const dispatchEvent = (message: ClientEventMessage, lease: SessionConnectionLease): Effect.Effect<void> =>
              Effect.gen(function* () {
                const result = yield* Effect.sync(() => {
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

                yield* Effect.forkIn(handlerFiber, scope, { startImmediately: true });
              });

            return {
              id,
              renderer,
              syncBindings,
              location,
              scope,
              attachConnection,
              detachConnection,
              sendSnapshot,
              dispatchEvent,
              dispatchServerCall,
              registerRemoteSyncBinding,
              unregisterRemoteSyncBinding,
              proposeSyncBindingValue,
              publishRemoteSyncBindingValue,
              reconcileRemoteSyncBindings,
            } satisfies Session;
          }),
      })
    );

  /** Provides the default session factory using console error reporting. */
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
  Effect.runFork(
    connection.close().pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          reportError('Failed to close a Session connection.', error);
        })
      )
    )
  );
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
