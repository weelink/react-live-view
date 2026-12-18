import type { HostNodeSnapshot, HostTreeSnapshot, SerializableValue } from '../protocol/HostTreeSchema.js';
import type { HostTreeMutation } from '../protocol/MessageSchema.js';

const ROOT_PARENT_ID = 'root';

type ParentId = string | null;

interface SnapshotIndex {
  readonly nodes: Map<string, HostNodeSnapshot>;
  readonly parents: Map<string, ParentId>;
  readonly children: Map<ParentId, string[]>;
}

interface WorkingTree {
  readonly nodes: Map<string, HostNodeSnapshot>;
  readonly parents: Map<string, ParentId>;
  readonly children: Map<ParentId, string[]>;
}

/**
 * Error raised when two Host Tree snapshots cannot be reconciled.
 */
export class HostTreeDiffError extends Error {
  /**
   * Creates a Host Tree diff error.
   *
   * @param message Description of the invalid snapshot transition.
   */
  constructor(message: string) {
    super(message);
    this.name = 'HostTreeDiffError';
  }
}

/**
 * Creates protocol mutations that transform one Host Tree snapshot into another.
 *
 * Existing node identifiers are preserved when nodes move between parents.
 * New element nodes are inserted without children; their descendants are
 * inserted separately. Removed subtrees are removed only after surviving
 * descendants have been detached from them.
 *
 * @param previous The previously committed Host Tree snapshot.
 * @param next The new Host Tree snapshot.
 * @returns An ordered, immutable list of mutations.
 * @throws HostTreeDiffError If the snapshots contain incompatible node identities.
 */
export const diffHostTreeSnapshots = (
  previous: HostTreeSnapshot,
  next: HostTreeSnapshot
): readonly HostTreeMutation[] => {
  const previousIndex = indexSnapshot(previous);
  const nextIndex = indexSnapshot(next);
  const working = cloneIndex(previousIndex);
  const mutations: HostTreeMutation[] = [];

  assertCompatibleNodeIdentities(previousIndex, nextIndex);

  // Detach surviving nodes whose parent changes before removing old subtrees.
  const reparented = [...nextIndex.nodes.keys()]
    .filter((nodeId) => {
      if (!previousIndex.nodes.has(nodeId)) {
        return false;
      }

      return previousIndex.parents.get(nodeId) !== nextIndex.parents.get(nodeId);
    })
    .sort((left, right) => depth(previousIndex, right) - depth(previousIndex, left));

  for (const nodeId of reparented) {
    const currentParent = working.parents.get(nodeId);

    if (currentParent !== null && currentParent !== undefined) {
      appendMove(working, mutations, nodeId, null, null);
    }
  }

  // Remove deleted subtrees after surviving descendants have been detached.
  for (const nodeId of [...working.children.get(null)!]) {
    removeDeletedSubtrees(nodeId, working, nextIndex, mutations);
  }

  // Insert new nodes and attach reparented nodes in target-tree preorder.
  attachTargetTree(next.root, null, working, nextIndex, mutations);

  // Reconcile sibling order after all parent relationships are correct.
  reconcileOrder(null, nextIndex, working, mutations);

  for (const node of next.root) {
    reconcileDescendantOrder(node, nextIndex, working, mutations);
  }

  // Emit property, event-binding, and text updates.
  appendNodeUpdates(previousIndex, nextIndex, mutations);

  return Object.freeze(mutations.map((mutation) => Object.freeze(mutation)));
};

const indexSnapshot = (snapshot: HostTreeSnapshot): SnapshotIndex => {
  const nodes = new Map<string, HostNodeSnapshot>();
  const parents = new Map<string, ParentId>();
  const children = new Map<ParentId, string[]>();

  const visit = (node: HostNodeSnapshot, parentId: ParentId): void => {
    if (node.id === ROOT_PARENT_ID) {
      throw new HostTreeDiffError(`Node identifier "${ROOT_PARENT_ID}" is reserved for the Host Tree root.`);
    }

    if (nodes.has(node.id)) {
      throw new HostTreeDiffError(`Duplicate Host Tree node identifier "${node.id}".`);
    }

    nodes.set(node.id, node);
    parents.set(node.id, parentId);

    if (node.type !== 'text') {
      const childIds = node.children.map((child) => child.id);
      children.set(node.id, childIds);

      for (const child of node.children) {
        visit(child, node.id);
      }
    }
  };

  children.set(
    null,
    snapshot.root.map((node) => node.id)
  );

  for (const node of snapshot.root) {
    visit(node, null);
  }

  return { nodes, parents, children };
};

const cloneIndex = (index: SnapshotIndex): WorkingTree => ({
  nodes: new Map(index.nodes),
  parents: new Map(index.parents),
  children: new Map([...index.children.entries()].map(([parentId, childIds]) => [parentId, [...childIds]])),
});

