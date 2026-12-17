import { Effect, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { ReducerBindingRegistry } from '../../src/sync-reducer/ReducerBindingRegistry.js';
import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';

describe('ReducerBindingRegistry', () => {
  it('reuses the first binding and ignores later initial states for the same identity', async () => {
    const id = makeSyncBindingId('user:counter');

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          const first = yield* registry.getOrCreate(id, (state: number, action: number) => state + action, 10);
          const second = yield* registry.getOrCreate(id, () => -1, 100);

          return { first, second };
        })
      )
    );

    expect(result.second).toBe(result.first);
    expect(result.second.getSnapshot()).toEqual({
      state: 10,
      revision: 0,
    });
    expect(result.first.isDisposed).toBe(true);
  });

  it('keeps identical binding IDs isolated in separate execution contexts', async () => {
    const id = makeSyncBindingId('counter');

    const first = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          return yield* registry.getOrCreate(id, (state: number) => state + 1, 1);
        })
      )
    );

    const second = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          return yield* registry.getOrCreate(id, (state: number) => state + 1, 2);
        })
      )
    );

    expect(first).not.toBe(second);
    expect(first.getSnapshot().state).toBe(1);
    expect(second.getSnapshot().state).toBe(2);
  });

  it('dispatches actions to an existing binding and rejects unknown IDs', async () => {
    const id = makeSyncBindingId('counter');
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          yield* registry.getOrCreate(id, (state: number, action: number) => state + action, 4);
          yield* registry.dispatch(id, 3);
          const binding = yield* registry.getBinding(id);
          return Option.isSome(binding) ? binding.value.getSnapshot() : undefined;
        })
      )
    );
    expect(result).toEqual({ state: 7, revision: 1 });
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const registry = yield* ReducerBindingRegistry.make;
            yield* registry.dispatch(id, 1);
          })
        )
      )
    ).rejects.toThrow('Reducer binding is not registered');
  });

  it('deactivates a binding and releases its scope', async () => {
    const id = makeSyncBindingId('counter');

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          const binding = yield* registry.getOrCreate(id, (state: number) => state + 1, 0);

          yield* registry.deactivate(id);

          return {
            binding,
            registered: yield* registry.getBinding(id),
          };
        })
      )
    );

    expect(result.binding.isDisposed).toBe(true);
    expect(Option.isNone(result.registered)).toBe(true);
  });

  it('disposes all registered bindings when the execution-context scope closes', async () => {
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ReducerBindingRegistry.make;
          const first = yield* registry.getOrCreate(makeSyncBindingId('first'), (state: number) => state + 1, 1);
          const second = yield* registry.getOrCreate(makeSyncBindingId('second'), (state: number) => state + 1, 2);

          return [first, second] as const;
        })
      )
    );

    expect(result.every((binding) => binding.isDisposed)).toBe(true);
  });
});
