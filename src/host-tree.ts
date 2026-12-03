import { browserEventForHandler, handlerForBrowserEvent } from "./events";
import type { JsonValue } from "./json";
import { cloneJsonValue } from "./json";
import type { HostEventHandler, HostEventHandlers, HostProps } from "./props";

/** Stable identity of a host node within one renderer session. */
export type HostNodeId = number;

/** Serializable text node included in a snapshot or insert mutation. */
export interface HostTextSnapshot {
  readonly kind: "text";
  readonly id: HostNodeId;
  readonly text: string;
}

/**
 * Serializable element state. Event names are exposed, but handler functions
 * remain in the server-owned Host Tree.
 */
export interface HostElementSnapshot {
  readonly kind: "element";
  readonly id: HostNodeId;
  readonly type: string;
  readonly props: HostProps;
  readonly events: readonly string[];
  readonly children: readonly HostNodeSnapshot[];
}

export type HostNodeSnapshot = HostElementSnapshot | HostTextSnapshot;

export interface HostRootSnapshot {
  readonly kind: "root";
  readonly id: 0;
  readonly children: readonly HostNodeSnapshot[];
}

/** A complete point-in-time tree used for initial attachment and recovery. */
export interface HostSnapshot {
  readonly revision: number;
  readonly root: HostRootSnapshot;
}

/**
 * A single synchronous host operation. Insert mutations also represent moves:
 * their index is the child's final position after detaching it from its old parent.
 */
export type HostMutation =
  | {
      readonly type: "insert";
      readonly parentId: HostNodeId;
      readonly index: number;
      readonly node: HostNodeSnapshot;
    }
  | {
      readonly type: "remove";
      readonly parentId: HostNodeId;
      readonly nodeId: HostNodeId;
    }
  | {
      readonly type: "update-props";
      readonly nodeId: HostNodeId;
      readonly set: HostProps;
      readonly remove: readonly string[];
    }
  | {
      readonly type: "update-text";
      readonly nodeId: HostNodeId;
      readonly text: string;
    }
  | {
      readonly type: "update-events";
      readonly nodeId: HostNodeId;
      readonly events: readonly string[];
    };

/**
 * All mutations produced by one React commit.
 *
 * A consumer may apply the batch only when its current revision equals
 * baseRevision. Older or duplicate batches can be ignored; gaps require a new
 * snapshot rather than applying mutations to an inconsistent tree.
 */
export interface HostCommit {
  readonly baseRevision: number;
  readonly revision: number;
  readonly mutations: readonly HostMutation[];
}

export interface HostRootInstance {
  readonly kind: "root";
  readonly id: 0;
  readonly children: HostInstance[];
}

export interface HostTextInstance {
  readonly kind: "text";
  readonly id: HostNodeId;
  text: string;
  parent: HostParentInstance | null;
}

export interface HostElementInstance {
  readonly kind: "element";
  readonly id: HostNodeId;
  readonly type: string;
  props: HostProps;
  handlers: HostEventHandlers;
  parent: HostParentInstance | null;
  readonly children: HostInstance[];
}

export type HostInstance = HostElementInstance | HostTextInstance;
export type HostParentInstance = HostRootInstance | HostElementInstance;

export interface HostContainer {
  readonly root: HostRootInstance;
}

interface HostTreeOptions {
  readonly onCommit?: (commit: HostCommit) => void;
}

/**
 * Owns the mutable host instances produced by one React renderer.
 *
 * This is deliberately a class rather than a collection of shared functions:
 * each instance encapsulates node identity, parent links, event handlers,
 * revisions, and pending commit state for exactly one session. The methods
 * protect invariants such as stable moves and recursive handler cleanup. It has
 * no dependency on Effect, the DOM, or a network transport.
 */
export class HostTree {
  readonly root: HostRootInstance = {
    kind: "root",
    id: 0,
    children: [],
  };

  private readonly nodes = new Map<HostNodeId, HostInstance>();
  private readonly onCommit: ((commit: HostCommit) => void) | undefined;
  private nextNodeId = 1;
  private revision = 0;
  private pendingMutations: HostMutation[] = [];
  private commits: HostCommit[] = [];

  constructor(options: HostTreeOptions = {}) {
    this.onCommit = options.onCommit;
  }

  createElement(
    type: string,
    props: HostProps,
    handlers: HostEventHandlers,
  ): HostElementInstance {
    return {
      kind: "element",
      id: this.nextNodeId++,
      type,
      props,
      handlers,
      parent: null,
      children: [],
    };
  }

  createText(text: string): HostTextInstance {
    return {
      kind: "text",
      id: this.nextNodeId++,
      text,
      parent: null,
    };
  }

  appendInitialChild(parent: HostElementInstance, child: HostInstance): void {
    this.insert(parent, child, parent.children.length, false);
  }

  appendChild(parent: HostParentInstance, child: HostInstance): void {
    this.insert(parent, child, parent.children.length, true);
  }

  insertBefore(
    parent: HostParentInstance,
    child: HostInstance,
    beforeChild: HostInstance,
  ): void {
    if (child === beforeChild) {
      return;
    }

    const index = parent.children.indexOf(beforeChild);

    if (index < 0) {
      throw new Error("Cannot insert before a node outside its parent");
    }

    this.insert(parent, child, index, true);
  }

