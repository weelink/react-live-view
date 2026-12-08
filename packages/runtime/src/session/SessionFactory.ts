import { Context, Effect, Layer, type Scope } from 'effect';

import type { Session } from './Session.js';
import type { SessionId } from './SessionId.js';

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
   * The default implementation creates the session value without acquiring
   * additional resources. Runtime subsystems can extend this factory as
   * session initialization is implemented.
   */
  static readonly layer = Layer.succeed(
    SessionFactory,
    SessionFactory.of({
      make: (id) => Effect.succeed({ id }),
    })
  );
}
