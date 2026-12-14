import { Context, Effect, Exit, Option, Ref, Scope } from 'effect';
import type { SyncBindingLifecycle } from './SyncBinding.js';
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
   * @param binding The binding to activate.
   * @returns The scope owned by the binding.
   */
  readonly activate: (binding: SyncBindingLifecycle) => Effect.Effect<Scope.Closeable>;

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

interface RegisteredBinding {
  readonly binding: SyncBindingLifecycle;
  readonly scope: Scope.Closeable;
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
    const bindings = yield* Ref.make(new Map<SyncBindingId, RegisteredBinding>());

    const activate: SyncBindingRegistryService['activate'] = (binding) =>
      Effect.gen(function* () {
        const bindingScope = yield* Scope.fork(sessionScope);

        const result = yield* Ref.modify<
          Map<SyncBindingId, RegisteredBinding>,
          {
            readonly scope: Scope.Closeable;
            readonly registered: boolean;
          }
        >(bindings, (current) => {
          const existing = current.get(binding.id);

          if (existing !== undefined) {
            return [{ scope: existing.scope, registered: false }, current] as const;
          }

          const next = new Map(current);
          next.set(binding.id, {
            binding,
            scope: bindingScope,
          });

          return [{ scope: bindingScope, registered: true }, next] as const;
        });

        if (result.registered) {
          yield* Scope.addFinalizer(
            bindingScope,
            Effect.sync(() => binding.dispose())
          );
        } else {
          yield* Scope.close(bindingScope, Exit.void);
        }

        return result.scope;
      });

    const deactivate: SyncBindingRegistryService['deactivate'] = (id) =>
      Effect.gen(function* () {
        const registered = yield* Ref.modify(bindings, (current) => {
          const existing = current.get(id);

          if (existing === undefined) {
            return [undefined, current] as const;
          }

          const next = new Map(current);
          next.delete(id);

          return [existing, next] as const;
        });

        if (registered !== undefined) {
          yield* Scope.close(registered.scope, Exit.void);
        }
      });

    const getScope: SyncBindingRegistryService['getScope'] = (id) =>
      Effect.map(Ref.get(bindings), (current) => {
        const registered = current.get(id);

        return registered === undefined ? Option.none() : Option.some(registered.scope);
      });

    return SyncBindingRegistry.of({
      activate,
      deactivate,
      getScope,
    });
  });
}
