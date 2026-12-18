import type {
  HostEvents,
  HostNode,
  HostNodeId,
  HostParentId,
  HostProps,
  HostServerMethods,
  HostSubtree,
} from './HostNode.js';

/**
 * Error tags produced by Host Tree operations.
 */
export type HostTreeErrorTag =
  | 'HostNodeNotFound'
  | 'HostNodeAlreadyExists'
  | 'HostNodeAlreadyParented'
  | 'InvalidHostParent'
  | 'InvalidHostPosition'
  | 'HostTreeCycle'
  | 'InvalidHostNode';

/**
 * An error raised when a Host Tree operation violates a tree invariant.
 */
export interface HostTreeError extends Error {
  readonly _tag: HostTreeErrorTag;
}

/**
 * Opaque mutable representation of a committed host tree.
 *
 * Its internal collections are private to this module. Consumers must
 * use the query and mutation functions to access or modify the tree.
 *
 * @internal
 */
export interface HostTree {
  readonly [HostTreeBrand]: true;
}

declare const HostTreeBrand: unique symbol;

interface HostTreeState {
  readonly nodes: Map<HostNodeId, HostNode>;
  readonly rootChildren: HostNodeId[];
  readonly parents: Map<HostNodeId, HostParentId>;
}

const states = new WeakMap<HostTree, HostTreeState>();

const makeError = (tag: HostTreeErrorTag, message: string): HostTreeError => {
  const error = new Error(message) as HostTreeError;
  Object.defineProperty(error, '_tag', { value: tag });
  return error;
};

const getState = (tree: HostTree): HostTreeState => {
  const state = states.get(tree);

  if (state === undefined) {
    throw makeError('InvalidHostNode', 'The Host Tree is not valid.');
  }

  return state;
};

const freezeProps = (props: HostProps): HostProps => Object.freeze({ ...props });

const freezeEvents = (events: HostEvents): HostEvents => Object.freeze({ ...events });

const freezeServerMethods = (methods: HostServerMethods): HostServerMethods =>
  Object.freeze(Object.assign(Object.create(null), methods));

const freezeNode = <T extends HostNode>(node: T): T => Object.freeze(node);

const getChildren = (state: HostTreeState, parentId: HostParentId): readonly HostNodeId[] => {
  if (parentId === null) {
    return state.rootChildren;
  }

  const parent = state.nodes.get(parentId);

  if (parent === undefined) {
    throw makeError('HostNodeNotFound', `Host parent "${parentId}" does not exist.`);
  }

  if (parent.kind !== 'element') {
    throw makeError('InvalidHostParent', `Host node "${parentId}" is not an element and cannot contain children.`);
  }

  return parent.children;
};

const replaceChildren = (state: HostTreeState, parentId: HostParentId, children: readonly HostNodeId[]): void => {
  if (parentId === null) {
    state.rootChildren.splice(0, state.rootChildren.length, ...children);
    return;
  }

  const parent = state.nodes.get(parentId);

  if (parent === undefined || parent.kind !== 'element') {
    throw makeError('InvalidHostParent', `Host parent "${parentId}" cannot contain children.`);
  }

  state.nodes.set(
    parentId,
    freezeNode({
      ...parent,
      children: Object.freeze([...children]),
    })
  );
};

/**
 * Creates an empty Host Tree.
 *
 * @internal
 */
export const makeHostTree = (): HostTree => {
  const tree = Object.freeze({}) as HostTree;

  states.set(tree, {
    nodes: new Map(),
    rootChildren: [],
    parents: new Map(),
  });

  return tree;
};

/**
 * Returns a node by its identifier.
 *
 * The returned node and its directly stored collections are immutable.
 *
 * @param tree The Host Tree to query.
 * @param nodeId The identifier of the node.
 * @returns The node, or `undefined` if it does not exist.
 */
export const getNode = (tree: HostTree, nodeId: HostNodeId): HostNode | undefined => getState(tree).nodes.get(nodeId);

/**
 * Returns the parent of a node.
 *
 * A `null` result means the node is attached directly to the root.
 * An `undefined` result means the node does not exist.
 *
 * @param tree The Host Tree to query.
 * @param nodeId The identifier of the node.
 * @returns The parent identifier, `null`, or `undefined`.
 */
export const getParent = (tree: HostTree, nodeId: HostNodeId): HostParentId | undefined =>
  getState(tree).parents.get(nodeId);

