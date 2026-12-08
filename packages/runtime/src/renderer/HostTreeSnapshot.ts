import type { HostEvents, HostNode, HostNodeId, HostProps } from './HostNode.js';
import type { HostTree } from './HostTree.js';
import { getNode, getRootChildren } from './HostTree.js';

/**
 * A JSON-compatible value that can safely cross the runtime boundary.
 */
export type SerializableValue =
  | null
  | boolean
  | number
  | string
  | readonly SerializableValue[]
  | { readonly [key: string]: SerializableValue };

/**
 * Host element properties that have passed snapshot serialization.
 */
export type SerializableProps = Readonly<Record<string, SerializableValue>>;

/**
 * A reference to an event binding associated with a Host Tree element.
 */
export interface EventBindingSnapshot {
  /**
   * Stable reference derived from the Host Tree node and React event prop.
   */
  readonly id: string;

  /**
   * The React event prop name, for example `onClick`.
   */
  readonly eventType: string;
}

/**
 * Immutable snapshot of a Host Tree.
 */
export interface HostTreeSnapshot {
  /**
   * Ordered nodes attached directly to the Host Tree root.
   */
  readonly root: readonly HostNodeSnapshot[];
}

/**
 * A serializable Host Tree node.
 */
export type HostNodeSnapshot = ElementNodeSnapshot | TextNodeSnapshot;

/**
 * Snapshot of a host element.
 */
export interface ElementNodeSnapshot {
  readonly id: string;
  readonly type: 'element';
  readonly tagName: string;
  readonly props: SerializableProps;
  readonly events: readonly EventBindingSnapshot[];
  readonly children: readonly HostNodeSnapshot[];
}

/**
 * Snapshot of a host text node.
 */
export interface TextNodeSnapshot {
  readonly id: string;
  readonly type: 'text';
  readonly value: string;
}

/**
 * Error raised when a Host Tree cannot be represented as a snapshot.
 */
export class HostTreeSnapshotError extends Error {
  /**
   * Creates a snapshot serialization error.
   *
   * @param message Description of the invalid Host Tree data.
   */
  constructor(message: string) {
    super(message);
    this.name = 'HostTreeSnapshotError';
  }
}

/**
 * Creates an immutable, serializable snapshot of a committed Host Tree.
 *
 * The function copies all node data and recursively validates and freezes
 * element properties. Event handler functions are not copied; only event
 * binding references and event prop names are included.
 *
 * @param tree The committed Host Tree to snapshot.
 * @returns An immutable snapshot suitable for serialization.
 * @throws HostTreeSnapshotError If the tree contains invalid references,
 * unsupported property values, or cyclic data.
 */
export const createHostTreeSnapshot = (tree: HostTree): HostTreeSnapshot => {
  const visited = new Set<HostNodeId>();

  const root = getRootChildren(tree).map((nodeId) => snapshotNode(tree, nodeId, visited));

  return Object.freeze({
    root: Object.freeze(root),
  });
};

/**
 * Converts a Host Tree node and its descendants into snapshot data.
 *
 * @param tree The source Host Tree.
 * @param nodeId The node to snapshot.
 * @param visited Node identifiers already visited during this traversal.
 * @returns The immutable node snapshot.
 */
const snapshotNode = (tree: HostTree, nodeId: HostNodeId, visited: Set<HostNodeId>): HostNodeSnapshot => {
  if (visited.has(nodeId)) {
    throw new HostTreeSnapshotError(`Host Tree contains a repeated or cyclic node reference: "${nodeId}".`);
  }

  visited.add(nodeId);

  const node = getNode(tree, nodeId);

  if (node === undefined) {
    throw new HostTreeSnapshotError(`Host Tree references a missing node: "${nodeId}".`);
  }

  if (node.kind === 'text') {
    return snapshotTextNode(node);
  }

  return snapshotElementNode(tree, node, visited);
};

/**
 * Creates a snapshot of a text node.
 *
 * @param node The source text node.
 * @returns The immutable text snapshot.
 */
const snapshotTextNode = (node: Extract<HostNode, { readonly kind: 'text' }>): TextNodeSnapshot =>
  Object.freeze({
    id: node.id,
    type: 'text',
    value: node.text,
  });

/**
 * Creates a snapshot of an element and recursively snapshots its children.
 *
 * @param tree The source Host Tree.
 * @param node The source element node.
 * @param visited Node identifiers already visited during this traversal.
 * @returns The immutable element snapshot.
 */
const snapshotElementNode = (
  tree: HostTree,
  node: Extract<HostNode, { readonly kind: 'element' }>,
  visited: Set<HostNodeId>
): ElementNodeSnapshot => {
  const props = serializeProps(node.props);
  const events = snapshotEvents(node.id, node.events);
  const children = node.children.map((childId) => snapshotNode(tree, childId, visited));

  return Object.freeze({
    id: node.id,
    type: 'element',
    tagName: node.tagName,
    props,
    events,
    children: Object.freeze(children),
  });
};

/**
 * Copies and validates all properties of a host element.
 *
 * @param props The source host properties.
 * @returns An immutable record of JSON-compatible properties.
 */
const serializeProps = (props: HostProps): SerializableProps => {
  const result: Record<string, SerializableValue> = {};

  for (const [name, value] of Object.entries(props)) {
    result[name] = serializeValue(value, `props.${name}`, new WeakSet());
  }

  return Object.freeze(result);
};

/**
 * Copies and validates event binding metadata without copying handler functions.
 *
 * Event binding IDs are stable for the lifetime of a Host Tree node and are
 * derived from the node ID and the React event prop name.
 *
 * @param events The source event handlers.
 * @returns Immutable event binding metadata.
 */
const snapshotEvents = (nodeId: HostNodeId, events: HostEvents): readonly EventBindingSnapshot[] => {
  const result: EventBindingSnapshot[] = [];

  for (const [eventType, handler] of Object.entries(events)) {
    if (typeof handler !== 'function') {
      throw new HostTreeSnapshotError(
        `Event binding "${eventType}" on node "${nodeId}" must contain a function handler.`
      );
    }

    result.push(
      Object.freeze({
        id: `${nodeId}:${eventType}`,
        eventType,
      })
    );
  }

  return Object.freeze(result);
};

/**
 * Recursively validates, copies, and freezes a JSON-compatible value.
 *
 * @param value The value to serialize.
 * @param path Property path used in error messages.
 * @param ancestors Objects currently being visited.
 * @returns An immutable serializable value.
 */
const serializeValue = (value: unknown, path: string, ancestors: WeakSet<object>): SerializableValue => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new HostTreeSnapshotError(`Unsupported non-finite number at "${path}".`);
    }

    return value;
  }

  if (typeof value !== 'object') {
    throw new HostTreeSnapshotError(`Unsupported value at "${path}": ${typeof value}.`);
  }

  if (ancestors.has(value)) {
    throw new HostTreeSnapshotError(`Cyclic property value at "${path}".`);
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      const result: SerializableValue[] = [];

      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) {
          throw new HostTreeSnapshotError(`Sparse arrays are not supported at "${path}[${index}]".`);
        }

        result.push(serializeValue(value[index], `${path}[${index}]`, ancestors));
      }

      return Object.freeze(result);
    }

    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      throw new HostTreeSnapshotError(`Only plain objects can be serialized at "${path}".`);
    }

    const result: Record<string, SerializableValue> = {};

    for (const [key, nestedValue] of Object.entries(value)) {
      result[key] = serializeValue(nestedValue, `${path}.${key}`, ancestors);
    }

    return Object.freeze(result);
  } finally {
    ancestors.delete(value);
  }
};
