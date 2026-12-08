import { Context, Effect, Layer, Scope } from 'effect';

import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { createReactRenderer } from '../renderer/ReactRenderer.js';
import type { Session } from './Session.js';
import type { SessionId } from './SessionId.js';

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

/**
 * Reports an unexpected error raised by a server-side event handler.
 *
 * This is infrastructure reporting only. Application-level error handling
 * remains the responsibility of the event handler.
 *
 * @param error The error to report.
 */
const reportEventHandlerError = (error: unknown): void => {
  console.error('Unhandled error in a server-side React event handler.', error);
};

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

          const dispatchEvent = (message: ClientEventMessage): Effect.Effect<void> =>
            Effect.gen(function* () {
              const result = yield* Effect.sync(() => {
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
            dispatchEvent,
          } satisfies Session;
        }),
    })
  );
}
