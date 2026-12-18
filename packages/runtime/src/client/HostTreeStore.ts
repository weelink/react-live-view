import { CLIENT_COMPONENT_TAG } from '../internal/ClientComponentReference.js';
import type { HostNodeSnapshot, HostTreeSnapshot } from '../protocol/HostTreeSchema.js';
import type { HostTreeCommitMessage, HostTreeMutation, HostTreeSnapshotMessage } from '../protocol/MessageSchema.js';
import type { HostNodeId, HostSubtree } from '../renderer/HostNode.js';
import {
  getNode,
  insert,
  makeHostTree,
  move,
  remove,
  updateEvents,
  updateProps,
  updateServerMethods,
  updateText,
} from '../renderer/HostTree.js';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';

const ROOT_PARENT_ID = 'root';
const remoteEventPlaceholder = (): void => undefined;
const remoteServerMethodPlaceholder = (): void => undefined;

/** Result of applying a Host Tree snapshot or commit. */
export type HostTreeApplyResult =
  | { readonly status: 'applied' }
  | { readonly status: 'ignored' }
  | { readonly status: 'revision-gap' };

/** Error raised when a Host Tree commit cannot be applied. */
export class HostTreeStoreError extends Error {
  /**
   * Creates a Host Tree store error.
   *
   * @param message Description of the failed operation.
   * @param cause The underlying error, when available.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'HostTreeStoreError';
  }
}

/**
 * Maintains the browser's latest committed Host Tree snapshot.
 *
 * Commits are applied to a temporary tree and published only after every
 * mutation succeeds. Subscribers therefore observe complete React commits,
 * never intermediate mutation states.
 */
export class HostTreeStore {
  private snapshot: HostTreeSnapshot;
  private hostRevision: number;
  private readonly listeners = new Set<() => void>();

  /**
   * Creates a store from the initial document bootstrap snapshot.
   *
   * @param initialSnapshot The Host Tree rendered into the initial document.
   * @param initialRevision The revision represented by that snapshot.
   */
  constructor(initialSnapshot: HostTreeSnapshot, initialRevision = 0) {
    this.snapshot = createHostTreeSnapshot(createTree(initialSnapshot));
    this.hostRevision = initialRevision;
  }

  /**
   * Returns the current immutable Host Tree snapshot.
   *
   * The returned reference remains stable until a snapshot or commit is
   * successfully applied.
   */
  readonly getSnapshot = (): HostTreeSnapshot => this.snapshot;

  /** Returns the revision represented by the current snapshot. */
  readonly getRevision = (): number => this.hostRevision;

  /**
   * Subscribes to successfully applied snapshots and commits.
   *
   * @param listener Callback invoked after the store publishes a new state.
   * @returns A function that removes the subscription.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Replaces the current state with a complete server snapshot.
   *
   * Snapshots older than the current revision are ignored. A snapshot with
   * the same revision is accepted, allowing recovery to replace local state.
   *
   * @param message The complete server snapshot message.
   * @returns Whether the snapshot was applied or ignored.
   */
  applySnapshot(message: HostTreeSnapshotMessage): HostTreeApplyResult {
    if (message.hostRevision < this.hostRevision) {
      return { status: 'ignored' };
    }

    try {
      const nextTree = createTree(message.snapshot);
      const nextSnapshot = createHostTreeSnapshot(nextTree);

      this.snapshot = nextSnapshot;
      this.hostRevision = message.hostRevision;
      this.notify();

      return { status: 'applied' };
    } catch (cause) {
      throw new HostTreeStoreError('The Host Tree snapshot could not be applied.', { cause });
    }
  }

