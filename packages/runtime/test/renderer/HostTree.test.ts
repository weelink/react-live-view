import { describe, expect, it } from 'vitest';

import { type HostSubtree, makeHostNodeId } from '../../src/renderer/HostNode.js';
import {
  getNode,
  getParent,
  getRootChildren,
  insert,
  makeHostTree,
  move,
  remove,
  updateEvents,
  updateProps,
  updateText,
} from '../../src/renderer/HostTree.js';

const makeText = (text: string): HostSubtree => ({
  id: makeHostNodeId(),
  kind: 'text',
  text,
});

const makeElement = (children: readonly HostSubtree[] = []): HostSubtree => ({
  id: makeHostNodeId(),
  kind: 'element',
  tagName: 'div',
  props: {},
  events: {},
  children,
});

const getTag = (operation: () => void): string | undefined => {
  try {
    operation();
  } catch (error) {
    return (error as { _tag?: string })._tag;
  }

  return undefined;
};

describe('HostTree', () => {
  it('starts empty', () => {
    const tree = makeHostTree();

    expect(getRootChildren(tree)).toEqual([]);
  });

  it('creates independent tree instances', () => {
    const first = makeHostTree();
    const second = makeHostTree();
    const node = makeElement();

    insert(first, null, node);

    expect(getRootChildren(first)).toEqual([node.id]);
    expect(getRootChildren(second)).toEqual([]);
  });

  describe('insert', () => {
    it('inserts a subtree at the root', () => {
      const tree = makeHostTree();
      const child = makeText('hello');
      const parent = makeElement([child]);

      insert(tree, null, parent);

      expect(getRootChildren(tree)).toEqual([parent.id]);
      expect(getNode(tree, parent.id)).toMatchObject({
        id: parent.id,
        kind: 'element',
        children: [child.id],
      });
      expect(getNode(tree, child.id)).toMatchObject({
        id: child.id,
        kind: 'text',
        text: 'hello',
      });
      expect(getParent(tree, parent.id)).toBeNull();
      expect(getParent(tree, child.id)).toBe(parent.id);
    });

    it('inserts a subtree before an existing child', () => {
      const tree = makeHostTree();
      const first = makeElement();
      const second = makeElement();
      const inserted = makeElement();

      insert(tree, null, first);
      insert(tree, null, second);
      insert(tree, null, inserted, second.id);

      expect(getRootChildren(tree)).toEqual([first.id, inserted.id, second.id]);
    });

    it('inserts a subtree under an element', () => {
      const tree = makeHostTree();
      const parent = makeElement();
      const child = makeElement();

      insert(tree, null, parent);
      insert(tree, parent.id, child);

      expect(getNode(tree, parent.id)).toMatchObject({
        kind: 'element',
        children: [child.id],
      });
      expect(getParent(tree, child.id)).toBe(parent.id);
    });

    it('rejects duplicate identifiers within a subtree', () => {
      const tree = makeHostTree();
      const id = makeHostNodeId();

      const subtree: HostSubtree = {
        id,
        kind: 'element',
        tagName: 'div',
        props: {},
        events: {},
        children: [
          {
            id,
            kind: 'text',
            text: 'duplicate',
          },
        ],
      };

      expect(getTag(() => insert(tree, null, subtree))).toBe('HostNodeAlreadyExists');
      expect(getRootChildren(tree)).toEqual([]);
      expect(getNode(tree, id)).toBeUndefined();
    });

    it('rejects identifiers that already exist in the tree', () => {
      const tree = makeHostTree();
      const node = makeElement();

      insert(tree, null, node);

      expect(getTag(() => insert(tree, null, node))).toBe('HostNodeAlreadyExists');
      expect(getRootChildren(tree)).toEqual([node.id]);
    });

    it('rejects insertion under a text node', () => {
      const tree = makeHostTree();
      const text = makeText('hello');

      insert(tree, null, text);

      expect(getTag(() => insert(tree, text.id, makeElement()))).toBe('InvalidHostParent');
    });

    it('rejects an invalid insertion position without changing the tree', () => {
      const tree = makeHostTree();
      const parent = makeElement();
      const unrelated = makeElement();
      const inserted = makeElement();

      insert(tree, null, parent);
      insert(tree, null, unrelated);

      expect(getTag(() => insert(tree, parent.id, inserted, unrelated.id))).toBe('InvalidHostPosition');

      expect(getRootChildren(tree)).toEqual([parent.id, unrelated.id]);
      expect(getNode(tree, inserted.id)).toBeUndefined();
    });
  });

  describe('move', () => {
    it('moves a node between parents without changing its identity', () => {
      const tree = makeHostTree();
      const firstParent = makeElement();
      const secondParent = makeElement();
      const child = makeElement();

      insert(tree, null, firstParent);
      insert(tree, null, secondParent);
      insert(tree, firstParent.id, child);

      move(tree, secondParent.id, child.id);

      expect(getNode(tree, child.id)).toBeDefined();
      expect(getParent(tree, child.id)).toBe(secondParent.id);
      expect(getNode(tree, firstParent.id)).toMatchObject({
        children: [],
      });
      expect(getNode(tree, secondParent.id)).toMatchObject({
        children: [child.id],
      });
    });

    it('reorders siblings', () => {
      const tree = makeHostTree();
      const first = makeElement();
      const second = makeElement();
      const third = makeElement();

      insert(tree, null, first);
      insert(tree, null, second);
      insert(tree, null, third);

      move(tree, null, third.id, first.id);

      expect(getRootChildren(tree)).toEqual([third.id, first.id, second.id]);
    });

    it('moves a node to the end of its parent', () => {
      const tree = makeHostTree();
      const first = makeElement();
      const second = makeElement();
      const third = makeElement();

      insert(tree, null, first);
      insert(tree, null, second);
      insert(tree, null, third);

      move(tree, null, first.id);

      expect(getRootChildren(tree)).toEqual([second.id, third.id, first.id]);
    });

    it('treats moving a node before itself as a no-op', () => {
      const tree = makeHostTree();
      const first = makeElement();
      const second = makeElement();

      insert(tree, null, first);
      insert(tree, null, second);

      move(tree, null, first.id, first.id);

      expect(getRootChildren(tree)).toEqual([first.id, second.id]);
    });

    it('rejects moving a node into its own subtree', () => {
      const tree = makeHostTree();
      const child = makeElement();
      const parent = makeElement([child]);

      insert(tree, null, parent);

      expect(getTag(() => move(tree, child.id, parent.id))).toBe('HostTreeCycle');

      expect(getRootChildren(tree)).toEqual([parent.id]);
      expect(getParent(tree, child.id)).toBe(parent.id);
    });

    it('rejects moving an unknown node without changing the tree', () => {
      const tree = makeHostTree();
      const parent = makeElement();

      insert(tree, null, parent);

      expect(getTag(() => move(tree, null, makeHostNodeId()))).toBe('HostNodeNotFound');
      expect(getRootChildren(tree)).toEqual([parent.id]);
    });
  });

  describe('remove', () => {
    it('removes a node and its complete subtree', () => {
      const tree = makeHostTree();
      const grandchild = makeText('hello');
      const child = makeElement([grandchild]);
      const parent = makeElement([child]);

      insert(tree, null, parent);
      remove(tree, child.id);

      expect(getNode(tree, child.id)).toBeUndefined();
      expect(getNode(tree, grandchild.id)).toBeUndefined();
      expect(getParent(tree, child.id)).toBeUndefined();
      expect(getParent(tree, grandchild.id)).toBeUndefined();
      expect(getNode(tree, parent.id)).toMatchObject({
        children: [],
      });
    });

    it('removes a root node', () => {
      const tree = makeHostTree();
      const node = makeElement();

      insert(tree, null, node);
      remove(tree, node.id);

      expect(getRootChildren(tree)).toEqual([]);
      expect(getNode(tree, node.id)).toBeUndefined();
    });

    it('rejects removing an unknown node', () => {
      const tree = makeHostTree();

      expect(getTag(() => remove(tree, makeHostNodeId()))).toBe('HostNodeNotFound');
    });
  });

  describe('updates', () => {
    it('replaces element props', () => {
      const tree = makeHostTree();
      const node = makeElement();

      insert(tree, null, node);
      updateProps(tree, node.id, { title: 'updated' });

      expect(getNode(tree, node.id)).toMatchObject({
        kind: 'element',
        props: { title: 'updated' },
      });
    });

    it('replaces element events', () => {
      const tree = makeHostTree();
      const node = makeElement();
      const handler = () => {};

      insert(tree, null, node);
      updateEvents(tree, node.id, { click: handler });

      expect(getNode(tree, node.id)).toMatchObject({
        kind: 'element',
        events: { click: handler },
      });
    });

    it('replaces text content', () => {
      const tree = makeHostTree();
      const node = makeText('before');

      insert(tree, null, node);
      updateText(tree, node.id, 'after');

      expect(getNode(tree, node.id)).toMatchObject({
        kind: 'text',
        text: 'after',
      });
    });

    it('rejects element updates on text nodes', () => {
      const tree = makeHostTree();
      const node = makeText('hello');

      insert(tree, null, node);

      expect(getTag(() => updateProps(tree, node.id, {}))).toBe('InvalidHostNode');
      expect(getTag(() => updateEvents(tree, node.id, {}))).toBe('InvalidHostNode');
    });

    it('rejects text updates on element nodes', () => {
      const tree = makeHostTree();
      const node = makeElement();

      insert(tree, null, node);

      expect(getTag(() => updateText(tree, node.id, 'hello'))).toBe('InvalidHostNode');
    });
  });

  describe('read access', () => {
    it('returns immutable node data', () => {
      const tree = makeHostTree();
      const node = makeElement([makeText('hello')]);

      insert(tree, null, node);

      const storedNode = getNode(tree, node.id);

      expect(Object.isFrozen(storedNode)).toBe(true);

      if (storedNode?.kind === 'element') {
        expect(Object.isFrozen(storedNode.children)).toBe(true);
        expect(Object.isFrozen(storedNode.props)).toBe(true);
        expect(Object.isFrozen(storedNode.events)).toBe(true);
      }
    });

    it('returns a copy of root children', () => {
      const tree = makeHostTree();
      const node = makeElement();

      insert(tree, null, node);

      const children = getRootChildren(tree);

      expect(Object.isFrozen(children)).toBe(true);
      expect(children).toEqual([node.id]);
    });
  });
});
