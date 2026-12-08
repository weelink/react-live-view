import { act, createElement, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let updateCounter: ((value: number) => void) | undefined;

const itemSetters = new Map<string, (value: string) => void>();

function Counter() {
  const [count, setCount] = useState(0);
  updateCounter = setCount;

  return createElement('span', null, String(count));
}

function StatefulItem({ id }: { readonly id: string }) {
  const [value, setValue] = useState(id.toUpperCase());
  itemSetters.set(id, setValue);

  return createElement('span', { 'data-key': id }, value);
}

const renderers: Array<ReturnType<typeof createReactRenderer>> = [];

const makeRenderer = () => {
  const renderer = createReactRenderer();
  renderers.push(renderer);
  return renderer;
};

afterEach(() => {
  itemSetters.clear();

  act(() => {
    for (const renderer of renderers.splice(0)) {
      renderer.unmount();
    }
  });
});

describe('ReactRenderer', () => {
  it('renders host elements and text nodes', () => {
    const renderer = makeRenderer();

    act(() => {
      renderer.render(createElement('div', { id: 'root' }, 'Hello'));
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    expect(rootId).toBeDefined();

    const root = getNode(tree, rootId!);

    expect(root).toMatchObject({
      kind: 'element',
      tagName: 'div',
      props: { id: 'root' },
    });

    if (root?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    expect(root.children).toHaveLength(1);

    const text = getNode(tree, root.children[0]!);

    expect(text).toMatchObject({
      kind: 'text',
      text: 'Hello',
    });
  });

  it('updates host props and text on rerender', () => {
    const renderer = makeRenderer();

    act(() => {
      renderer.render(createElement('div', { title: 'before' }, 'Before'));
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    if (rootId === undefined) {
      throw new Error('Expected a root node.');
    }

    const initialRoot = getNode(tree, rootId);

    if (initialRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    const textId = initialRoot.children[0];

    expect(textId).toBeDefined();

    act(() => {
      renderer.render(createElement('div', { title: 'after' }, 'After'));
    });

    expect(getNode(tree, rootId)).toMatchObject({
      kind: 'element',
      props: { title: 'after' },
    });

    expect(getNode(tree, textId!)).toMatchObject({
      kind: 'text',
      text: 'After',
    });
  });

  it('preserves React component state across updates', async () => {
    updateCounter = undefined;

    const renderer = makeRenderer();

    await act(async () => {
      renderer.render(createElement(Counter));
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    if (rootId === undefined) {
      throw new Error('Expected a root node.');
    }

    const initialRoot = getNode(tree, rootId);

    if (initialRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    const textId = initialRoot.children[0];

    expect(getNode(tree, textId!)).toMatchObject({
      kind: 'text',
      text: '0',
    });

    await act(async () => {
      updateCounter?.(1);
    });

    expect(getNode(tree, textId!)).toMatchObject({
      kind: 'text',
      text: '1',
    });
  });

  it('preserves host node identity when keyed siblings are reordered', () => {
    const renderer = makeRenderer();

    const renderItems = (order: readonly string[]) =>
      createElement('div', null, ...order.map((key) => createElement('span', { key, 'data-key': key }, key)));

    act(() => {
      renderer.render(renderItems(['a', 'b']));
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    if (rootId === undefined) {
      throw new Error('Expected a root node.');
    }

    const initialRoot = getNode(tree, rootId);

    if (initialRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    const [firstId, secondId] = initialRoot.children;

    expect(firstId).toBeDefined();
    expect(secondId).toBeDefined();

    act(() => {
      renderer.render(renderItems(['b', 'a']));
    });

    const updatedRoot = getNode(tree, rootId);

    if (updatedRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    expect(updatedRoot.children).toEqual([secondId, firstId]);
  });

  it('preserves component state with its key when siblings are reordered', async () => {
    itemSetters.clear();

    const renderer = makeRenderer();

    const renderItems = (order: readonly string[]) =>
      createElement('div', null, ...order.map((id) => createElement(StatefulItem, { key: id, id })));

    await act(async () => {
      renderer.render(renderItems(['a', 'b']));
    });

    await act(async () => {
      itemSetters.get('a')?.('A*');
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    if (rootId === undefined) {
      throw new Error('Expected a root node.');
    }

    const initialRoot = getNode(tree, rootId);

    if (initialRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    const [initialAId, initialBId] = initialRoot.children;

    expect(initialAId).toBeDefined();
    expect(initialBId).toBeDefined();

    await act(async () => {
      renderer.render(renderItems(['b', 'a']));
    });

    const updatedRoot = getNode(tree, rootId);

    if (updatedRoot?.kind !== 'element') {
      throw new Error('Expected an element root.');
    }

    expect(updatedRoot.children).toEqual([initialBId, initialAId]);

    const updatedA = getNode(tree, updatedRoot.children[1]!);

    if (updatedA?.kind !== 'element') {
      throw new Error('Expected the reordered A element.');
    }

    const updatedAText = getNode(tree, updatedA.children[0]!);

    expect(updatedAText).toMatchObject({
      kind: 'text',
      text: 'A*',
    });
  });

  it('stores event handlers separately from host props', () => {
    const renderer = makeRenderer();
    const onClick = () => undefined;

    act(() => {
      renderer.render(createElement('button', { type: 'button', onClick, title: 'Click me' }, 'Click'));
    });

    const tree = renderer.getHostTree();
    const [rootId] = getRootChildren(tree);

    expect(rootId).toBeDefined();

    expect(getNode(tree, rootId!)).toMatchObject({
      kind: 'element',
      props: { title: 'Click me' },
      events: { onClick },
    });
  });

  it('removes all committed nodes when unmounted', () => {
    const renderer = makeRenderer();

    act(() => {
      renderer.render(createElement('div', null, createElement('span', null, 'Hello')));
    });

    expect(getRootChildren(renderer.getHostTree())).toHaveLength(1);

    act(() => {
      renderer.unmount();
    });

    expect(getRootChildren(renderer.getHostTree())).toEqual([]);
  });
});
