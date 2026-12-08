import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import { PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { projectHostNodeSnapshot } from '../renderer/HostTreeProjection.js';
import type { ElementNodeSnapshot, HostNodeSnapshot, HostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';

/**
 * Protocol version used by the initial document bootstrap payload.
 *
 * This aliases the shared client-server protocol version.
 */
export const DOCUMENT_PROTOCOL_VERSION = PROTOCOL_VERSION;

/**
 * Data embedded in the initial HTML document for browser initialization.
 */
export interface BootstrapPayload {
  /** The protocol version used to encode this payload. */
  readonly protocolVersion: number;

  /** The Session the browser must connect to. */
  readonly sessionId: string;

  /** The committed server Host Tree. */
  readonly hostTree: HostTreeSnapshot;
}

/**
 * Error raised when an application does not render a valid HTML document.
 */
export class DocumentStructureError extends Error {
  /**
   * Creates a document structure error.
   *
   * @param message Description of the invalid document structure.
   */
  constructor(message: string) {
    super(message);
    this.name = 'DocumentStructureError';
  }
}

/**
 * Serializes bootstrap data for safe inclusion in an application/json script.
 *
 * Characters that could affect HTML parsing are escaped even though the
 * payload is JSON rather than executable JavaScript.
 *
 * @param payload The bootstrap payload.
 * @returns JSON text safe to embed in an HTML script element.
 */
export const serializeBootstrapPayload = (payload: BootstrapPayload): string =>
  JSON.stringify(payload).replace(/[<>&\u2028\u2029]/g, (character) => {
    switch (character) {
      case '<':
        return '\\u003c';
      case '>':
        return '\\u003e';
      case '&':
        return '\\u0026';
      case '\u2028':
        return '\\u2028';
      case '\u2029':
        return '\\u2029';
      default:
        return character;
    }
  });

/**
 * Renders a complete HTML document from a committed Host Tree snapshot.
 *
 * The framework appends its bootstrap script to the end of the application's
 * body. The script is not part of the application Host Tree.
 *
 * @param snapshot The committed application Host Tree snapshot.
 * @param sessionId The Session identifier embedded in the bootstrap payload.
 * @returns A complete HTML document including its doctype.
 * @throws DocumentStructureError If the snapshot is not a valid document.
 */
export const renderDocument = (snapshot: HostTreeSnapshot, sessionId: string): string => {
  const [htmlNode] = snapshot.root;

  if (snapshot.root.length !== 1 || !isElementNode(htmlNode) || htmlNode.tagName !== 'html') {
    throw new DocumentStructureError('The application must render exactly one root <html> element.');
  }

  const [headNode, bodyNode] = htmlNode.children;

  if (
    htmlNode.children.length !== 2 ||
    !isElementNode(headNode) ||
    headNode.tagName !== 'head' ||
    !isElementNode(bodyNode) ||
    bodyNode.tagName !== 'body'
  ) {
    throw new DocumentStructureError(
      'The root <html> element must contain exactly one <head> followed by exactly one <body>.'
    );
  }

  if (containsBootstrapElement(snapshot.root)) {
    throw new DocumentStructureError('The application must not render an element with id "rlv-bootstrap".');
  }

  const payload: BootstrapPayload = {
    protocolVersion: DOCUMENT_PROTOCOL_VERSION,
    sessionId,
    hostTree: snapshot,
  };

  const bootstrapScript = createElement(
    'script',
    {
      id: 'rlv-bootstrap',
      type: 'application/json',
    },
    serializeBootstrapPayload(payload)
  );

  const body = createElement(
    'body',
    bodyNode.props,
    ...bodyNode.children.map(projectHostNodeSnapshot),
    bootstrapScript
  );

  const document = createElement('html', htmlNode.props, projectHostNodeSnapshot(headNode), body);

  return `<!DOCTYPE html>${renderToString(document)}`;
};

/**
 * Checks whether a snapshot node is an element.
 *
 * @param node The snapshot node to inspect.
 * @returns Whether the node is an element.
 */
const isElementNode = (node: HostNodeSnapshot | undefined): node is ElementNodeSnapshot =>
  node !== undefined && node.type === 'element';

/**
 * Checks whether the application already uses the reserved bootstrap ID.
 *
 * @param nodes The nodes to inspect.
 * @returns Whether an element uses the reserved ID.
 */
const containsBootstrapElement = (nodes: readonly HostNodeSnapshot[]): boolean =>
  nodes.some(
    (node) => node.type === 'element' && (node.props.id === 'rlv-bootstrap' || containsBootstrapElement(node.children))
  );