/**
 * Returns the ordered children attached directly to the root.
 *
 * The returned array is a frozen copy.
 *
 * @param tree The Host Tree to query.
 * @returns The root's child identifiers.
 */
export const getRootChildren = (tree: HostTree): readonly HostNodeId[] =>
  Object.freeze([...getState(tree).rootChildren]);

/**
 * Inserts a new subtree into the Host Tree.
 *
 * Every node in the supplied subtree must have an identifier that is not
 * already present in the tree. The subtree is validated completely before
 * any changes are made.
 *
 * @param tree The Host Tree to modify.
 * @param parentId The target parent, or `null` for the root.
 * @param subtree The new subtree to insert.
 * @param before Optional existing direct child before which to insert.
 */
export const insert = (tree: HostTree, parentId: HostParentId, subtree: HostSubtree, before?: HostNodeId): void => {
  const state = getState(tree);
  const targetChildren = getChildren(state, parentId);

  if (before !== undefined && !targetChildren.includes(before)) {
    throw makeError('InvalidHostPosition', `Position node "${before}" is not a child of the target parent.`);
  }

  const ids = new Set<HostNodeId>();
  const objects = new Set<object>();
  const nodes: HostNode[] = [];
  const parents: Array<readonly [HostNodeId, HostParentId]> = [];

  const visit = (current: HostSubtree, currentParent: HostParentId): void => {
    if (typeof current !== 'object' || current === null) {
      throw makeError('InvalidHostNode', 'A subtree contains an invalid node.');
    }

    if (objects.has(current)) {
      throw makeError('InvalidHostNode', 'A subtree contains a cyclic reference.');
    }

    objects.add(current);

    if (ids.has(current.id) || state.nodes.has(current.id)) {
      throw makeError('HostNodeAlreadyExists', `Host node "${current.id}" already exists.`);
    }

    ids.add(current.id);

    if (current.kind === 'text') {
      nodes.push(
        freezeNode({
          id: current.id,
          kind: 'text',
          text: current.text,
        })
      );
    } else if (current.kind === 'element') {
      const childIds = current.children.map((child) => child.id);

      nodes.push(
        freezeNode({
          id: current.id,
          kind: 'element',
          tagName: current.tagName,
          props: freezeProps(current.props),
          events: freezeEvents(current.events),
          serverMethods: freezeServerMethods(current.serverMethods ?? {}),
          children: Object.freeze(childIds),
        })
      );

      for (const child of current.children) {
        visit(child, current.id);
      }
    } else {
      throw makeError('InvalidHostNode', 'A subtree contains an unknown node kind.');
    }

    parents.push([current.id, currentParent]);
    objects.delete(current);
  };

  visit(subtree, parentId);

  const nextChildren = [...targetChildren];
  const insertionIndex = before === undefined ? nextChildren.length : nextChildren.indexOf(before);

  nextChildren.splice(insertionIndex, 0, subtree.id);

  for (const node of nodes) {
    state.nodes.set(node.id, node);
  }

  for (const [nodeId, nodeParentId] of parents) {
    state.parents.set(nodeId, nodeParentId);
  }

  replaceChildren(state, parentId, nextChildren);
};

/**
 * Moves an existing subtree to another parent or position.
 *
 * Moving a node does not change its identity or remove its descendants.
 * Moving a node before itself is a no-op.
 *
 * @param tree The Host Tree to modify.
 * @param parentId The target parent, or `null` for the root.
 * @param nodeId The node to move.
 * @param before Optional existing direct child before which to move.
 */
