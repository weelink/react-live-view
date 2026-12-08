import type { ReactNode } from 'react';
import { createElement, Fragment } from 'react';

import type { HostNodeSnapshot, HostTreeSnapshot } from './HostTreeSnapshot.js';

/**
 * Projects a Host Tree snapshot into a React element tree.
 *
 * The resulting tree contains only React host elements, text, and a root
 * Fragment. It does not execute application components.
 *
 * Host Tree node identifiers are used as React keys for element nodes.
 * Event binding metadata is intentionally not passed as element properties.
 *
 * @param snapshot The immutable Host Tree snapshot.
 * @returns A React node that can be rendered by React DOM Server or hydrated
 * by React DOM.
 */
export const projectHostTreeSnapshot = (snapshot: HostTreeSnapshot): ReactNode =>
  createElement(Fragment, null, ...snapshot.root.map(projectHostNodeSnapshot));

/**
 * Projects a single snapshot node into a React node.
 *
 * @param node The node to project.
 * @returns The corresponding React node.
 */
export const projectHostNodeSnapshot = (node: HostNodeSnapshot): ReactNode => {
  if (node.type === 'text') {
    return node.value;
  }

  const props = {
    ...node.props,
    key: node.id,
  };

  return createElement(node.tagName, props, ...node.children.map(projectHostNodeSnapshot));
};
