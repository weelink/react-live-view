import { Context, Effect, Exit, Fiber, Layer, Option, Ref, Scope, Semaphore } from 'effect';
import { type ComponentType, createElement } from 'react';
import { ReducerBindingRegistry } from '../sync-reducer/ReducerBindingRegistry.js';
import type { DispatchSyncReducerOptions } from '../sync-reducer/SyncReducerTypes.js';
import { makeSyncBindingId } from '../sync-state/SyncBindingId.js';
import type { Session } from './Session.js';
import { SessionFactory } from './SessionFactory.js';
import type { SessionId } from './SessionId.js';
import { makeSessionId } from './SessionId.js';
import type { BrowserLocation } from '../navigation/LocationStore.js';

interface ManagedSession {
  readonly session: Session;
  readonly scope: Scope.Closeable;
  readonly userId: string | null;
  readonly initialLocation: BrowserLocation;
  readonly generation: number;
  readonly connectionToken?: object;
  readonly expiryFiber?: Fiber.Fiber<void, never>;
}

interface SessionRetention {
  readonly initialConnectionMs?: number;
  readonly disconnectedMs?: number;
}

interface ClientSessionGroup {
  readonly userId: string | null;
  readonly initialLocation: BrowserLocation;
  readonly clients: ReadonlyMap<string, SessionId>;
}

const MAX_CLIENT_SESSIONS_PER_DOCUMENT = 128;

/**
 * Manages the lifecycle of active application sessions.
 *
 * Each session receives an independent child scope. The manager owns
 * these scopes and closes them when a session expires or the application ends.
 *
 * @example
 * ```ts
 * const program = Effect.gen(function* () {
 *   const manager = yield* SessionManager;
 *
 *   const id = yield* manager.create();
 *   const session = yield* manager.get(id);
 *
 *   yield* manager.close(id);
 * });
 * ```
 */
export class SessionManager extends Context.Service<
  SessionManager,
  {
    /**
     * Creates and initializes a session with a unique identifier.
     *
     * The session is registered only after its factory has completed
     * successfully. Its initial-connection retention timer starts
     * immediately after registration.
     *
     * @returns The identifier of the initialized session.
     */
    readonly create: (userId?: string | null, initialLocation?: BrowserLocation) => Effect.Effect<SessionId, unknown>;

    /**
     * Resolves the independent Session owned by one browser tab runtime.
     *
     * The first client instance claims the Session created for the document
     * request. Additional instances (for example, duplicated tabs) receive
     * their own Session. Reconnects using the same client ID reuse that
     * instance's Session.
     *
     * @param documentId The bootstrap Session ID embedded in the document.
     * @param clientId A browser-runtime identifier retained across reconnects.
     */
    readonly resolveClientSession: (
      documentId: SessionId,
      clientId: string
    ) => Effect.Effect<Option.Option<SessionId>, unknown>;

    /**
     * Looks up an active session by its identifier.
     *
     * @param id The identifier of the session to retrieve.
     * @returns `Some(session)` if the session exists, otherwise `None`.
     */
    readonly get: (id: SessionId) => Effect.Effect<Option.Option<Session>>;

    /**
     * Renders the current application component into an existing Session.
     *
     * @param id The identifier of the Session to render.
     * @returns An effect that renders the current application component.
     */
    readonly render: (id: SessionId) => Effect.Effect<void, unknown>;

    /**
     * Replaces the application component used when rendering new Sessions.
     * Existing Sessions are deliberately left untouched. Development
     * integrations can update their component trees through React Fast Refresh,
     * which preserves state for compatible component families.
     *
     * @param App The replacement application component.
     * @returns An effect that updates the current application component.
     */
    readonly updateApp: (App: ComponentType) => Effect.Effect<void, unknown>;

    /**
     * Marks a session as connected.
     *
     * The token identifies this particular connection. A later connection
     * replaces the token, making callbacks from older connections harmless.
     *
     * @param id The identifier of the session.
     * @param token The identity token for the new connection.
     * @returns Whether the session was still active.
     */
    readonly connect: (id: SessionId, token: object) => Effect.Effect<boolean>;

    /**
     * Marks a session as disconnected if the token still identifies
     * its active connection. Starts the disconnected-retention timer.
     *
     * @param id The identifier of the session.
     * @param token The identity token of the disconnected connection.
     */
    readonly disconnect: (id: SessionId, token: object) => Effect.Effect<void>;

    /**
     * Checks whether a connection attempt still owns the Session.
     *
     * @param id The identifier of the Session.
     * @param token The identity token for the connection attempt.
     */
    readonly isCurrentConnection: (id: SessionId, token: object) => Effect.Effect<boolean>;

    /**
     * Closes an active session and releases all resources owned by it.
     *
     * This operation is idempotent. Closing an unknown or already
     * closed session has no effect.
     *
     * @param id The identifier of the session to close.
     */
    readonly close: (id: SessionId) => Effect.Effect<void>;
    readonly dispatchReducer: <Action>(options: DispatchSyncReducerOptions<Action>) => Effect.Effect<void, unknown>;
  }
