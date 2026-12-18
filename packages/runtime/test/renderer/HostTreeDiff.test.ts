import { describe, expect, it } from 'vitest';

import type { HostTreeSnapshot, SerializableValue } from '../../src/protocol/HostTreeSchema.js';
import type { HostTreeMutation } from '../../src/protocol/MessageSchema.js';
import type { HostNodeId, HostSubtree } from '../../src/renderer/HostNode.js';
import {
  getNode,
  insert,
  makeHostTree,
  move,
  remove,
  updateEvents,
  updateProps,
  updateText,
} from '../../src/renderer/HostTree.js';
import { diffHostTreeSnapshots, HostTreeDiffError } from '../../src/renderer/HostTreeDiff.js';
import { createHostTreeSnapshot } from '../../src/renderer/HostTreeSnapshot.js';

const element = (
  id: string,
  tagName: string,
  children: readonly HostTreeSnapshot['root'][number][] = [],
  props: Readonly<Record<string, SerializableValue>> = {},
  events: readonly {
    readonly id: string;
    readonly propName: 'onClick' | 'onInput' | 'onChange' | 'onSubmit' | 'onKeyDown' | 'onKeyUp';
  }[] = []
): HostTreeSnapshot['root'][number] => ({
  id,
  type: 'element',
  tagName,
  props,
  events,
  children,
});

const text = (id: string, value: string): HostTreeSnapshot['root'][number] => ({
  id,
  type: 'text',
  value,
});

const makeSnapshot = (...root: HostTreeSnapshot['root'][number][]): HostTreeSnapshot => ({
  root,
});

const toSubtree = (node: HostTreeSnapshot['root'][number]): HostSubtree => {
  if (node.type === 'text') {
    return {
      id: node.id as HostNodeId,
      kind: 'text',
      text: node.value,
    };
  }

  return {
    id: node.id as HostNodeId,
    kind: 'element',
    tagName: node.tagName,
    props: node.props,
    events: Object.fromEntries(node.events.map((event) => [event.propName, () => undefined])),
    children: node.children.map(toSubtree),
  };
};

const makeTree = (snapshot: HostTreeSnapshot) => {
  const tree = makeHostTree();

  for (const node of snapshot.root) {
    insert(tree, null, toSubtree(node));
  }

  return tree;
};

const applyMutations = (tree: ReturnType<typeof makeHostTree>, mutations: readonly HostTreeMutation[]): void => {
  for (const mutation of mutations) {
    switch (mutation.type) {
      case 'insert': {
        const parentId = mutation.parentId === 'root' ? null : (mutation.parentId as HostNodeId);
        insert(
          tree,
          parentId,
          toSubtree(mutation.node),
          mutation.beforeNodeId === null ? undefined : (mutation.beforeNodeId as HostNodeId)
        );
        break;
      }

      case 'remove':
        remove(tree, mutation.nodeId as HostNodeId);
        break;

      case 'move': {
        const parentId = mutation.parentId === 'root' ? null : (mutation.parentId as HostNodeId);
        move(
          tree,
          parentId,
          mutation.nodeId as HostNodeId,
          mutation.beforeNodeId === null ? undefined : (mutation.beforeNodeId as HostNodeId)
        );
        break;
      }

      case 'update': {
        const node = getNode(tree, mutation.nodeId as HostNodeId);

        if (node === undefined || node.kind !== 'element') {
          throw new Error(`Expected element node "${mutation.nodeId}".`);
        }

        const props: Record<string, unknown> = { ...node.props };

        for (const key of mutation.remove) {
          delete props[key];
        }

        Object.assign(props, mutation.set);
        updateProps(tree, node.id, props);

        if (mutation.events !== undefined) {
          updateEvents(
            tree,
            node.id,
            Object.fromEntries(mutation.events.map((event) => [event.propName, () => undefined]))
          );
        }

        break;
      }

      case 'update-text':
        updateText(tree, mutation.nodeId as HostNodeId, mutation.value);
        break;
    }
  }
};

