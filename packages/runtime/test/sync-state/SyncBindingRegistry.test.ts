import { Effect, Option, Scope } from 'effect';
import { describe, expect, it } from 'vitest';

import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';

describe('SyncBindingId', () => {
  it('creates unique identifiers', () => {
    const first = makeSyncBindingId();
    const second = makeSyncBindingId();

    expect(first).not.toBe(second);
  });
});

describe('SyncBindingRegistry', () => {
  it('activates a binding and returns its scope', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const id = makeSyncBindingId();

        const scope = yield* registry.activate(id);
        const registeredScope = yield* registry.getScope(id);

        return { scope, registeredScope };
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isSome(result.registeredScope)).toBe(true);

    if (Option.isSome(result.registeredScope)) {
      expect(result.registeredScope.value).toBe(result.scope);
    }
  });

  it('returns the existing scope when a binding is activated more than once', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const id = makeSyncBindingId();

        const first = yield* registry.activate(id);
        const second = yield* registry.activate(id);

        return { first, second };
      })
    );

    const result = await Effect.runPromise(program);

    expect(result.second).toBe(result.first);
  });

  it('closes binding resources when deactivated', async () => {
    let finalized = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const id = makeSyncBindingId();

        const scope = yield* registry.activate(id);

        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            finalized += 1;
          })
        );

        yield* registry.deactivate(id);

        expect(finalized).toBe(1);
        expect(Option.isNone(yield* registry.getScope(id))).toBe(true);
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
        yield* registry.activate(id);
        yield* registry.deactivate(id);
        yield* registry.deactivate(id);

        return yield* registry.getScope(id);
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result)).toBe(true);
  });

  it('closes active binding resources when the Session scope closes', async () => {
    let finalized = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;

        for (let index = 0; index < 3; index += 1) {
          const scope = yield* registry.activate(makeSyncBindingId());

          yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => {
              finalized += 1;
            })
          );
        }

        expect(finalized).toBe(0);
      })
    );

    await Effect.runPromise(program);

    expect(finalized).toBe(3);
  });
});
