import { Context, Effect, Exit, Layer, Option, Ref, Scope, Semaphore } from 'effect';

import type { Session } from './Session.js';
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
     * Creates a new session with a unique identifier and an independent
     * child scope.
     *
     * The session is registered only after its scope has been created
     * and initialized.
     */
    readonly create: () => Effect.Effect<SessionId>;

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
   * The default implementation of SessionManager.
   *
   * The application scope owns all session scopes created by this
   * manager.
   */
  static readonly layer = Layer.effect(
    SessionManager,
    Effect.gen(function* () {
      const applicationScope = yield* Scope.Scope;

      const sessions = yield* Ref.make(new Map<SessionId, ManagedSession>());

      const mutex = yield* Semaphore.make(1);

      const create = () =>
        mutex.withPermit(
          Effect.gen(function* () {
            const id = makeSessionId();

            // Create a child scope owned by the application scope.
            const sessionScope = yield* Scope.fork(applicationScope);

            const session: Session = { id };

            // Remove the session from the registry when its scope closes.
            yield* Scope.addFinalizer(
              sessionScope,
              Ref.update(sessions, (current) => {
                const next = new Map(current);
                next.delete(id);
                return next;
              })
            );

            yield* Ref.update(sessions, (current) =>
              new Map(current).set(id, {
                session,
                scope: sessionScope,
              })
            );

            return id;
          })
        );

      const get = (id: SessionId) =>
        Effect.map(Ref.get(sessions), (current) => {
          const managed = current.get(id);

          return managed === undefined ? Option.none() : Option.some(managed.session);
        });

      const close = (id: SessionId) =>
        Effect.gen(function* () {
          // Remove atomically before running finalizers.
          const managed = yield* mutex.withPermit(
            Ref.modify(sessions, (current) => {
              const managed = current.get(id);

              if (managed === undefined) {
                return [undefined, current] as const;
              }

              const next = new Map(current);
              next.delete(id);

              return [managed, next] as const;
            })
          );

          if (managed !== undefined) {
            yield* Scope.close(managed.scope, Exit.void);
          }
        });

      return SessionManager.of({
        create,
        get,
        close,
      });
    })
  );
}
