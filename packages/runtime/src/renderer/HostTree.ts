import type { HostNode, HostNodeId, HostParentId } from './HostNode.js';

/**
 * Mutable host representation of a rendered React tree.
 *
 * The tree stores host elements and text nodes only. React component
 * instances, keys, Fibers, and component lifecycle remain owned by React.
 *
 * The root is an implicit container and is not represented as a HostNode.
 *
 * @internal
 */
export interface HostTree {
  /**
   * All nodes currently contained in the tree, indexed by their ID.
   */
  readonly nodes: Map<HostNodeId, HostNode>;

  /**
   * The ordered children directly attached to the implicit root.
   */
  readonly rootChildren: HostNodeId[];

  /**
   * Parent lookup for every node in the tree.
   *
   * A value of `null` indicates that the node is attached directly
   * to the implicit root.
   */
  readonly parents: Map<HostNodeId, HostParentId>;
}

/**
 * Creates an empty Host Tree.
 *
 * @internal
 */
export const makeHostTree = (): HostTree => ({
  nodes: new Map(),
  rootChildren: [],
  parents: new Map(),
});
