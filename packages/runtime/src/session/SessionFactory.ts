import { Context, Effect, Layer, Scope } from 'effect';

import { createReactRenderer } from '../renderer/ReactRenderer.js';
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
   * Each session receives its own persistent React renderer. The renderer
   * is unmounted when the session scope is closed.
   */
  static readonly layer = Layer.succeed(
    SessionFactory,
    SessionFactory.of({
      make: (id) =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          const renderer = yield* Effect.sync(() => createReactRenderer());

          yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => renderer.unmount())
          );

          return { id, renderer };
        }),
    })
  );
}
