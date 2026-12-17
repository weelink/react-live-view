import { Effect, Option } from 'effect';
import { createElement, useId } from 'react';
import { describe, expect, it } from 'vitest';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';
import { SyncBinding } from '../../src/sync-state/SyncBinding.js';
import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';
import { useSyncBinding } from '../../src/sync-state/useSyncBinding.js';

const IdentityProbe = ({ ids, index }: { readonly ids: string[]; readonly index: number }) => {
  const id = useId();
  ids[index] = id;

  return createElement('span', null, id);
};

const createIdentityTree = (ids: string[]) =>
  createElement(
    'main',
    null,
    createElement(IdentityProbe, { ids, index: 0 }),
    createElement(IdentityProbe, { ids, index: 1 })
  );

const KeyedIdentityProbe = ({
  ids,
  name,
}: {
  readonly ids: Record<string, string>;
  readonly name: string;
}) => {
  const id = useId();
  ids[name] = id;

  return createElement('span', null, id);
};

const createKeyedIdentityTree = (ids: Record<string, string>, names: readonly string[]) =>
  createElement(
    'main',
    null,
    ...names.map((name) => createElement(KeyedIdentityProbe, { key: name, ids, name }))
  );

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
  it('generates matching useId values for equivalent independent renderer roots', () => {
    const firstIds = ['', ''];
    const secondIds = ['', ''];
    const firstRenderer = createReactRenderer();
    const secondRenderer = createReactRenderer();

    try {
      firstRenderer.render(createIdentityTree(firstIds));
      secondRenderer.render(createIdentityTree(secondIds));

      expect(firstIds).toEqual(secondIds);
      expect(new Set(firstIds).size).toBe(2);
    } finally {
      firstRenderer.unmount();
      secondRenderer.unmount();
    }
  });

  it('preserves keyed useId values on reorder but assigns different IDs in a fresh root', () => {
    const reorderedIds: Record<string, string> = {};
    const freshIds: Record<string, string> = {};
    const reorderedRenderer = createReactRenderer();
    const freshRenderer = createReactRenderer();

    try {
      reorderedRenderer.render(createKeyedIdentityTree(reorderedIds, ['first', 'second']));
      const initialIds = { ...reorderedIds };

      reorderedRenderer.render(createKeyedIdentityTree(reorderedIds, ['second', 'first']));
      freshRenderer.render(createKeyedIdentityTree(freshIds, ['second', 'first']));

      expect(reorderedIds).toEqual(initialIds);
      expect(freshIds).toEqual({
        first: initialIds.second,
        second: initialIds.first,
      });
    } finally {
      reorderedRenderer.unmount();
      freshRenderer.unmount();
    }
  });

  it('assigns different IDs when a conditional sibling is inserted', () => {
    const existingRootIds: Record<string, string> = {};
    const freshRootIds: Record<string, string> = {};
    const existingRootRenderer = createReactRenderer();
    const freshRootRenderer = createReactRenderer();

    try {
      existingRootRenderer.render(createKeyedIdentityTree(existingRootIds, ['target']));
      const originalTargetId = existingRootIds.target;

      existingRootRenderer.render(
        createKeyedIdentityTree(existingRootIds, ['leading', 'target'])
      );
      freshRootRenderer.render(createKeyedIdentityTree(freshRootIds, ['leading', 'target']));

      expect(existingRootIds.target).toBe(originalTargetId);
      expect(freshRootIds.target).not.toBe(existingRootIds.target);
    } finally {
      existingRootRenderer.unmount();
      freshRootRenderer.unmount();
    }
  });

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
