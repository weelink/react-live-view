import type { HostEvents, HostNodeId, HostProps } from './HostNode.js';
import { makeHostNodeId } from './HostNode.js';
import type { HostTree } from './HostTree.js';

/**
 * A host instance that represents an element during React reconciliation.
 *
 * Host instances are mutable. The committed Host Tree is updated separately
 * after React completes a commit.
 */
export interface HostElementInstance {
  readonly id: HostNodeId;
  readonly kind: 'element';
  readonly tagName: string;
  props: HostProps;
  events: HostEvents;
  readonly children: HostChildInstance[];
  parent: HostParentInstance | null;
}

/**
 * A host instance that represents text during React reconciliation.
 */
export interface HostTextInstance {
  readonly id: HostNodeId;
  readonly kind: 'text';
  text: string;
  parent: HostParentInstance | null;
}

/**
 * A host instance accepted as a child of an element or root container.
 */
export type HostChildInstance = HostElementInstance | HostTextInstance;

/**
 * A host instance that can contain child instances.
 */
export type HostParentInstance = HostContainer | HostElementInstance;

/**
 * The root container owned by a React renderer.
 */
export interface HostContainer {
  readonly tree: HostTree;
  readonly children: HostChildInstance[];
  readonly onCommit?: (tree: HostTree) => void;
}

/**
 * Creates an empty root container.
 *
 * @param tree The committed Host Tree associated with this container.
 * @param onCommit An optional callback invoked after each committed update.
 * @returns A new root container.
 */
export const makeHostContainer = (tree: HostTree, onCommit?: (tree: HostTree) => void): HostContainer => ({
  tree,
  children: [],
  onCommit,
});

/**
 * Creates a new element host instance.
 *
 * @param tagName The host element name.
 * @param props The React props supplied to the host element.
 * @returns A detached element instance.
 */
export const makeHostElementInstance = (
  tagName: string,
  props: Readonly<Record<string, unknown>>
): HostElementInstance => {
  const { hostProps, hostEvents } = splitHostProps(props);

  return {
    id: makeHostNodeId(),
    kind: 'element',
    tagName,
    props: hostProps,
    events: hostEvents,
    children: [],
    parent: null,
  };
};

/**
 * Creates a new text host instance.
 *
 * @param text The initial text content.
 * @returns A detached text instance.
 */
export const makeHostTextInstance = (text: string): HostTextInstance => ({
  id: makeHostNodeId(),
  kind: 'text',
  text,
  parent: null,
});

/**
 * Splits ordinary host props from event handlers.
 *
 * React-reserved props are not part of the Host Tree. Function-valued
 * `on*` props are stored separately as event handlers.
 *
 * @param props The props received from React.
 * @returns The serializable host props and opaque event handlers.
 */
export const splitHostProps = (
  props: Readonly<Record<string, unknown>>
): { readonly hostProps: HostProps; readonly hostEvents: HostEvents } => {
  const hostProps: Record<string, unknown> = {};
  const hostEvents: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(props)) {
    if (name === 'children' || name === 'key' || name === 'ref') {
      continue;
    }

    if (name.startsWith('on') && typeof value === 'function') {
      hostEvents[name] = value;
      continue;
    }

    hostProps[name] = value;
  }

  return { hostProps, hostEvents };
};

/**
 * Appends a child to a host parent.
 *
 * If the child is already attached elsewhere, it is detached first.
 *
 * @param parent The destination parent.
 * @param child The child to append.
 */
export const appendHostChild = (parent: HostParentInstance, child: HostChildInstance): void => {
  detachHostChild(child);
  parent.children.push(child);
  child.parent = parent;
};

/**
 * Inserts a child before another child.
 *
 * If the child is already attached elsewhere, it is detached first.
 *
 * @param parent The destination parent.
 * @param child The child to insert.
 * @param before The existing child that determines the insertion position.
 */
export const insertHostChildBefore = (
  parent: HostParentInstance,
  child: HostChildInstance,
  before: HostChildInstance
): void => {
  if (child === before) {
    return;
  }

  if (before.parent !== parent || !parent.children.includes(before)) {
    throw new Error('The reference host child is not attached to the target parent.');
  }

  detachHostChild(child);

  const insertionIndex = parent.children.indexOf(before);

  parent.children.splice(insertionIndex, 0, child);
  child.parent = parent;
};

/**
 * Removes a child from its current parent.
 *
 * @param parent The expected parent.
 * @param child The child to remove.
 */
export const removeHostChild = (parent: HostParentInstance, child: HostChildInstance): void => {
  if (child.parent !== parent) {
    throw new Error('The host child is not attached to the supplied parent.');
  }

  const index = parent.children.indexOf(child);

  if (index === -1) {
    throw new Error('The host child is missing from its recorded parent.');
  }

  parent.children.splice(index, 1);
  child.parent = null;
};

/**
 * Replaces the props and event handlers of an element instance.
 *
 * @param instance The element instance to update.
 * @param props The next React props.
 */
export const updateHostElementProps = (
  instance: HostElementInstance,
  props: Readonly<Record<string, unknown>>
): void => {
  const { hostProps, hostEvents } = splitHostProps(props);

  instance.props = hostProps;
  instance.events = hostEvents;
};

/**
 * Detaches a host child from its current parent, if it has one.
 *
 * @param child The child to detach.
 */
const detachHostChild = (child: HostChildInstance): void => {
  const parent = child.parent;

  if (parent === null) {
    return;
  }

  const index = parent.children.indexOf(child);

  if (index === -1) {
    throw new Error('The host child is missing from its recorded parent.');
  }

  parent.children.splice(index, 1);
  child.parent = null;
};
