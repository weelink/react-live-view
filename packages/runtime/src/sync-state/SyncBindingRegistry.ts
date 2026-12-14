import { Context, Effect, Exit, Option, Ref, Scope } from 'effect';

import type { SyncBindingId } from './SyncBindingId.js';

/**
 * Effect service for managing synchronized state binding lifecycles.
 */
export interface SyncBindingRegistryService {
  /**
   * Activates a binding and returns its resource scope.
   *
   * Activation is idempotent: activating an already active binding returns
   * its existing scope.
   *
   * @param id The identity of the binding to activate.
   * @returns The scope owned by the binding.
   */
  readonly activate: (id: SyncBindingId) => Effect.Effect<Scope.Closeable>;

  /**
   * Deactivates a binding and releases its resources.
   *
   * Deactivation is idempotent. Unknown or already inactive bindings
   * are ignored.
   *
   * @param id The identity of the binding to deactivate.
   * @returns An effect that closes the binding scope when present.
   */
  readonly deactivate: (id: SyncBindingId) => Effect.Effect<void>;

  /**
   * Retrieves the scope of an active binding.
   *
   * @param id The identity of the binding.
   * @returns The binding scope, or `None` when the binding is inactive.
   */
  readonly getScope: (id: SyncBindingId) => Effect.Effect<Option.Option<Scope.Closeable>>;
}

/**
 * Manages synchronized state bindings within one Session.
 *
 * Each binding owns a child scope of the Session scope. Closing the Session
 * therefore releases all remaining binding resources automatically.
 *
 * @internal
 */
export class SyncBindingRegistry extends Context.Service<SyncBindingRegistry, SyncBindingRegistryService>()(
  '@react-live-view/runtime/SyncBindingRegistry'
) {
  /**
   * Creates a registry associated with the current Session scope.
   *
   * @returns An Effect service whose bindings are children of the current
   * scope.
   */
  static readonly make: Effect.Effect<SyncBindingRegistryService, never, Scope.Scope> = Effect.gen(function* () {
    const sessionScope = yield* Scope.Scope;
    const bindings = yield* Ref.make(new Map<SyncBindingId, Scope.Closeable>());

    const activate: SyncBindingRegistryService['activate'] = (id) =>
      Effect.gen(function* () {
        const bindingScope = yield* Scope.fork(sessionScope);

        const result = yield* Ref.modify<
          Map<SyncBindingId, Scope.Closeable>,
          {
            readonly scope: Scope.Closeable;
            readonly registered: boolean;
          }
        >(bindings, (current) => {
          const existing = current.get(id);

          if (existing !== undefined) {
            return [{ scope: existing, registered: false }, current] as const;
          }

          const next = new Map(current);
          next.set(id, bindingScope);

          return [{ scope: bindingScope, registered: true }, next] as const;
        });

        if (!result.registered) {
          yield* Scope.close(bindingScope, Exit.void);
        }

        return result.scope;
      });

    const deactivate: SyncBindingRegistryService['deactivate'] = (id) =>
      Effect.gen(function* () {
        const bindingScope = yield* Ref.modify(bindings, (current) => {
          const existing = current.get(id);

          if (existing === undefined) {
            return [undefined, current] as const;
          }

          const next = new Map(current);
          next.delete(id);

          return [existing, next] as const;
        });

        if (bindingScope !== undefined) {
          yield* Scope.close(bindingScope, Exit.void);
        }
      });

    const getScope: SyncBindingRegistryService['getScope'] = (id) =>
      Effect.map(Ref.get(bindings), (current) => {
        const scope = current.get(id);

        return scope === undefined ? Option.none() : Option.some(scope);
      });

    return SyncBindingRegistry.of({
      activate,
      deactivate,
      getScope,
    });
  });
}
