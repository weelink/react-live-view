import { CLIENT_COMPONENT_TAG } from '../internal/ClientComponentReference.js';
import type {
  ClientComponentNodeSnapshot,
  ElementNodeSnapshot,
  EventBindingSnapshot,
  HostNodeSnapshot,
  HostTreeSnapshot,
  SerializableProps,
  SerializableValue,
  TextNodeSnapshot,
} from '../protocol/HostTreeSchema.js';
import type { HostEvents, HostNode, HostNodeId, HostProps } from './HostNode.js';
import type { HostTree } from './HostTree.js';
import { getNode, getRootChildren } from './HostTree.js';
import { isSupportedReactEventProp } from './ReactEventAdapter.js';

export type {
  ClientComponentNodeSnapshot,
  ElementNodeSnapshot,
  EventBindingSnapshot,
  HostNodeSnapshot,
  HostTreeSnapshot,
  SerializableProps,
  SerializableValue,
  TextNodeSnapshot,
};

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
 * element properties. Event handler functions are not copied; only React
 * event-prop binding references are included.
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
 * @returns The immutable element or client component snapshot.
 */
const snapshotElementNode = (
  tree: HostTree,
  node: Extract<HostNode, { readonly kind: 'element' }>,
  visited: Set<HostNodeId>
): ElementNodeSnapshot | ClientComponentNodeSnapshot => {
  if (node.tagName === CLIENT_COMPONENT_TAG) {
    return snapshotClientComponentNode(tree, node, visited);
  }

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
 * Creates a snapshot of a client component reference.
 *
 * Client component props must be serializable. Function-valued event props
 * are rejected instead of being interpreted as server-side remote events.
 *
 * @param tree The source Host Tree.
 * @param node The client component host node.
 * @param visited Node identifiers already visited during this traversal.
 * @returns The immutable client component snapshot.
 */
const snapshotClientComponentNode = (
  tree: HostTree,
  node: Extract<HostNode, { readonly kind: 'element' }>,
  visited: Set<HostNodeId>
): ClientComponentNodeSnapshot => {
  if (Object.keys(node.events).length > 0) {
    throw new HostTreeSnapshotError(
      `Client component "${node.id}" cannot receive function-valued event props across the client boundary.`
    );
  }

  const componentId = node.props.componentId;

  if (typeof componentId !== 'string' || componentId.length === 0) {
    throw new HostTreeSnapshotError(`Client component "${node.id}" is missing a valid component identifier.`);
  }

  const props: Record<string, unknown> = { ...node.props };
  delete props.componentId;

  const serializedProps = serializeProps(props);
  const children = node.children.map((childId) => snapshotNode(tree, childId, visited));
  const serverMethods = Object.keys(node.serverMethods ?? {}).sort();

  for (const method of serverMethods) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(method)) {
      throw new HostTreeSnapshotError(`Client component "${node.id}" has an invalid server method name.`);
    }
  }

  return Object.freeze({
    id: node.id,
    type: 'client-component',
    componentId,
    props: serializedProps,
    ...(serverMethods.length > 0 ? { serverMethods: Object.freeze(serverMethods) } : {}),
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
 * Converts React event handlers into independent React-prop bindings.
 *
 * No deduplication is performed: each React event prop receives its own
 * binding, even if React DOM may dispatch multiple props for one native
 * browser interaction.
 *
 * @param nodeId The Host Tree node identifier.
 * @param events The source React event handlers.
 * @returns Immutable React event-prop binding metadata.
 */
const snapshotEvents = (nodeId: HostNodeId, events: HostEvents): readonly EventBindingSnapshot[] => {
  const result: EventBindingSnapshot[] = [];

  for (const [propName, handler] of Object.entries(events)) {
    if (typeof handler !== 'function') {
      throw new HostTreeSnapshotError(
        `Event binding "${propName}" on node "${nodeId}" must contain a function handler.`
      );
    }

    if (!isSupportedReactEventProp(propName)) {
      throw new HostTreeSnapshotError(`Unsupported React event prop "${propName}" on node "${nodeId}".`);
    }

    result.push(
      Object.freeze({
        id: `${nodeId}:${propName}`,
        propName,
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