export const move = (tree: HostTree, parentId: HostParentId, nodeId: HostNodeId, before?: HostNodeId): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" does not exist.`);
  }

  const sourceParentId = state.parents.get(nodeId);

  if (sourceParentId === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" is not attached to the Host Tree.`);
  }

  const targetChildren = getChildren(state, parentId);

  if (before === nodeId) {
    return;
  }

  if (before !== undefined && !targetChildren.includes(before)) {
    throw makeError('InvalidHostPosition', `Position node "${before}" is not a child of the target parent.`);
  }

  let ancestorId = parentId;

  while (ancestorId !== null) {
    if (ancestorId === nodeId) {
      throw makeError('HostTreeCycle', 'A node cannot be moved into its own subtree.');
    }

    const ancestorParent = state.parents.get(ancestorId);

    if (ancestorParent === undefined) {
      throw makeError('HostNodeNotFound', `Ancestor node "${ancestorId}" is not attached to the Host Tree.`);
    }

    ancestorId = ancestorParent;
  }

  const sourceChildren = getChildren(state, sourceParentId);
  const sourceIndex = sourceChildren.indexOf(nodeId);

  if (sourceIndex === -1) {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is missing from its recorded parent.`);
  }

  const nextSourceChildren = [...sourceChildren];
  nextSourceChildren.splice(sourceIndex, 1);

  const nextTargetChildren = sourceParentId === parentId ? nextSourceChildren : [...targetChildren];

  const targetIndex = before === undefined ? nextTargetChildren.length : nextTargetChildren.indexOf(before);

  nextTargetChildren.splice(targetIndex, 0, nodeId);

  if (sourceParentId === parentId) {
    replaceChildren(state, parentId, nextTargetChildren);
  } else {
    replaceChildren(state, sourceParentId, nextSourceChildren);
    replaceChildren(state, parentId, nextTargetChildren);
  }

  state.parents.set(nodeId, parentId);
};

/**
 * Removes a node and its entire subtree from the Host Tree.
 *
 * @param tree The Host Tree to modify.
 * @param nodeId The root node of the subtree to remove.
 */
export const remove = (tree: HostTree, nodeId: HostNodeId): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" does not exist.`);
  }

  const parentId = state.parents.get(nodeId);

  if (parentId === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" is not attached to the Host Tree.`);
  }

  const parentChildren = getChildren(state, parentId);
  const nextParentChildren = [...parentChildren];
  const index = nextParentChildren.indexOf(nodeId);

  if (index === -1) {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is missing from its recorded parent.`);
  }

  nextParentChildren.splice(index, 1);

  const removedIds: HostNodeId[] = [];
  const visit = (currentId: HostNodeId): void => {
    const current = state.nodes.get(currentId);

    if (current === undefined) {
      throw makeError('InvalidHostNode', `Host node "${currentId}" references a missing node.`);
    }

    removedIds.push(currentId);

    if (current.kind === 'element') {
      for (const childId of current.children) {
        visit(childId);
      }
    }
  };

  visit(nodeId);

  replaceChildren(state, parentId, nextParentChildren);

  for (const removedId of removedIds) {
    state.nodes.delete(removedId);
    state.parents.delete(removedId);
  }
};

/**
 * Replaces all properties of an existing host element.
 *
 * @param tree The Host Tree to modify.
 * @param nodeId The element to update.
 * @param props The replacement properties.
 */
export const updateProps = (tree: HostTree, nodeId: HostNodeId, props: HostProps): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" does not exist.`);
  }

  if (node.kind !== 'element') {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is not an element.`);
  }

  state.nodes.set(
    nodeId,
    freezeNode({
      ...node,
      props: freezeProps(props),
    })
  );
};

/**
 * Replaces the server capabilities retained by an existing host element.
 *
 * @param tree The Host Tree to modify.
 * @param nodeId The element to update.
 * @param methods The replacement method implementations.
 */
export const updateServerMethods = (tree: HostTree, nodeId: HostNodeId, methods: HostServerMethods): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined || node.kind !== 'element') {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is not an element.`);
  }

  state.nodes.set(
    nodeId,
    freezeNode({
      ...node,
      serverMethods: freezeServerMethods(methods),
    })
  );
};

/**
 * Replaces all event handlers of an existing host element.
 *
 * @param tree The Host Tree to modify.
 * @param nodeId The element to update.
 * @param events The replacement event handlers.
 */
export const updateEvents = (tree: HostTree, nodeId: HostNodeId, events: HostEvents): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" does not exist.`);
  }

  if (node.kind !== 'element') {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is not an element.`);
  }

  state.nodes.set(
    nodeId,
    freezeNode({
      ...node,
      events: freezeEvents(events),
    })
  );
};

/**
 * Replaces the text of an existing host text node.
 *
 * @param tree The Host Tree to modify.
 * @param nodeId The text node to update.
 * @param text The replacement text.
 */
export const updateText = (tree: HostTree, nodeId: HostNodeId, text: string): void => {
  const state = getState(tree);
  const node = state.nodes.get(nodeId);

  if (node === undefined) {
    throw makeError('HostNodeNotFound', `Host node "${nodeId}" does not exist.`);
  }

  if (node.kind !== 'text') {
    throw makeError('InvalidHostNode', `Host node "${nodeId}" is not a text node.`);
  }

  state.nodes.set(
    nodeId,
    freezeNode({
      ...node,
      text,
    })
  );
};
