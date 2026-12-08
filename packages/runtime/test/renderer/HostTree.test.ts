import { describe, expect, it } from 'vitest';

import { makeHostNodeId } from '../../src/renderer/HostNode.js';
import { makeHostTree } from '../../src/renderer/HostTree.js';

describe('HostTree', () => {
  it('starts with an empty root and no nodes', () => {
    const tree = makeHostTree();

    expect(tree.nodes.size).toBe(0);
    expect(tree.rootChildren).toEqual([]);
    expect(tree.parents.size).toBe(0);
  });

  it('creates independent tree instances', () => {
    const first = makeHostTree();
    const second = makeHostTree();

    expect(first.nodes).not.toBe(second.nodes);
    expect(first.rootChildren).not.toBe(second.rootChildren);
    expect(first.parents).not.toBe(second.parents);
  });

  it('creates unique host node identifiers', () => {
    const first = makeHostNodeId();
    const second = makeHostNodeId();

    expect(first).not.toBe(second);
  });
});
