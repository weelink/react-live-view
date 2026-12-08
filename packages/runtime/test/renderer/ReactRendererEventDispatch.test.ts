import { act, createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RemoteEventPayload } from '../../src/protocol/RemoteEventSchema.js';
import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const renderers: Array<ReturnType<typeof createReactRenderer>> = [];

const makeRenderer = () => {
  const renderer = createReactRenderer();
  renderers.push(renderer);
  return renderer;
};

function Counter() {
  const [count, setCount] = useState(0);

  return createElement(
    'button',
    {
      onClick: () => setCount((current) => current + 1),
      type: 'button',
    },
    String(count)
  );
}

const clickEvent = (nodeId: string, tagName: string): RemoteEventPayload => ({
  type: 'click',
  target: {
    nodeId,
    tagName,
  },
  currentTarget: {
    nodeId,
    tagName,
  },
  button: 0,
  buttons: 1,
  clientX: 10,
  clientY: 20,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
});

afterEach(() => {
  act(() => {
    for (const renderer of renderers.splice(0)) {
      renderer.unmount();
    }
  });
});

describe('ReactRenderer.dispatchEvent', () => {
  it('invokes the handler associated with the React event prop', () => {
    const renderer = makeRenderer();
    const onClick = vi.fn();

    act(() => {
      renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    const result = renderer.dispatchEvent(`${nodeId}:onClick`, clickEvent(nodeId!, 'button'));

    expect(result).toEqual({
      dispatched: true,
      result: undefined,
    });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('uses the latest committed handler after a rerender', () => {
    const renderer = makeRenderer();
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();

    act(() => {
      renderer.render(createElement('button', { onClick: firstHandler, type: 'button' }, 'Click'));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    act(() => {
      renderer.render(createElement('button', { onClick: secondHandler, type: 'button' }, 'Click'));
    });

    const result = renderer.dispatchEvent(`${nodeId}:onClick`, clickEvent(nodeId!, 'button'));

    expect(result.dispatched).toBe(true);
    expect(firstHandler).not.toHaveBeenCalled();
    expect(secondHandler).toHaveBeenCalledOnce();
  });

  it('ignores events for nodes that have been removed', () => {
    const renderer = makeRenderer();
    const onClick = vi.fn();

    act(() => {
      renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    act(() => {
      renderer.render(null);
    });

    const result = renderer.dispatchEvent(`${nodeId}:onClick`, clickEvent(nodeId!, 'button'));

    expect(result).toEqual({
      dispatched: false,
      reason: 'missing-node',
    });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ignores events when the handler has been removed', () => {
    const renderer = makeRenderer();

    act(() => {
      renderer.render(createElement('button', { onClick: vi.fn(), type: 'button' }, 'Click'));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    act(() => {
      renderer.render(createElement('button', { type: 'button' }, 'Click'));
    });

    const result = renderer.dispatchEvent(`${nodeId}:onClick`, clickEvent(nodeId!, 'button'));

    expect(result).toEqual({
      dispatched: false,
      reason: 'missing-handler',
    });
  });

  it('ignores an event whose currentTarget does not match the binding', () => {
    const renderer = makeRenderer();
    const onClick = vi.fn();

    act(() => {
      renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    const result = renderer.dispatchEvent(`${nodeId}:onClick`, clickEvent('another-node', 'button'));

    expect(result).toEqual({
      dispatched: false,
      reason: 'invalid-event',
    });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ignores a payload whose event type does not match the React prop', () => {
    const renderer = makeRenderer();
    const onChange = vi.fn();

    act(() => {
      renderer.render(createElement('input', { onChange }));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());

    expect(nodeId).toBeDefined();

    const result = renderer.dispatchEvent(`${nodeId}:onChange`, clickEvent(nodeId!, 'input'));

    expect(result).toEqual({
      dispatched: false,
      reason: 'invalid-event',
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('ignores malformed binding identifiers', () => {
    const renderer = makeRenderer();

    const result = renderer.dispatchEvent('not-a-valid-binding', clickEvent('node-1', 'button'));

    expect(result).toEqual({
      dispatched: false,
      reason: 'invalid-binding',
    });
  });

  it('preserves React state updates initiated by a dispatched handler', () => {
    const renderer = makeRenderer();

    act(() => {
      renderer.render(createElement(Counter));
    });

    const [buttonId] = getRootChildren(renderer.getHostTree());

    expect(buttonId).toBeDefined();

    const button = getNode(renderer.getHostTree(), buttonId!);

    if (button?.kind !== 'element') {
      throw new Error('Expected a button element.');
    }

    const [textId] = button.children;

    expect(textId).toBeDefined();

    act(() => {
      renderer.dispatchEvent(`${buttonId}:onClick`, clickEvent(buttonId!, 'button'));
    });

    expect(getNode(renderer.getHostTree(), textId!)).toMatchObject({
      kind: 'text',
      text: '1',
    });
  });
});
