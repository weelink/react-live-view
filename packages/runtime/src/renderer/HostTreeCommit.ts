import type { HostChildInstance, HostContainer } from './HostInstance.js';
import type { HostNodeId, HostParentId, HostSubtree } from './HostNode.js';
import {
  getNode,
  getParent,
  getRootChildren,
  insert,
  move,
  remove,
  updateEvents,
  updateProps,
  updateServerMethods,
  updateText,
} from './HostTree.js';

/**
 * Synchronizes a committed Host Tree with the current React host instances.
 *
 * This function is called once after React has completed a commit. It keeps
 * existing node identities stable, moves existing nodes where necessary,
 * and removes obsolete subtrees after desired nodes have been placed.
 *
 * @param container The root container whose Host Tree should be synchronized.
 */
export const commitHostTree = (container: HostContainer): void => {
  const tree = container.tree;
  const previousNodeIds = collectCommittedNodeIds(container);
  const desiredNodeIds = new Set<HostNodeId>();

  synchronizeChildren(tree, null, container.children, desiredNodeIds);

  for (const nodeId of previousNodeIds) {
    if (desiredNodeIds.has(nodeId)) {
      continue;
    }

    const parentId = getParent(tree, nodeId);

    if (parentId === undefined) {
      continue;
    }

    if (parentId === null || desiredNodeIds.has(parentId)) {
      remove(tree, nodeId);
    }
  }
};

/**
 * Collects all node identifiers currently stored in the committed Host Tree.
 *
 * @param container The root container.
 * @returns The identifiers present before synchronization begins.
 */
const collectCommittedNodeIds = (container: HostContainer): HostNodeId[] => {
  const result: HostNodeId[] = [];

  const visit = (nodeId: HostNodeId): void => {
    const node = getNode(container.tree, nodeId);

    if (node === undefined) {
      return;
    }

    result.push(nodeId);

    if (node.kind === 'element') {
      for (const childId of node.children) {
        visit(childId);
      }
    }
  };

  for (const rootChildId of getRootChildren(container.tree)) {
    visit(rootChildId);
  }

  return result;
};

/**
 * Synchronizes a list of desired children under a Host Tree parent.
 *
 * Children are processed from right to left so the next sibling is already
 * positioned when a node is inserted or moved.
 *
 * @param tree The committed Host Tree.
 * @param parentId The desired parent identifier, or null for the root.
 * @param children The desired React host children.
 * @param desiredNodeIds The set of nodes present in the desired tree.
 */
const synchronizeChildren = (
  tree: HostContainer['tree'],
  parentId: HostParentId,
  children: readonly HostChildInstance[],
  desiredNodeIds: Set<HostNodeId>
): void => {
  let before: HostNodeId | undefined;

  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index];

    if (child === undefined) {
      continue;
    }

    desiredNodeIds.add(child.id);
    ensureNodePosition(tree, parentId, child, before);
    synchronizeNodeData(tree, child);

    if (child.kind === 'element') {
      synchronizeChildren(tree, child.id, child.children, desiredNodeIds);
    }

    before = child.id;
  }
};

/**
 * Ensures that a host instance exists under its desired parent and position.
 *
 * @param tree The committed Host Tree.
 * @param parentId The desired parent.
 * @param child The desired child instance.
 * @param before The desired next sibling, if any.
 */
const ensureNodePosition = (
  tree: HostContainer['tree'],
  parentId: HostParentId,
  child: HostChildInstance,
  before: HostNodeId | undefined
): void => {
  const existing = getNode(tree, child.id);

  if (existing === undefined) {
    insert(tree, parentId, toShallowSubtree(child), before);
    return;
  }

  const currentParent = getParent(tree, child.id);

  if (currentParent === undefined) {
    throw new Error(`Host node "${child.id}" exists without a parent.`);
  }

  const currentSiblings = getSiblingIds(tree, currentParent);
  const currentIndex = currentSiblings.indexOf(child.id);
  const currentNextSibling = currentIndex === -1 ? undefined : currentSiblings[currentIndex + 1];

  if (currentParent !== parentId || currentNextSibling !== before) {
    move(tree, parentId, child.id, before);
  }
};

/**
 * Returns the direct child identifiers of a Host Tree parent.
 *
 * @param tree The committed Host Tree.
 * @param parentId The parent identifier, or null for the root.
 * @returns The ordered child identifiers.
 */
const getSiblingIds = (tree: HostContainer['tree'], parentId: HostParentId): readonly HostNodeId[] => {
  if (parentId === null) {
    return getRootChildren(tree);
  }

  const parent = getNode(tree, parentId);

  if (parent === undefined || parent.kind !== 'element') {
    throw new Error(`Host parent "${parentId}" does not exist or cannot contain children.`);
  }

  return parent.children;
};

/**
 * Creates a shallow subtree description for a new Host Tree node.
 *
 * Children are inserted separately so existing descendants can be moved
 * into a newly created parent without creating duplicate node identifiers.
 *
 * @param instance The host instance to describe.
 * @returns A subtree description without descendants.
 */
const toShallowSubtree = (instance: HostChildInstance): HostSubtree => {
  if (instance.kind === 'text') {
    return {
      id: instance.id,
      kind: 'text',
      text: instance.text,
    };
  }

  return {
    id: instance.id,
    kind: 'element',
    tagName: instance.tagName,
    props: instance.props,
    events: instance.events,
    serverMethods: instance.serverMethods,
    children: [],
  };
};

/**
 * Synchronizes the data stored on an existing Host Tree node.
 *
 * @param tree The committed Host Tree.
 * @param instance The desired host instance.
 */
const synchronizeNodeData = (tree: HostContainer['tree'], instance: HostChildInstance): void => {
  const current = getNode(tree, instance.id);

  if (current === undefined) {
    throw new Error(`Host node "${instance.id}" disappeared during commit.`);
  }

  if (instance.kind === 'text') {
    if (current.kind !== 'text') {
      throw new Error(`Host node "${instance.id}" changed kind.`);
    }

    if (current.text !== instance.text) {
      updateText(tree, instance.id, instance.text);
    }

    return;
  }

  if (current.kind !== 'element') {
    throw new Error(`Host node "${instance.id}" changed kind.`);
  }

  if (current.tagName !== instance.tagName) {
    throw new Error(`Host node "${instance.id}" changed tag name.`);
  }

  if (!shallowEqual(current.props, instance.props)) {
    updateProps(tree, instance.id, instance.props);
  }

  if (!shallowEqual(current.events, instance.events)) {
    updateEvents(tree, instance.id, instance.events);
  }

  if (!shallowEqual(current.serverMethods ?? {}, instance.serverMethods)) {
    updateServerMethods(tree, instance.id, instance.serverMethods);
  }
};

/**
 * Compares two shallow records by key and value identity.
 *
 * @param left The first record.
 * @param right The second record.
 * @returns Whether both records contain the same key-value pairs.
 */
const shallowEqual = (left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>): boolean => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !Object.is(left[key], right[key])) {
      return false;
    }
  }

  return true;
};