  /**
   * Applies one ordered server commit atomically.
   *
   * Duplicate or stale commits are ignored. A revision gap is reported
   * without changing the current state. Invalid mutations throw and leave
   * the current snapshot and revision untouched.
   *
   * @param message The server commit to apply.
   * @returns Whether the commit was applied, ignored, or has a revision gap.
   */
  applyCommit(message: HostTreeCommitMessage): HostTreeApplyResult {
    if (message.hostRevision <= this.hostRevision) {
      return { status: 'ignored' };
    }

    if (message.hostRevision !== this.hostRevision + 1) {
      return { status: 'revision-gap' };
    }

    try {
      const nextTree = createTree(this.snapshot);

      for (const mutation of message.mutations) {
        applyMutation(nextTree, mutation);
      }

      const nextSnapshot = createHostTreeSnapshot(nextTree);

      this.snapshot = nextSnapshot;
      this.hostRevision = message.hostRevision;
      this.notify();

      return { status: 'applied' };
    } catch (cause) {
      throw new HostTreeStoreError(`Host Tree commit at revision ${message.hostRevision} could not be applied.`, {
        cause,
      });
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * Reconstructs an internal Host Tree from a serializable snapshot.
 *
 * Event binding metadata is represented by inert placeholder functions.
 * Actual browser event handlers are installed by the client event adapter.
 *
 * @param snapshot The serializable Host Tree snapshot.
 * @returns A newly constructed internal Host Tree.
 */
const createTree = (snapshot: HostTreeSnapshot) => {
  const tree = makeHostTree();

  for (const node of snapshot.root) {
    insert(tree, null, toSubtree(node));
  }

  return tree;
};

/**
 * Converts a serializable snapshot node into an internal Host Tree subtree.
 *
 * Client component nodes are represented internally by the same marker
 * element emitted by the server-side client component reference.
 *
 * @param node The snapshot node to convert.
 * @returns The corresponding internal subtree.
 */
const toSubtree = (node: HostNodeSnapshot): HostSubtree => {
  if (node.type === 'text') {
    return {
      id: node.id as HostNodeId,
      kind: 'text',
      text: node.value,
    };
  }

  if (node.type === 'client-component') {
    return {
      id: node.id as HostNodeId,
      kind: 'element',
      tagName: CLIENT_COMPONENT_TAG,
      props: {
        ...node.props,
        componentId: node.componentId,
      },
      events: {},
      serverMethods: Object.fromEntries((node.serverMethods ?? []).map((method) => [method, remoteServerMethodPlaceholder])),
      children: node.children.map(toSubtree),
    };
  }

  return {
    id: node.id as HostNodeId,
    kind: 'element',
    tagName: node.tagName,
    props: node.props,
    events: Object.fromEntries(node.events.map((event) => [event.propName, remoteEventPlaceholder])),
    children: node.children.map(toSubtree),
  };
};

/**
 * Applies one protocol mutation to a temporary Host Tree.
 *
 * @param tree The temporary tree being updated.
 * @param mutation The mutation to apply.
 */
const applyMutation = (tree: ReturnType<typeof makeHostTree>, mutation: HostTreeMutation): void => {
  switch (mutation.type) {
    case 'insert': {
      const parentId = mutation.parentId === ROOT_PARENT_ID ? null : (mutation.parentId as HostNodeId);
      const beforeNodeId = mutation.beforeNodeId === null ? undefined : (mutation.beforeNodeId as HostNodeId);

      insert(tree, parentId, toSubtree(mutation.node), beforeNodeId);
      return;
    }

    case 'remove':
      remove(tree, mutation.nodeId as HostNodeId);
      return;

    case 'move': {
      const parentId = mutation.parentId === ROOT_PARENT_ID ? null : (mutation.parentId as HostNodeId);
      const beforeNodeId = mutation.beforeNodeId === null ? undefined : (mutation.beforeNodeId as HostNodeId);

      move(tree, parentId, mutation.nodeId as HostNodeId, beforeNodeId);
      return;
    }

    case 'update': {
      const node = getNode(tree, mutation.nodeId as HostNodeId);

      if (node === undefined || node.kind !== 'element') {
        throw new Error(`Expected element node "${mutation.nodeId}".`);
      }

      const props: Record<string, unknown> = { ...node.props };

      for (const property of mutation.remove) {
        delete props[property];
      }

      Object.assign(props, mutation.set);
      updateProps(tree, node.id, props);

      if (mutation.events !== undefined) {
        updateEvents(
          tree,
          node.id,
          Object.fromEntries(mutation.events.map((event) => [event.propName, remoteEventPlaceholder]))
        );
      }

      if (mutation.serverMethods !== undefined) {
        updateServerMethods(
          tree,
          node.id,
          Object.fromEntries(mutation.serverMethods.map((method) => [method, remoteServerMethodPlaceholder]))
        );
      }

      return;
    }

    case 'update-text':
      updateText(tree, mutation.nodeId as HostNodeId, mutation.value);
      return;
  }
};
