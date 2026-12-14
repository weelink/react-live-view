import { Effect } from 'effect';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';
import { useSyncState } from '../../src/sync-state/useSyncState.js';

let currentValue: number | undefined;
let updateValue: ((action: number | ((current: number) => number)) => void) | undefined;

const SyncStateProbe = () => {
  const [value, setValue] = useSyncState(0);

  currentValue = value;
  updateValue = setValue;

  return createElement('span', null, value);
};

describe('useSyncState', () => {
  it('supports direct and functional updates across rerenders', async () => {
    currentValue = undefined;
    updateValue = undefined;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        renderer.render(createElement(SyncStateProbe));

        if (updateValue === undefined) {
          throw new Error('The state setter was not initialized.');
        }

        updateValue(5);
        renderer.render(createElement(SyncStateProbe));

        updateValue((current) => current + 2);
        renderer.render(createElement(SyncStateProbe));

        const result = currentValue;

        renderer.unmount();

        return result;
      })
    );

    const result = await Effect.runPromise(program);

    expect(result).toBe(7);
  });

  it('keeps the initial value stable across rerenders', async () => {
    currentValue = undefined;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* SyncBindingRegistry.make;
        const renderer = createReactRenderer({
          syncBindingRegistry: registry,
        });

        renderer.render(createElement(SyncStateProbe));
        renderer.render(createElement(SyncStateProbe));

        const result = currentValue;

        renderer.unmount();

        return result;
      })
    );

    const result = await Effect.runPromise(program);

    expect(result).toBe(0);
  });
});