>()('@react-live-view/runtime/SessionManager') {
  /**
   * Builds a manager layer with the supplied internal session factory.
   *
   * @param factoryLayer The layer providing the session factory.
   * @param retention The initial-connection and disconnected retention periods.
   * @param initialApp The application component used for new Sessions.
   * @returns A layer providing the session manager.
   *
   * @internal
   */
  static readonly layerWithFactory = (
    factoryLayer: Layer.Layer<SessionFactory>,
    retention: SessionRetention = {},
    initialApp: ComponentType = () => null
  ) =>
    Layer.effect(
      SessionManager,
      Effect.gen(function* () {
        const applicationScope = yield* Scope.Scope;
        const factory = yield* SessionFactory;
        const sessions = yield* Ref.make(new Map<SessionId, ManagedSession>());
        const clientSessionGroups = yield* Ref.make(new Map<SessionId, ClientSessionGroup>());
        const clientSessionSemaphore = yield* Semaphore.make(1);
        const currentApp = yield* Ref.make(initialApp);
        // User bindings are namespaced by trusted identity; application bindings
        // use a separate registry shared by every Session in this handler.
        const userReducerBindings = yield* ReducerBindingRegistry.make;
        const applicationReducerBindings = yield* ReducerBindingRegistry.make;

        const initialConnectionMs = retention.initialConnectionMs ?? 30_000;
        const disconnectedMs = retention.disconnectedMs ?? 30_000;

        const forgetClientSession = (id: SessionId) =>
          Effect.gen(function* () {
            // Keep expired client IDs as tombstones while another tab from the
            // same document is active. This prevents a late reconnect from
            // silently creating a fresh Session after its retention expired.
            const activeSessions = yield* Ref.get(sessions);

            yield* Ref.update(clientSessionGroups, (current) => {
              let next = current;

              for (const [documentId, group] of current) {
                if (![...group.clients.values()].some((sessionId) => sessionId === id)) {
                  continue;
                }

                const hasActiveClient = [...group.clients.values()].some((sessionId) => activeSessions.has(sessionId));

                if (hasActiveClient) {
                  continue;
                }

                if (next === current) {
                  next = new Map(current);
                }

                next.delete(documentId);
              }

              return next;
            });
          });

        const closeSession = (id: SessionId) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              const managed = yield* Ref.modify(sessions, (current) => {
                const managed = current.get(id);

                if (managed === undefined) {
                  return [undefined, current] as const;
                }

                const next = new Map(current);
                next.delete(id);
                return [managed, next] as const;
              });

              if (managed !== undefined) {
                if (managed.expiryFiber !== undefined) {
                  yield* Fiber.interrupt(managed.expiryFiber);
                }

                yield* Scope.close(managed.scope, Exit.void);
              }
            })
          );

        const close = (id: SessionId) =>
          Effect.uninterruptible(
            clientSessionSemaphore.withPermit(
              Effect.gen(function* () {
                const managed = yield* Ref.modify(sessions, (current) => {
                  const managed = current.get(id);

                  if (managed === undefined) {
                    return [undefined, current] as const;
                  }

                  const next = new Map(current);
                  next.delete(id);
                  return [managed, next] as const;
                });

                if (managed !== undefined) {
                  if (managed.expiryFiber !== undefined) {
                    yield* Fiber.interrupt(managed.expiryFiber);
                  }

                  yield* forgetClientSession(id);
                  yield* Scope.close(managed.scope, Exit.void);
                }
              })
            )
          );

        const expire = (id: SessionId, generation: number) =>
          Effect.uninterruptible(
            clientSessionSemaphore.withPermit(
              Effect.gen(function* () {
                const managed = yield* Ref.modify(sessions, (current) => {
                  const managed = current.get(id);

                  if (
                    managed === undefined ||
                    managed.generation !== generation ||
                    managed.connectionToken !== undefined
                  ) {
                    return [undefined, current] as const;
                  }

                  const next = new Map(current);
                  next.delete(id);
                  return [managed, next] as const;
                });

                if (managed !== undefined) {
                  yield* forgetClientSession(id);
                  yield* Scope.close(managed.scope, Exit.void);
                }
              })
            )
          );

        const scheduleExpiry = (id: SessionId, generation: number, delayMs: number) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              const fiber = yield* Effect.forkIn(
                Effect.sleep(`${delayMs} millis`).pipe(Effect.andThen(expire(id, generation))),
                applicationScope,
                { startImmediately: false }
              );

              const registered = yield* Ref.modify(sessions, (current) => {
                const managed = current.get(id);

                if (
                  managed === undefined ||
                  managed.generation !== generation ||
                  managed.connectionToken !== undefined
                ) {
                  return [false, current] as const;
                }

                const next = new Map(current);
                next.set(id, {
                  ...managed,
                  expiryFiber: fiber,
                });

                return [true, next] as const;
              });

              if (!registered) {
                yield* Fiber.interrupt(fiber);
              }
            })
          );

        const create = (
          userId: string | null = null,
          initialLocation: BrowserLocation = { pathname: '/', search: '' }
        ) =>
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const id = makeSessionId();
              const sessionScope = yield* Scope.fork(applicationScope);

              yield* Scope.addFinalizer(
                sessionScope,
                Ref.update(sessions, (current) => {
                  if (!current.has(id)) {
                    return current;
                  }

                  const next = new Map(current);
                  next.delete(id);
                  return next;
                })
              );

              const session = yield* Effect.onExit(
                restore(
                  Scope.provide(sessionScope)(
                    factory.make(id, userId, userReducerBindings, applicationReducerBindings, initialLocation)
                  )
                ),
                (exit) => (Exit.isFailure(exit) ? Scope.close(sessionScope, exit) : Effect.void)
              );

              const registered = yield* Ref.modify(sessions, (current) => {
                if (sessionScope.state._tag === 'Closed') {
                  return [false, current] as const;
                }

                const next = new Map(current);
                next.set(id, {
                  session,
                  scope: sessionScope,
                  userId,
                  initialLocation,
                  generation: 0,
                });

                return [true, next] as const;
              });

              if (!registered) {
                return yield* Effect.fail(new Error('The application scope closed during session initialization.'));
              }

              yield* scheduleExpiry(id, 0, initialConnectionMs);

              return id;
            })
          );

        const resolveClientSession = (documentId: SessionId, clientId: string) =>
          clientSessionSemaphore.withPermit(
            Effect.gen(function* () {
              if (clientId.length === 0 || clientId.length > 128) {
                return yield* Effect.fail(new Error('A valid browser client ID is required.'));
              }

              let group = (yield* Ref.get(clientSessionGroups)).get(documentId);

              if (group === undefined) {
                const bootstrap = (yield* Ref.get(sessions)).get(documentId);

                if (bootstrap === undefined) {
                  return Option.none();
                }

                const candidate: ClientSessionGroup = {
                  userId: bootstrap.userId,
                  initialLocation: bootstrap.initialLocation,
                  clients: new Map([[clientId, documentId]]),
                };

                group = yield* Ref.modify(clientSessionGroups, (current) => {
                  const existing = current.get(documentId);

                  if (existing !== undefined) {
                    return [existing, current] as const;
                  }

                  const next = new Map(current);
                  next.set(documentId, candidate);
                  return [candidate, next] as const;
                });
              }

              const activeSessions = yield* Ref.get(sessions);
              const existingId = group.clients.get(clientId);

              if (existingId !== undefined) {
                return activeSessions.has(existingId) ? Option.some(existingId) : Option.none();
              }

              const hasActiveClient = [...group.clients.values()].some((sessionId) => activeSessions.has(sessionId));

              if (!hasActiveClient) {
                yield* Ref.update(clientSessionGroups, (current) => {
                  const next = new Map(current);
                  next.delete(documentId);
                  return next;
                });

                return Option.none();
              }

              if (group.clients.size >= MAX_CLIENT_SESSIONS_PER_DOCUMENT) {
                return yield* Effect.fail(
                  new Error(`The document has reached the limit of ${MAX_CLIENT_SESSIONS_PER_DOCUMENT} browser Sessions.`)
                );
              }

              // A new browser runtime needs a separate React root, renderer and
              // Host Tree. The user/application reducer registries remain shared
              // by this SessionManager, just as they are for ordinary document GETs.
              const id = yield* create(group.userId, group.initialLocation);

              const rendered = yield* Effect.exit(render(id));

              if (Exit.isFailure(rendered)) {
                yield* closeSession(id);
                return yield* Effect.failCause(rendered.cause);
              }

              const resolvedId = yield* Ref.modify(clientSessionGroups, (current) => {
                const latest = current.get(documentId);
                const clients = new Map(latest?.clients ?? []);
                const existing = clients.get(clientId);

                if (existing !== undefined) {
                  return [existing, current] as const;
                }

                clients.set(clientId, id);

                const next = new Map(current);
                next.set(documentId, {
                  userId: latest?.userId ?? group!.userId,
                  initialLocation: latest?.initialLocation ?? group!.initialLocation,
                  clients,
                });

                return [id, next] as const;
              });

              if (resolvedId !== id) {
                yield* closeSession(id);
              }

              return Option.some(resolvedId);
            })
          );

        const get = (id: SessionId) =>
          Effect.map(Ref.get(sessions), (current) => {
            const managed = current.get(id);

            return managed === undefined ? Option.none() : Option.some(managed.session);
          });

        const render = (id: SessionId) =>
          Effect.gen(function* () {
            const managed = (yield* Ref.get(sessions)).get(id);

            if (managed === undefined) {
              return yield* Effect.fail(new Error('The requested Session is no longer active.'));
            }

            const App = yield* Ref.get(currentApp);

            yield* Effect.sync(() => {
              managed.session.renderer.render(createElement(App));
            });
          });

        const updateApp = (App: ComponentType) => Ref.set(currentApp, App);

        const dispatchReducer = (options: DispatchSyncReducerOptions<unknown>): Effect.Effect<void, unknown> => {
          if (options.range === 'user') {
            if (options.userId.length === 0) {
              return Effect.fail(new Error('A non-empty userId is required.'));
            }
            return userReducerBindings.dispatch(
              makeSyncBindingId(JSON.stringify(['user', options.userId, options.id])),
              options.action
            );
          }
          return applicationReducerBindings.dispatch(
            makeSyncBindingId(JSON.stringify(['application', options.id])),
            options.action
          );
        };

        const connect = (id: SessionId, token: object) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              const managed = yield* Ref.modify(sessions, (current) => {
                const managed = current.get(id);

                if (managed === undefined) {
                  return [undefined, current] as const;
                }

                const next = new Map(current);
                next.set(id, {
                  session: managed.session,
                  scope: managed.scope,
                  userId: managed.userId,
                  initialLocation: managed.initialLocation,
                  generation: managed.generation + 1,
                  connectionToken: token,
                });

                return [managed, next] as const;
              });

              if (managed === undefined) {
                return false;
              }

              if (managed.expiryFiber !== undefined) {
                yield* Fiber.interrupt(managed.expiryFiber);
              }

              return true;
            })
          );

        const isCurrentConnection = (id: SessionId, token: object) =>
          Effect.map(Ref.get(sessions), (current) => current.get(id)?.connectionToken === token);

        const disconnect = (id: SessionId, token: object) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              const disconnected = yield* Ref.modify(sessions, (current) => {
                const managed = current.get(id);

                if (managed === undefined || managed.connectionToken !== token) {
                  return [undefined, current] as const;
                }

                const next = new Map(current);
                const generation = managed.generation + 1;

                next.set(id, {
                  session: managed.session,
                  scope: managed.scope,
                  userId: managed.userId,
                  initialLocation: managed.initialLocation,
                  generation,
                });

                return [{ generation, expiryFiber: managed.expiryFiber }, next] as const;
              });

              if (disconnected !== undefined) {
                if (disconnected.expiryFiber !== undefined) {
                  yield* Fiber.interrupt(disconnected.expiryFiber);
                }

                yield* scheduleExpiry(id, disconnected.generation, disconnectedMs);
              }
            })
          );

        return SessionManager.of({
          create,
          resolveClientSession,
          get,
          render,
          updateApp,
          connect,
          disconnect,
          isCurrentConnection,
          close,
          dispatchReducer,
        });
      })
    ).pipe(Layer.provide(factoryLayer));

  /**
   * Provides the default implementation using the default session factory
   * and the default retention periods.
   */
  static readonly layer = SessionManager.layerWithFactory(SessionFactory.layer);
}
