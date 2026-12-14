import { createRequire } from 'node:module';
import { act, createElement, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';

interface RefreshSignature {
  (): void;
  (type: unknown, key: string): void;
}

interface ReactRefreshRuntime {
  readonly injectIntoGlobalHook: (globalObject: typeof globalThis) => void;
  readonly register: (type: unknown, id: string) => void;
  readonly createSignatureFunctionForTransform: () => RefreshSignature;
  readonly performReactRefresh: () => unknown;
}

const require = createRequire(import.meta.url);
const refreshRuntime = require('react-refresh/runtime') as ReactRefreshRuntime;

refreshRuntime.injectIntoGlobalHook(globalThis);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let updateCounter: ((value: number) => void) | undefined;

const signatureV1 = refreshRuntime.createSignatureFunctionForTransform();

function CounterV1() {
  signatureV1();

  const [count, setCount] = useState(0);
  updateCounter = setCount;

  return createElement('span', null, `Version 1: ${count}`);
}

signatureV1(CounterV1, 'Counter');
refreshRuntime.register(CounterV1, 'react-live-view/test/Counter');

const signatureV2 = refreshRuntime.createSignatureFunctionForTransform();

function CounterV2() {
  signatureV2();

  const [count, setCount] = useState(0);
  updateCounter = setCount;

  return createElement('span', null, `Version 2: ${count}`);
}

signatureV2(CounterV2, 'Counter');
refreshRuntime.register(CounterV2, 'react-live-view/test/Counter');

const renderers: Array<ReturnType<typeof createReactRenderer>> = [];

const makeRenderer = () => {
  const renderer = createReactRenderer();
  renderers.push(renderer);
  return renderer;
};

afterEach(() => {
  updateCounter = undefined;

  act(() => {
    for (const renderer of renderers.splice(0)) {
      renderer.unmount();
    }
  });
});

describe('React Fast Refresh integration', () => {
  it('preserves component state when a registered component family is updated', async () => {
    const renderer = makeRenderer();

    await act(async () => {
      renderer.render(createElement(CounterV1));
    });

    await act(async () => {
      updateCounter?.(7);
    });

    const tree = renderer.getHostTree();

    const readText = () => {
      const [rootId] = getRootChildren(tree);

      if (rootId === undefined) {
        throw new Error('Expected a root node.');
      }

      const root = getNode(tree, rootId);

      if (root?.kind !== 'element') {
        throw new Error('Expected an element root.');
      }

      const text = getNode(tree, root.children[0]!);

      if (text?.kind !== 'text') {
        throw new Error('Expected a text node.');
      }

      return text.text;
    };

    expect(readText()).toBe('Version 1: 7');

    await act(async () => {
      refreshRuntime.performReactRefresh();
    });

    expect(readText()).toBe('Version 2: 7');
  });
});
