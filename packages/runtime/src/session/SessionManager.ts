import { Context, Effect, Exit, Layer, Option, Ref, Scope } from 'effect';

import type { Session } from './Session.js';
import { SessionFactory } from './SessionFactory.js';
import type { SessionId } from './SessionId.js';
import { makeSessionId } from './SessionId.js';

interface ManagedSession {
  readonly session: Session;
  readonly scope: Scope.Closeable;
}

/**
 * Manages the lifecycle of active application sessions.
 *
 * Each session receives an independent child scope. The manager owns
 * these scopes and closes them when a session or the application ends.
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
     * successfully.
     *
     * @returns The identifier of the initialized session.
     */
    readonly create: () => Effect.Effect<SessionId, unknown>;

    /**
     * Looks up an active session by its identifier.
     *
     * @param id The identifier of the session to retrieve.
     * @returns `Some(session)` if the session exists, otherwise `None`.
     */
    readonly get: (id: SessionId) => Effect.Effect<Option.Option<Session>>;

    /**
     * Closes an active session and releases all resources owned by it.
     *
     * This operation is idempotent. Closing an unknown or already
     * closed session has no effect.
     *
     * @param id The identifier of the session to close.
     */
    readonly close: (id: SessionId) => Effect.Effect<void>;
  }
>()('@react-live-view/runtime/SessionManager') {
  /**
   * Builds a manager layer with the supplied internal session factory.
   *
   * This is primarily useful for composing runtime initialization and tests.
   *
   * @param factoryLayer The layer providing the session factory.
   * @returns A layer providing the session manager.
   *
   * @internal
   */
  static readonly layerWithFactory = (factoryLayer: Layer.Layer<SessionFactory>) =>
    Layer.effect(
      SessionManager,
      Effect.gen(function* () {
        const applicationScope = yield* Scope.Scope;
        const factory = yield* SessionFactory;
        const sessions = yield* Ref.make(new Map<SessionId, ManagedSession>());

        const create = () =>
          Effect.gen(function* () {
            const id = makeSessionId();
            const sessionScope = yield* Scope.fork(applicationScope);

            // The finalizer also handles application-scope shutdown.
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

            // Keep factory-acquired resources in the session scope. If
            // initialization fails or is interrupted, close that scope.
            const session = yield* Effect.onExit(Scope.provide(sessionScope)(factory.make(id)), (exit) =>
              Exit.isFailure(exit) ? Scope.close(sessionScope, exit) : Effect.void
            );

            // The parent application scope may have closed while the
            // asynchronous factory was initializing the session.
            const registered = yield* Ref.modify(sessions, (current) => {
              if (sessionScope.state._tag === 'Closed') {
                return [false, current] as const;
              }

              const next = new Map(current);
              next.set(id, { session, scope: sessionScope });
              return [true, next] as const;
            });

            if (!registered) {
              return yield* Effect.fail(new Error('The application scope closed during session initialization.'));
            }

            return id;
          });

        const get = (id: SessionId) =>
          Effect.map(Ref.get(sessions), (current) => {
            const managed = current.get(id);

            return managed === undefined ? Option.none() : Option.some(managed.session);
          });

        const close = (id: SessionId) =>
          Effect.gen(function* () {
            // Remove atomically before running finalizers. Concurrent close
            // calls therefore have at most one caller close the scope.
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
              yield* Scope.close(managed.scope, Exit.void);
            }
          });

        return SessionManager.of({ create, get, close });
      })
    ).pipe(Layer.provide(factoryLayer));

  /**
   * Provides the default implementation using the default session factory.
   */
  static readonly layer = SessionManager.layerWithFactory(SessionFactory.layer);
}