describe('diffHostTreeSnapshots', () => {
  it('returns no mutations for identical snapshots', () => {
    const snapshot = makeSnapshot(element('a', 'div', [text('b', 'Hello')], { title: 'Greeting' }));

    expect(diffHostTreeSnapshots(snapshot, snapshot)).toEqual([]);
  });

  it('updates properties, event bindings, and text values', () => {
    const previous = makeSnapshot(
      element('a', 'button', [text('b', 'Before')], { title: 'Old' }, [{ id: 'a:onClick', propName: 'onClick' }])
    );

    const next = makeSnapshot(
      element('a', 'button', [text('b', 'After')], { disabled: true }, [{ id: 'a:onChange', propName: 'onChange' }])
    );

    const mutations = diffHostTreeSnapshots(previous, next);

    expect(mutations).toEqual(
      expect.arrayContaining([
        {
          type: 'update',
          nodeId: 'a',
          set: { disabled: true },
          remove: ['title'],
          events: [{ id: 'a:onChange', propName: 'onChange' }],
        },
        {
          type: 'update-text',
          nodeId: 'b',
          value: 'After',
        },
      ])
    );

    const tree = makeTree(previous);
    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
  });

  it('inserts new elements shallowly and then inserts their descendants', () => {
    const previous = makeSnapshot(element('a', 'main'));
    const next = makeSnapshot(element('a', 'main', [element('b', 'section', [text('c', 'New content')])]));

    const mutations = diffHostTreeSnapshots(previous, next);

    expect(mutations[0]).toMatchObject({
      type: 'insert',
      parentId: 'a',
      beforeNodeId: null,
      node: {
        id: 'b',
        type: 'element',
        children: [],
      },
    });

    const tree = makeTree(previous);
    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
  });

  it('reorders siblings without changing their identifiers', () => {
    const previous = makeSnapshot(
      element('a', 'main', [element('b', 'div'), element('c', 'div'), element('d', 'div')])
    );

    const next = makeSnapshot(element('a', 'main', [element('d', 'div'), element('b', 'div'), element('c', 'div')]));

    const mutations = diffHostTreeSnapshots(previous, next);
    const tree = makeTree(previous);

    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
    expect(mutations.some((mutation) => mutation.type === 'move' && ['b', 'c', 'd'].includes(mutation.nodeId))).toBe(
      true
    );
  });

  it('moves an existing node between parents while preserving its identity', () => {
    const previous = makeSnapshot(
      element('a', 'main', [element('b', 'section', [element('d', 'span')]), element('c', 'section')])
    );

    const next = makeSnapshot(
      element('a', 'main', [element('b', 'section'), element('c', 'section', [element('d', 'span')])])
    );

    const mutations = diffHostTreeSnapshots(previous, next);
    const tree = makeTree(previous);

    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
    expect(mutations.some((mutation) => mutation.type === 'move' && mutation.nodeId === 'd')).toBe(true);
  });

  it('preserves surviving descendants when an old ancestor is removed', () => {
    const previous = makeSnapshot(
      element('a', 'main', [
        element('b', 'section', [element('c', 'div', [element('d', 'span')])]),
        element('e', 'section'),
      ])
    );

    const next = makeSnapshot(element('a', 'main', [element('e', 'section', [element('d', 'span')])]));

    const mutations = diffHostTreeSnapshots(previous, next);
    const tree = makeTree(previous);

    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
    expect(mutations.some((mutation) => mutation.type === 'remove' && mutation.nodeId === 'b')).toBe(true);
    expect(mutations.some((mutation) => mutation.type === 'remove' && mutation.nodeId === 'c')).toBe(false);
  });

  it('moves a node to the end of its parent using a null anchor', () => {
    const previous = makeSnapshot(
      element('a', 'main', [element('b', 'div'), element('c', 'div'), element('d', 'div')])
    );

    const next = makeSnapshot(element('a', 'main', [element('c', 'div'), element('d', 'div'), element('b', 'div')]));

    const mutations = diffHostTreeSnapshots(previous, next);
    const tree = makeTree(previous);

    applyMutations(tree, mutations);

    expect(createHostTreeSnapshot(tree)).toEqual(next);
    expect(mutations).toContainEqual({
      type: 'move',
      nodeId: 'b',
      parentId: 'a',
      beforeNodeId: null,
    });
  });

  it('rejects a node identifier reused for a different host node type', () => {
    const previous = makeSnapshot(text('a', 'Hello'));
    const next = makeSnapshot(element('a', 'div'));

    expect(() => diffHostTreeSnapshots(previous, next)).toThrow(HostTreeDiffError);
  });

  it('rejects a node identifier reused for a different element tag', () => {
    const previous = makeSnapshot(element('a', 'div'));
    const next = makeSnapshot(element('a', 'span'));

    expect(() => diffHostTreeSnapshots(previous, next)).toThrow(HostTreeDiffError);
  });

  it('rejects duplicate node identifiers in a snapshot', () => {
    const snapshot = makeSnapshot(element('a', 'div', [element('b', 'span'), element('b', 'strong')]));

    expect(() => diffHostTreeSnapshots(makeSnapshot(), snapshot)).toThrow(HostTreeDiffError);
  });
  it('updates granted server method names without serializing implementations', () => {
    const previous: HostTreeSnapshot = {
      root: [
        {
          id: 'client-1',
          type: 'client-component',
          componentId: 'rlv-client:Composer.tsx#default',
          props: {},
          serverMethods: ['submit'],
          children: [],
        },
      ],
    };
    const next: HostTreeSnapshot = {
      root: [
        {
          id: 'client-1',
          type: 'client-component',
          componentId: 'rlv-client:Composer.tsx#default',
          props: {},
          serverMethods: [],
          children: [],
        },
      ],
    };

    expect(diffHostTreeSnapshots(previous, next)).toEqual([
      {
        type: 'update',
        nodeId: 'client-1',
        set: {},
        remove: [],
        serverMethods: [],
      },
    ]);
  });

});