const assertCompatibleNodeIdentities = (previous: SnapshotIndex, next: SnapshotIndex): void => {
  for (const [nodeId, previousNode] of previous.nodes) {
    const nextNode = next.nodes.get(nodeId);

    if (nextNode === undefined) {
      continue;
    }

    if (previousNode.type !== nextNode.type) {
      throw new HostTreeDiffError(`Node "${nodeId}" changed from "${previousNode.type}" to "${nextNode.type}".`);
    }

    if (previousNode.type === 'element' && nextNode.type === 'element' && previousNode.tagName !== nextNode.tagName) {
      throw new HostTreeDiffError(
        `Element node "${nodeId}" changed tag name from "${previousNode.tagName}" to "${nextNode.tagName}".`
      );
    }
  }
};

const depth = (index: SnapshotIndex, nodeId: string): number => {
  let result = 0;
  let parentId = index.parents.get(nodeId);

  while (parentId !== null && parentId !== undefined) {
    result += 1;
    parentId = index.parents.get(parentId);
  }

  return result;
};

const getChildren = (tree: WorkingTree, parentId: ParentId): string[] => {
  const children = tree.children.get(parentId);

  if (children === undefined) {
    throw new HostTreeDiffError(`Target parent "${String(parentId)}" does not exist or cannot contain children.`);
  }

  return children;
};

const appendMove = (
  tree: WorkingTree,
  mutations: HostTreeMutation[],
  nodeId: string,
  parentId: ParentId,
  beforeNodeId: string | null
): void => {
  const sourceParentId = tree.parents.get(nodeId);

  if (sourceParentId === undefined) {
    throw new HostTreeDiffError(`Cannot move missing node "${nodeId}".`);
  }

  const sourceChildren = getChildren(tree, sourceParentId);
  const sourceIndex = sourceChildren.indexOf(nodeId);

  if (sourceIndex === -1) {
    throw new HostTreeDiffError(`Node "${nodeId}" is missing from its recorded parent.`);
  }

  const targetChildren = getChildren(tree, parentId);

  if (beforeNodeId !== null && !targetChildren.includes(beforeNodeId)) {
    throw new HostTreeDiffError(`Position node "${beforeNodeId}" is not a child of the target parent.`);
  }

  sourceChildren.splice(sourceIndex, 1);

  const insertionIndex = beforeNodeId === null ? targetChildren.length : targetChildren.indexOf(beforeNodeId);
  targetChildren.splice(insertionIndex, 0, nodeId);
  tree.parents.set(nodeId, parentId);

  mutations.push({
    type: 'move',
    nodeId,
    parentId: parentId ?? ROOT_PARENT_ID,
    beforeNodeId,
  });
};

const removeDeletedSubtrees = (
  nodeId: string,
  working: WorkingTree,
  next: SnapshotIndex,
  mutations: HostTreeMutation[]
): void => {
  if (next.nodes.has(nodeId)) {
    const node = working.nodes.get(nodeId);

    if (node !== undefined && node.type !== 'text') {
      for (const childId of [...getChildren(working, nodeId)]) {
        removeDeletedSubtrees(childId, working, next, mutations);
      }
    }

    return;
  }

  const parentId = working.parents.get(nodeId);

  if (parentId === undefined) {
    throw new HostTreeDiffError(`Cannot remove missing node "${nodeId}".`);
  }

  const siblings = getChildren(working, parentId);
  const index = siblings.indexOf(nodeId);

  if (index === -1) {
    throw new HostTreeDiffError(`Node "${nodeId}" is missing from its recorded parent.`);
  }

  siblings.splice(index, 1);
  deleteWorkingSubtree(nodeId, working);

  mutations.push({
    type: 'remove',
    nodeId,
  });
};

const deleteWorkingSubtree = (nodeId: string, working: WorkingTree): void => {
  const node = working.nodes.get(nodeId);

  if (node !== undefined && node.type !== 'text') {
    for (const childId of [...getChildren(working, nodeId)]) {
      deleteWorkingSubtree(childId, working);
    }
  }

  working.nodes.delete(nodeId);
  working.parents.delete(nodeId);
  working.children.delete(nodeId);
};

const attachTargetTree = (
  nodes: readonly HostNodeSnapshot[],
  parentId: ParentId,
  working: WorkingTree,
  next: SnapshotIndex,
  mutations: HostTreeMutation[]
): void => {
  for (const node of nodes) {
    const existing = working.nodes.get(node.id);

    if (existing === undefined) {
      const shallowNode = shallowSnapshot(node);
      const targetChildren = getChildren(working, parentId);

      targetChildren.push(node.id);
      working.nodes.set(node.id, shallowNode);
      working.parents.set(node.id, parentId);

      if (node.type !== 'text') {
        working.children.set(node.id, []);
      }

      mutations.push({
        type: 'insert',
        parentId: parentId ?? ROOT_PARENT_ID,
        beforeNodeId: null,
        node: shallowNode,
      });
    } else if (working.parents.get(node.id) !== parentId) {
      appendMove(working, mutations, node.id, parentId, null);
    }

    if (node.type !== 'text') {
      attachTargetTree(node.children, node.id, working, next, mutations);
    }
  }
};

