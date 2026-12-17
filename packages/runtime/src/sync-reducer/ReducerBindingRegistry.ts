import { Context, Effect, Exit, Option, Ref, Scope } from 'effect';
import type { SyncBindingId } from '../sync-state/SyncBindingId.js';
import type { Reducer, ReducerBinding, ReducerBindingLifecycle } from './ReducerBinding.js';
import { ReducerBinding as ReducerBindingClass, ReducerDispatchQueue } from './ReducerBinding.js';

/** Effect service for reducer bindings owned by one execution context. */
export interface ReducerBindingRegistryService {
  /**
   * Returns the binding for an identity, creating it on first registration.
   *
   * Subsequent registrations reuse the first binding and its current state;
   * their reducer and initial state are ignored. Corresponding registrations
   * must therefore use compatible state and action types.
   */
  readonly getOrCreate: <State, Action>(
    id: SyncBindingId,
    reducer: Reducer<State, Action>,
    initialState: State,
    executionContextId?: string
  ) => Effect.Effect<ReducerBinding<State, Action>>;

  readonly dispatch: (id: SyncBindingId, action: unknown) => Effect.Effect<void, unknown>;

  /** Deactivates a binding and releases its resources. */
  readonly deactivate: (id: SyncBindingId) => Effect.Effect<void>;

  /** Retrieves a registered binding by identity. */
  readonly getBinding: (id: SyncBindingId) => Effect.Effect<Option.Option<ReducerBindingLifecycle>>;

  /** Returns a snapshot of all registered bindings. */
  readonly getBindings: () => Effect.Effect<readonly ReducerBindingLifecycle[]>;
}

interface RegisteredBinding {
  readonly binding: ReducerBindingLifecycle;
  /** The typed instance is restored only at the generic registry boundary. */
  readonly value: unknown;
  readonly scope: Scope.Closeable;
}

/**
 * Manages reducer bindings within one execution context.
 *
 * Create one registry per browser Session, authenticated user, or application.
 * The selected context provides the namespace, so the same binding ID can be
 * used independently in different contexts.
 *
 * Each binding is disposed with its registration scope or when deactivated.
 *
 * @internal
 */
export class ReducerBindingRegistry extends Context.Service<ReducerBindingRegistry, ReducerBindingRegistryService>()(
  '@react-live-view/runtime/ReducerBindingRegistry'
) {
  /** Creates a registry associated with the current execution-context scope. */
  static readonly make: Effect.Effect<ReducerBindingRegistryService, never, Scope.Scope> = Effect.gen(function* () {
    const contextScope = yield* Scope.Scope;
    const bindings = yield* Ref.make(new Map<SyncBindingId, RegisteredBinding>());
    const dispatchQueues = new Map<string, ReducerDispatchQueue>();

    const getOrCreate = <State, Action>(
      id: SyncBindingId,
      reducer: Reducer<State, Action>,
      initialState: State,
      executionContextId = ''
    ): Effect.Effect<ReducerBinding<State, Action>> =>
      Effect.gen(function* () {
        const bindingScope = yield* Scope.fork(contextScope);
        let dispatchQueue = dispatchQueues.get(executionContextId);

        if (dispatchQueue === undefined) {
          dispatchQueue = new ReducerDispatchQueue();
          dispatchQueues.set(executionContextId, dispatchQueue);
        }

        const candidate = new ReducerBindingClass(id, reducer, initialState, undefined, dispatchQueue);
        const lifecycle: ReducerBindingLifecycle = {
          id,
          getSnapshot: () => candidate.getSnapshot(),
          dispatch: (action) => candidate.dispatch(action as Action),
          dispose: () => candidate.dispose(),
        };

        const result = yield* Ref.modify<
          Map<SyncBindingId, RegisteredBinding>,
          {
            readonly binding: ReducerBindingLifecycle;
            readonly value: unknown;
            readonly registered: boolean;
          }
        >(bindings, (current) => {
          const existing = current.get(id);

          if (existing !== undefined) {
            return [{ binding: existing.binding, value: existing.value, registered: false }, current] as const;
          }

          const next = new Map(current);
          next.set(id, {
            binding: lifecycle,
            value: candidate,
            scope: bindingScope,
          });

          return [{ binding: lifecycle, value: candidate, registered: true }, next] as const;
        });

        if (result.registered) {
          yield* Scope.addFinalizer(
            bindingScope,
            Effect.sync(() => result.binding.dispose())
          );
        } else {
          yield* Scope.close(bindingScope, Exit.void);
        }

        return result.value as ReducerBinding<State, Action>;
      });

    const deactivate: ReducerBindingRegistryService['deactivate'] = (id) =>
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

    const getBinding: ReducerBindingRegistryService['getBinding'] = (id) =>
      Effect.map(Ref.get(bindings), (current) => {
        const registered = current.get(id);

        return registered === undefined ? Option.none() : Option.some(registered.binding);
      });

    const dispatch: ReducerBindingRegistryService['dispatch'] = (id, action) =>
      Effect.flatMap(getBinding(id), (binding) =>
        Option.match(binding, {
          onNone: () => Effect.fail(new Error(`Reducer binding is not registered: ${id}`)),
          onSome: (registered) =>
            Effect.tryPromise({
              try: () => registered.dispatch(action),
              catch: (error) => error,
            }),
        })
      );

    const getBindings: ReducerBindingRegistryService['getBindings'] = () =>
      Effect.map(Ref.get(bindings), (current) => Array.from(current.values(), (registered) => registered.binding));

    return ReducerBindingRegistry.of({
      getOrCreate,
      dispatch,
      deactivate,
      getBinding,
      getBindings,
    });
  });
}
