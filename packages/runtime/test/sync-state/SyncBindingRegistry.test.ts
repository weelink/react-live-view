import { Effect, Option, Scope } from 'effect';
import { describe, expect, it } from 'vitest';

import { SyncBinding } from '../../src/sync-state/SyncBinding.js';
import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';

describe('SyncBindingId', () => {
  it('creates unique identifiers', () => {
    const first = makeSyncBindingId();
    const second = makeSyncBindingId();

    expect(first).not.toBe(second);
  });
});

describe('SyncBinding', () => {
  it('stores its initial value at revision zero', () => {
    const binding = new SyncBinding(makeSyncBindingId(), 42);

    expect(binding.getSnapshot()).toEqual({
      value: 42,
      revision: 0,
    });
  });

  it('notifies subscribers when a new snapshot is published', () => {
    const binding = new SyncBinding(makeSyncBindingId(), 0);
    let notifications = 0;

    const unsubscribe = binding.subscribe(() => {
      notifications += 1;
    });

    const nextSnapshot = {
      value: 1,
      revision: 1,
    };

    binding.setSnapshot(nextSnapshot);

    expect(binding.getSnapshot()).toBe(nextSnapshot);
    expect(notifications).toBe(1);

    unsubscribe();
    binding.setSnapshot({
      value: 2,
      revision: 2,
    });

    expect(notifications).toBe(1);
  });

  it('does not notify subscribers after disposal', () => {
    const binding = new SyncBinding(makeSyncBindingId(), 0);
    let notifications = 0;

    binding.subscribe(() => {
      notifications += 1;
    });

    binding.dispose();
    binding.setSnapshot({
      value: 1,
      revision: 1,
    });

    expect(binding.isDisposed).toBe(true);
    expect(notifications).toBe(0);
    expect(binding.getSnapshot()).toEqual({
      value: 0,
      revision: 0,
    });
  });

  it('disposes idempotently', () => {
    const binding = new SyncBinding(makeSyncBindingId(), 0);

    binding.dispose();
    binding.dispose();

    expect(binding.isDisposed).toBe(true);
  });
});

describe('SyncBindingRegistry', () => {
  it('activates a binding and returns its scope', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const binding = new SyncBinding(makeSyncBindingId(), 0);

        const scope = yield* registry.activate(binding);
        const registeredScope = yield* registry.getScope(binding.id);

        return { binding, scope, registeredScope };
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isSome(result.registeredScope)).toBe(true);

    if (Option.isSome(result.registeredScope)) {
      expect(result.registeredScope.value).toBe(result.scope);
    }

    expect(result.binding.isDisposed).toBe(true);
  });

  it('returns the existing scope when a binding is activated more than once', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const binding = new SyncBinding(makeSyncBindingId(), 0);

        const first = yield* registry.activate(binding);
        const second = yield* registry.activate(binding);

        return { binding, first, second };
      })
    );

    const result = await Effect.runPromise(program);

    expect(result.second).toBe(result.first);
    expect(result.binding.isDisposed).toBe(true);
  });

  it('disposes a binding when deactivated', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const binding = new SyncBinding(makeSyncBindingId(), 0);

        yield* registry.activate(binding);
        yield* registry.deactivate(binding.id);

        const registeredScope = yield* registry.getScope(binding.id);

        return { binding, registeredScope };
      })
    );

    const result = await Effect.runPromise(program);

    expect(result.binding.isDisposed).toBe(true);
    expect(Option.isNone(result.registeredScope)).toBe(true);
  });

  it('closes additional binding resources when deactivated', async () => {
    let finalized = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const binding = new SyncBinding(makeSyncBindingId(), 0);

        const scope = yield* registry.activate(binding);

        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            finalized += 1;
          })
        );

        yield* registry.deactivate(binding.id);

        expect(finalized).toBe(1);
        expect(binding.isDisposed).toBe(true);
      })
    );

    await Effect.runPromise(program);
  });

  it('allows deactivating an unknown or already inactive binding', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const id = makeSyncBindingId();

        yield* registry.deactivate(id);

        const binding = new SyncBinding(id, 0);

        yield* registry.activate(binding);
        yield* registry.deactivate(id);
        yield* registry.deactivate(id);

        return { binding, scope: yield* registry.getScope(id) };
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result.scope)).toBe(true);
    expect(result.binding.isDisposed).toBe(true);
  });

  it('disposes active bindings when the Session scope closes', async () => {
    const bindings: SyncBinding<number>[] = [];

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;

        for (let index = 0; index < 3; index += 1) {
          const binding = new SyncBinding(makeSyncBindingId(), index);
          bindings.push(binding);

          yield* registry.activate(binding);
        }

        expect(bindings.every((binding) => !binding.isDisposed)).toBe(true);
      })
    );

    await Effect.runPromise(program);

    expect(bindings.every((binding) => binding.isDisposed)).toBe(true);
  });
});
