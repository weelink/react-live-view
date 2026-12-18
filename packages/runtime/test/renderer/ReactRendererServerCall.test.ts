import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createClientComponentReference } from '../../src/internal/ClientComponentReference.js';
import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { createHostTreeSnapshot } from '../../src/renderer/HostTreeSnapshot.js';
import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ClientReference = createClientComponentReference('rlv-client:ClientComposer.tsx#default');

const makeRenderer = () => createReactRenderer();

describe('ReactRenderer server capability dispatch', () => {
  it('retains implementations on the server and publishes only method names', () => {
    const renderer = makeRenderer();
    const submit = vi.fn((draft: string) => ({ id: `saved:${draft}` }));

    act(() => {
      renderer.render(createElement(ClientReference, { server: { submit }, label: 'Composer' }));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());
    expect(nodeId).toBeDefined();

    const node = getNode(renderer.getHostTree(), nodeId!);
    expect(node?.kind).toBe('element');
    expect(node?.kind === 'element' ? node.serverMethods?.submit : undefined).toBe(submit);

    const snapshot = createHostTreeSnapshot(renderer.getHostTree());
    expect(snapshot.root[0]).toMatchObject({
      type: 'client-component',
      props: { label: 'Composer' },
      serverMethods: ['submit'],
    });
    expect(JSON.stringify(snapshot)).not.toContain('saved:');

    const dispatched = renderer.dispatchServerCall(nodeId!, 'submit', ['hello']);
    expect(dispatched).toEqual({ dispatched: true, result: { id: 'saved:hello' } });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith('hello');

    const unknown = renderer.dispatchServerCall(nodeId!, 'deleteAll', []);
    expect(unknown).toEqual({ dispatched: false, reason: 'missing-method' });
  });

  it('uses the latest committed implementation when a capability is replaced', () => {
    const renderer = makeRenderer();
    const first = vi.fn(() => 'first');
    const second = vi.fn(() => 'second');

    act(() => {
      renderer.render(createElement(ClientReference, { server: { submit: first } }));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());
    expect(nodeId).toBeDefined();

    act(() => {
      renderer.render(createElement(ClientReference, { server: { submit: second } }));
    });

    const dispatched = renderer.dispatchServerCall(nodeId!, 'submit', []);
    expect(dispatched).toEqual({ dispatched: true, result: 'second' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it('rejects dispatch after the Client Component node is removed', () => {
    const renderer = makeRenderer();
    const submit = vi.fn(() => 'saved');

    act(() => {
      renderer.render(createElement(ClientReference, { server: { submit } }));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());
    expect(nodeId).toBeDefined();

    act(() => {
      renderer.render(null);
    });

    expect(renderer.dispatchServerCall(nodeId!, 'submit', [])).toEqual({
      dispatched: false,
      reason: 'missing-node',
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('does not expose server implementations as serializable client props', () => {
    const renderer = makeRenderer();
    const submit = vi.fn(() => 'saved');

    act(() => {
      renderer.render(createElement(ClientReference, { server: { submit }, label: 'Composer' }));
    });

    const [nodeId] = getRootChildren(renderer.getHostTree());
    expect(nodeId).toBeDefined();

    const node = getNode(renderer.getHostTree(), nodeId!);
    expect(node?.kind).toBe('element');
    expect(node?.kind === 'element' ? node.props : {}).toEqual({
      componentId: 'rlv-client:ClientComposer.tsx#default',
      label: 'Composer',
    });
  });
});
