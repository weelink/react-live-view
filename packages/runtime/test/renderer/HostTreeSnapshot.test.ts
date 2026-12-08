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

  it('copies event binding metadata without copying handler functions', () => {
    const tree = makeHostTree();
    const rootId = makeHostNodeId();
    const onClick = () => undefined;

    insert(tree, null, {
      id: rootId,
      kind: 'element',
      tagName: 'button',
      props: {
        type: 'button',
      },
      events: {
        onClick,
      },
      children: [],
    });

    const snapshot = createHostTreeSnapshot(tree);
    const root = snapshot.root[0];

    expect(root).toMatchObject({
      type: 'element',
      events: [
        {
          id: `${rootId}:onClick`,
          eventType: 'onClick',
        },
      ],
    });

    expect(JSON.stringify(snapshot)).not.toContain('onClick()');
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
