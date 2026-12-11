import type { ReactNode } from 'react';
import { createElement, Fragment } from 'react';

import type { ElementNodeSnapshot, HostNodeSnapshot, HostTreeSnapshot } from './HostTreeSnapshot.js';

/**
 * Creates browser event-handler props for one Host Tree element.
 */
export type HostNodeEventHandlerFactory = (node: ElementNodeSnapshot) => Readonly<Record<string, unknown>>;

/**
 * Projects a Host Tree snapshot into a React element tree.
 *
 * This projection contains only host elements, text, and a Fragment.
 * It does not add browser event handlers or framework-specific DOM attributes.
 *
 * @param snapshot The immutable Host Tree snapshot.
 * @returns A React node containing the projected Host Tree.
 */
export const projectHostTreeSnapshot = (snapshot: HostTreeSnapshot): ReactNode =>
  createElement(Fragment, null, ...snapshot.root.map((node) => projectHostNodeSnapshot(node)));

/**
 * Projects a complete document snapshot into a React document tree.
 *
 * Event-bearing elements receive a stable Host Tree node identifier. The
 * identifier is rendered both during server-side HTML generation and during
 * browser hydration, so browser event handlers can identify their source node.
 *
 * @param snapshot The immutable document Host Tree snapshot.
 * @param bootstrapScriptContent The serialized bootstrap JSON.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @returns The complete React document tree.
 */
export const projectHostTreeDocument = (
  snapshot: HostTreeSnapshot,
  bootstrapScriptContent: string,
  createEventHandlers?: HostNodeEventHandlerFactory
): ReactNode => {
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
    ...bodyNode.children.map((node) => projectDocumentNode(node, createEventHandlers)),
    bootstrapScript
  );

  return createElement('html', htmlNode.props, projectDocumentNode(headNode, createEventHandlers), body);
};

/**
 * Projects a single Host Tree node into a React node without document-specific
 * event metadata.
 *
 * @param node The node to project.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @returns The corresponding React node.
 */
export const projectHostNodeSnapshot = (
  node: HostNodeSnapshot,
  createEventHandlers?: HostNodeEventHandlerFactory
): ReactNode => projectNode(node, createEventHandlers, false);

/**
 * Projects a node as part of a complete document.
 *
 * The node identifier is included for elements with remote event bindings,
 * even when no event-handler factory is provided during server rendering.
 *
 * @param node The node to project.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @returns The corresponding React node.
 */
const projectDocumentNode = (node: HostNodeSnapshot, createEventHandlers?: HostNodeEventHandlerFactory): ReactNode =>
  projectNode(node, createEventHandlers, true);

/**
 * Projects a Host Tree node with optional document-specific metadata.
 *
 * Client components are represented by their server-rendered children until
 * the browser-side client component loader is installed.
 *
 * @param node The node to project.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @param includeNodeId Whether to add the framework node identifier.
 * @returns The corresponding React node.
 */
const projectNode = (
  node: HostNodeSnapshot,
  createEventHandlers: HostNodeEventHandlerFactory | undefined,
  includeNodeId: boolean
): ReactNode => {
  if (node.type === 'text') {
    return node.value;
  }

  if (node.type === 'client-component') {
    return createElement(
      Fragment,
      { key: node.id },
      ...node.children.map((child) => projectNode(child, createEventHandlers, includeNodeId))
    );
  }

  const eventProps =
    includeNodeId && node.events.length > 0
      ? {
          'data-rlv-node-id': node.id,
          ...createEventHandlers?.(node),
        }
      : {};

  const props = {
    ...node.props,
    ...eventProps,
    key: node.id,
  };

  return createElement(
    node.tagName,
    props,
    ...node.children.map((child) => projectNode(child, createEventHandlers, includeNodeId))
  );
};

/**
 * Checks whether a snapshot node is an element.
 *
 * @param node The node to inspect.
 * @returns Whether the node is an element.
 */
const isElementNode = (node: HostNodeSnapshot | undefined): node is ElementNodeSnapshot =>
  node !== undefined && node.type === 'element';