  removeChild(parent: HostParentInstance, child: HostInstance): void {
    const index = parent.children.indexOf(child);

    if (index < 0) {
      throw new Error("Cannot remove a node outside its parent");
    }

    const wasAttached = this.isAttached(child);
    parent.children.splice(index, 1);
    child.parent = null;

    if (wasAttached) {
      this.unregisterSubtree(child);
      this.pendingMutations.push({
        type: "remove",
        parentId: parent.id,
        nodeId: child.id,
      });
    }
  }

  clearContainer(): void {
    for (const child of [...this.root.children]) {
      this.removeChild(this.root, child);
    }
  }

  updateProps(
    instance: HostElementInstance,
    nextProps: HostProps,
    nextHandlers: HostEventHandlers,
  ): void {
    const previousEvents = this.eventNames(instance.handlers);
    const nextEvents = this.eventNames(nextHandlers);
    const set: Record<string, JsonValue> = {};
    const remove: string[] = [];

    for (const [key, value] of Object.entries(nextProps)) {
      if (!Object.is(instance.props[key], value)) {
        set[key] = value;
      }
    }

    for (const key of Object.keys(instance.props)) {
      if (!Object.hasOwn(nextProps, key)) {
        remove.push(key);
      }
    }

    instance.props = nextProps;
    instance.handlers = nextHandlers;

    if (Object.keys(set).length > 0 || remove.length > 0) {
      this.pendingMutations.push({
        type: "update-props",
        nodeId: instance.id,
        set,
        remove,
      });
    }

    if (!arraysEqual(previousEvents, nextEvents)) {
      this.pendingMutations.push({
        type: "update-events",
        nodeId: instance.id,
        events: nextEvents,
      });
    }
  }

  updateText(instance: HostTextInstance, text: string): void {
    if (instance.text === text) {
      return;
    }

    instance.text = text;
    this.pendingMutations.push({
      type: "update-text",
      nodeId: instance.id,
      text,
    });
  }

  /** Returns the current handler only while its node is attached to this tree. */
  getEventHandler(
    nodeId: HostNodeId,
    browserEvent: string,
  ): HostEventHandler | undefined {
    const node = this.nodes.get(nodeId);

    if (node?.kind !== "element") {
      return undefined;
    }

    const handlerName = handlerForBrowserEvent(browserEvent);

    if (handlerName === undefined) {
      return undefined;
    }

    return node.handlers.get(handlerName);
  }

  /** Publishes all pending mutations as one revisioned batch, if any exist. */
  completeCommit(): void {
    if (this.pendingMutations.length === 0) {
      return;
    }

    const commit: HostCommit = {
      baseRevision: this.revision,
      revision: this.revision + 1,
      mutations: this.pendingMutations,
    };

    this.revision = commit.revision;
    this.pendingMutations = [];
    this.commits.push(commit);
    this.onCommit?.(commit);
  }

  /** Removes and returns retained batches after delivery or intentional discard. */
  drainCommits(): HostCommit[] {
    const commits = this.commits;
    this.commits = [];
    return commits;
  }

  /** Clones the complete current tree at its latest committed revision. */
  snapshot(): HostSnapshot {
    return {
      revision: this.revision,
      root: {
        kind: "root",
        id: 0,
        children: this.root.children.map((child) => this.snapshotNode(child)),
      },
    };
  }

  private insert(
    parent: HostParentInstance,
    child: HostInstance,
    requestedIndex: number,
    recordMutation: boolean,
  ): void {
    const oldParent = child.parent;
    const oldIndex = oldParent?.children.indexOf(child) ?? -1;
    const parentWasAttached = this.isAttached(parent);
    const childWasAttached = this.isAttached(child);

    if (oldParent !== null && oldIndex >= 0) {
      oldParent.children.splice(oldIndex, 1);
    }

    let index = requestedIndex;

    if (oldParent === parent && oldIndex >= 0 && oldIndex < index) {
      index -= 1;
    }

    parent.children.splice(index, 0, child);
    child.parent = parent;

    if (parentWasAttached) {
      this.registerSubtree(child);

      if (recordMutation) {
        this.pendingMutations.push({
          type: "insert",
          parentId: parent.id,
          index,
          node: this.snapshotNode(child),
        });
      }
    } else if (childWasAttached) {
      this.unregisterSubtree(child);
    }
  }

  private isAttached(node: HostParentInstance | HostInstance): boolean {
    return node.kind === "root" || this.nodes.get(node.id) === node;
  }

  private registerSubtree(node: HostInstance): void {
    this.nodes.set(node.id, node);

    if (node.kind === "element") {
      for (const child of node.children) {
        this.registerSubtree(child);
      }
    }
  }

  private unregisterSubtree(node: HostInstance): void {
    this.nodes.delete(node.id);

    if (node.kind === "element") {
      for (const child of node.children) {
        this.unregisterSubtree(child);
      }
    }
  }

  private snapshotNode(node: HostInstance): HostNodeSnapshot {
    if (node.kind === "text") {
      return {
        kind: "text",
        id: node.id,
        text: node.text,
      };
    }

    return {
      kind: "element",
      id: node.id,
      type: node.type,
      props: cloneJsonValue(node.props),
      events: this.eventNames(node.handlers),
      children: node.children.map((child) => this.snapshotNode(child)),
    };
  }

  private eventNames(handlers: HostEventHandlers): string[] {
    return [...handlers.keys()].map(browserEventForHandler).sort();
  }
}

function arraysEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
