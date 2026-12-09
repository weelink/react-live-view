import type { ReactNode } from 'react';
import { createElement, Fragment } from 'react';

import type { ElementNodeSnapshot, HostNodeSnapshot, HostTreeSnapshot } from './HostTreeSnapshot.js';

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
 * Projects a complete document snapshot into a React document tree.
 *
 * The framework-owned bootstrap script is appended to the body. It is not
 * represented by a Host Tree node, but must be present in both the server
 * rendering and browser hydration trees.
 *
 * @param snapshot The immutable document Host Tree snapshot.
 * @param bootstrapScriptContent The serialized bootstrap JSON.
 * @returns The complete React document tree.
 * @throws Error If the snapshot does not contain a valid document structure.
 */
export const projectHostTreeDocument = (snapshot: HostTreeSnapshot, bootstrapScriptContent: string): ReactNode => {
  const [htmlNode] = snapshot.root;

  if (snapshot.root.length !== 1 || !isElementNode(htmlNode) || htmlNode.tagName !== 'html') {
    throw new Error('Cannot project Host Tree: expected exactly one root <html> element.');
  }

  const [headNode, bodyNode] = htmlNode.children;

  if (
    htmlNode.children.length !== 2 ||
    !isElementNode(headNode) ||
    headNode.tagName !== 'head' ||
    !isElementNode(bodyNode) ||
    bodyNode.tagName !== 'body'
  ) {
    throw new Error('Cannot project Host Tree: expected exactly one <head> followed by one <body>.');
  }

  const bootstrapScript = createElement(
    'script',
    {
      id: 'rlv-bootstrap',
      type: 'application/json',
    },
    bootstrapScriptContent
  );

  const body = createElement(
    'body',
    bodyNode.props,
    ...bodyNode.children.map(projectHostNodeSnapshot),
    bootstrapScript
  );

  return createElement('html', htmlNode.props, projectHostNodeSnapshot(headNode), body);
};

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

/**
 * Checks whether a snapshot node is an element.
 *
 * @param node The node to inspect.
 * @returns Whether the node is an element.
 */
const isElementNode = (node: HostNodeSnapshot | undefined): node is ElementNodeSnapshot =>
  node !== undefined && node.type === 'element';