const shallowSnapshot = (node: HostNodeSnapshot): HostNodeSnapshot => {
  if (node.type === 'text') {
    return node;
  }

  if (node.type === 'client-component') {
    return {
      ...node,
      children: [],
    };
  }

  return {
    id: node.id,
    type: 'element',
    tagName: node.tagName,
    props: node.props,
    events: node.events,
    children: [],
  };
};

const reconcileOrder = (
  parentId: ParentId,
  next: SnapshotIndex,
  working: WorkingTree,
  mutations: HostTreeMutation[]
): void => {
  const desiredChildren = next.children.get(parentId) ?? [];

  for (let index = desiredChildren.length - 1; index >= 0; index -= 1) {
    const nodeId = desiredChildren[index];

    if (nodeId === undefined) {
      continue;
    }

    const beforeNodeId = desiredChildren[index + 1] ?? null;
    const currentChildren = getChildren(working, parentId);
    const currentIndex = currentChildren.indexOf(nodeId);

    if (currentIndex === -1) {
      throw new HostTreeDiffError(`Target node "${nodeId}" is not attached to its expected parent.`);
    }

    const alreadyInPosition =
      beforeNodeId === null
        ? currentIndex === currentChildren.length - 1
        : currentChildren[currentIndex + 1] === beforeNodeId;

    if (!alreadyInPosition) {
      appendMove(working, mutations, nodeId, parentId, beforeNodeId);
    }
  }
};

const reconcileDescendantOrder = (
  node: HostNodeSnapshot,
  next: SnapshotIndex,
  working: WorkingTree,
  mutations: HostTreeMutation[]
): void => {
  if (node.type === 'text') {
    return;
  }

  reconcileOrder(node.id, next, working, mutations);

  for (const child of node.children) {
    reconcileDescendantOrder(child, next, working, mutations);
  }
};

const appendNodeUpdates = (previous: SnapshotIndex, next: SnapshotIndex, mutations: HostTreeMutation[]): void => {
  for (const [nodeId, nextNode] of next.nodes) {
    const previousNode = previous.nodes.get(nodeId);

    if (previousNode === undefined) {
      continue;
    }

    if (nextNode.type === 'text' && previousNode.type === 'text') {
      if (nextNode.value !== previousNode.value) {
        mutations.push({
          type: 'update-text',
          nodeId,
          value: nextNode.value,
        });
      }

      continue;
    }

    if (
      (nextNode.type !== 'element' && nextNode.type !== 'client-component') ||
      (previousNode.type !== 'element' && previousNode.type !== 'client-component')
    ) {
      continue;
    }

    const set: Record<string, SerializableValue> = {};
    const remove: string[] = [];

    if (nextNode.type === 'client-component' && previousNode.type === 'client-component') {
      if (nextNode.componentId !== previousNode.componentId) {
        set.componentId = nextNode.componentId;
      }
    }

    for (const [key, value] of Object.entries(nextNode.props)) {
      if (!Object.hasOwn(previousNode.props, key) || !deepEqual(previousNode.props[key], value)) {
        set[key] = value;
      }
    }

    for (const key of Object.keys(previousNode.props)) {
      if (!Object.hasOwn(nextNode.props, key)) {
        remove.push(key);
      }
    }

    const eventsChanged =
      nextNode.type === 'element' &&
      previousNode.type === 'element' &&
      !deepEqual(previousNode.events, nextNode.events);
    const nextServerMethods =
      nextNode.type === 'client-component' ? [...(nextNode.serverMethods ?? [])] : undefined;
    const previousServerMethods =
      previousNode.type === 'client-component' ? [...(previousNode.serverMethods ?? [])] : undefined;
    const serverMethodsChanged =
      nextServerMethods !== undefined &&
      previousServerMethods !== undefined &&
      !deepEqual(previousServerMethods, nextServerMethods);

    if (Object.keys(set).length > 0 || remove.length > 0 || eventsChanged || serverMethodsChanged) {
      mutations.push({
        type: 'update',
        nodeId,
        set,
        remove,
        ...(eventsChanged && nextNode.type === 'element' ? { events: nextNode.events } : {}),
        ...(serverMethodsChanged && nextServerMethods !== undefined ? { serverMethods: nextServerMethods } : {}),
      });
    }
  }
};

const deepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((value, index) => deepEqual(value, right[index]));
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();

  if (!deepEqual(leftKeys, rightKeys)) {
    return false;
  }

  return leftKeys.every((key) => deepEqual(leftRecord[key], rightRecord[key]));
};
