import { describe, expect, it } from 'vitest';

import { makeHostNodeId } from '../../src/renderer/HostNode.js';
import { insert, makeHostTree } from '../../src/renderer/HostTree.js';
import { createHostTreeSnapshot, HostTreeSnapshotError } from '../../src/renderer/HostTreeSnapshot.js';

describe('createHostTreeSnapshot', () => {
  it('creates an immutable snapshot preserving node identity and structure', () => {
    const tree = makeHostTree();
    const rootId = makeHostNodeId();
    const textId = makeHostNodeId();

    insert(tree, null, {
      id: rootId,
      kind: 'element',
      tagName: 'div',
      props: {
        id: 'root',
        style: {
          display: 'flex',
          gap: 8,
        },
      },
      events: {},
      children: [
        {
          id: textId,
          kind: 'text',
          text: 'Hello',
        },
      ],
    });

    const snapshot = createHostTreeSnapshot(tree);

    expect(snapshot.root).toHaveLength(1);
    expect(snapshot.root[0]).toMatchObject({
      id: rootId,
      type: 'element',
      tagName: 'div',
      props: {
        id: 'root',
        style: {
          display: 'flex',
          gap: 8,
        },
      },
      children: [
        {
          id: textId,
          type: 'text',
          value: 'Hello',
        },
      ],
    });

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.root)).toBe(true);
    expect(Object.isFrozen(snapshot.root[0])).toBe(true);

    if (snapshot.root[0]?.type !== 'element') {
      throw new Error('Expected an element snapshot.');
    }

    expect(Object.isFrozen(snapshot.root[0].props)).toBe(true);
    expect(Object.isFrozen(snapshot.root[0].props.style)).toBe(true);
    expect(Object.isFrozen(snapshot.root[0].children)).toBe(true);
  });

  it('converts React event props into native event bindings', () => {
    const tree = makeHostTree();
    const rootId = makeHostNodeId();

    insert(tree, null, {
      id: rootId,
      kind: 'element',
      tagName: 'button',
      props: {
        type: 'button',
      },
      events: {
        onClick: () => undefined,
      },
      children: [],
    });

    const snapshot = createHostTreeSnapshot(tree);

    expect(snapshot.root[0]).toMatchObject({
      type: 'element',
      events: [
        {
          id: `${rootId}:click`,
          eventType: 'click',
        },
      ],
    });
  });

  it('maps onChange to the native event appropriate for the element', () => {
    const tree = makeHostTree();
    const inputId = makeHostNodeId();
    const selectId = makeHostNodeId();

    insert(tree, null, {
      id: inputId,
      kind: 'element',
      tagName: 'input',
      props: {
        type: 'text',
      },
      events: {
        onChange: () => undefined,
      },
      children: [],
    });

    insert(tree, null, {
      id: selectId,
      kind: 'element',
      tagName: 'select',
      props: {},
      events: {
        onChange: () => undefined,
      },
      children: [],
    });

    const snapshot = createHostTreeSnapshot(tree);

    expect(snapshot.root[0]).toMatchObject({
      events: [{ id: `${inputId}:input`, eventType: 'input' }],
    });

    expect(snapshot.root[1]).toMatchObject({
      events: [{ id: `${selectId}:change`, eventType: 'change' }],
    });
  });

  it('emits only one binding when multiple React props map to the same native event', () => {
    const tree = makeHostTree();
    const rootId = makeHostNodeId();

    insert(tree, null, {
      id: rootId,
      kind: 'element',
      tagName: 'input',
      props: {
        type: 'text',
      },
      events: {
        onInput: () => undefined,
        onChange: () => undefined,
      },
      children: [],
    });

    const snapshot = createHostTreeSnapshot(tree);

    expect(snapshot.root[0]).toMatchObject({
      events: [{ id: `${rootId}:input`, eventType: 'input' }],
    });
  });

  it('rejects unsupported React event props', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'button',
      props: {},
      events: {
        onFocus: () => undefined,
      },
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });

  it('rejects undefined property values', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'div',
      props: {
        title: undefined,
      },
      events: {},
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });

  it('rejects non-finite numbers', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'div',
      props: {
        value: Number.NaN,
      },
      events: {},
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });

  it('rejects non-plain objects', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'div',
      props: {
        createdAt: new Date(),
      },
      events: {},
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });

  it('rejects cyclic property values', () => {
    const tree = makeHostTree();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'div',
      props: {
        data: cyclic,
      },
      events: {},
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });
});
