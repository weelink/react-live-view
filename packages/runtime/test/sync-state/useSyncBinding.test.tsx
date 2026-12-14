import { Effect, Option } from 'effect';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';
import type { SyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';
import { useSyncBinding } from '../../src/sync-state/useSyncBinding.js';

let firstBindingId: SyncBindingId | undefined;
const bindingIds: SyncBindingId[] = [];

const LifecycleProbe = () => {
  firstBindingId = useSyncBinding();
  return null;
};

const RerenderProbe = ({ value }: { readonly value: number }) => {
  bindingIds.push(useSyncBinding());
  return createElement('span', null, value);
};

describe('useSyncBinding', () => {
  it('activates after commit and deactivates on unmount', async () => {
    firstBindingId = undefined;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        renderer.render(createElement(LifecycleProbe));

        const id = firstBindingId;

        if (id === undefined) {
          throw new Error('The binding was not created.');
        }

        const activeScope = yield* registry.getScope(id);

        renderer.unmount();

        const inactiveScope = yield* registry.getScope(id);

        return { activeScope, inactiveScope };
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isSome(result.activeScope)).toBe(true);
    expect(Option.isNone(result.inactiveScope)).toBe(true);
  });

  it('keeps the binding identity stable across rerenders', async () => {
    bindingIds.length = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        renderer.render(createElement(RerenderProbe, { value: 1 }));
        renderer.render(createElement(RerenderProbe, { value: 2 }));

        renderer.unmount();
      })
    );

    await Effect.runPromise(program);

    expect(bindingIds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(bindingIds).size).toBe(1);
  });
});
