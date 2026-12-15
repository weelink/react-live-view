import { Effect, Option } from 'effect';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';
import { SyncBinding } from '../../src/sync-state/SyncBinding.js';
import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';
import { useSyncBinding } from '../../src/sync-state/useSyncBinding.js';

let lifecycleBinding: SyncBinding<number> | undefined;
const rerenderBindings: SyncBinding<number>[] = [];

const LifecycleProbe = () => {
  lifecycleBinding = useSyncBinding(0);
  return null;
};

const RerenderProbe = ({ value }: { readonly value: number }) => {
  rerenderBindings.push(useSyncBinding(value));
  return createElement('span', null, value);
};

let sharedBinding: SyncBinding<number> | undefined;

const SharedBindingProbe = () => {
  sharedBinding = useSyncBinding(0, 'test:shared');
  return null;
};

describe('useSyncBinding', () => {
  it('activates after commit and disposes on unmount', async () => {
    lifecycleBinding = undefined;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        renderer.render(createElement(LifecycleProbe));

        const binding = lifecycleBinding;

        if (binding === undefined) {
          throw new Error('The binding was not created.');
        }

        const activeScope = yield* registry.getScope(binding.id);

        renderer.unmount();

        const inactiveScope = yield* registry.getScope(binding.id);

        return { binding, activeScope, inactiveScope };
      })
    );

    const result = await Effect.runPromise(program);

    expect(Option.isSome(result.activeScope)).toBe(true);
    expect(Option.isNone(result.inactiveScope)).toBe(true);
    expect(result.binding.isDisposed).toBe(true);
  });

  it('keeps the binding and its initial value stable across rerenders', async () => {
    rerenderBindings.length = 0;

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

    expect(rerenderBindings.length).toBeGreaterThanOrEqual(2);
    expect(new Set(rerenderBindings).size).toBe(1);
    expect(rerenderBindings[0]?.getSnapshot()).toEqual({
      value: 1,
      revision: 0,
    });
  });

  it('reuses a binding that was registered before the hook mounted', async () => {
    sharedBinding = undefined;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        const id = makeSyncBindingId('test:shared');
        const existing = new SyncBinding(id, 42, 'owner');

        yield* registry.activate(existing);

        renderer.render(createElement(SharedBindingProbe));

        const result = sharedBinding === existing;

        renderer.unmount();

        return result;
      })
    );

    expect(await Effect.runPromise(program)).toBe(true);
  });
});
