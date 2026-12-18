import { type ComponentType, createElement, Fragment, type ReactNode, useEffect, useState } from 'react';
import type {
  ClientComponentNodeSnapshot,
  ElementNodeSnapshot,
  HostNodeSnapshot,
  HostTreeSnapshot,
  SerializableValue,
} from './HostTreeSnapshot.js';
/**
 * Creates browser event-handler props for one Host Tree element.
 */
export type HostNodeEventHandlerFactory = (node: ElementNodeSnapshot) => Readonly<Record<string, unknown>>;

/**
 * Resolves a stable client component identifier to its React component.
 *
 * The Vite integration can provide a resolver backed by its generated
 * production component registry. When omitted, the runtime uses its
 * development module loader.
 *
 * @param componentId The stable client component identifier.
 * @returns The resolved React component.
 */
export type ClientComponentResolver = (componentId: string) => Promise<ComponentType<Record<string, unknown>>>;

/** Creates callable browser proxies for the capabilities granted to one Client Component. */
export type ClientComponentServerMethodFactory = (
  node: ClientComponentNodeSnapshot
) => Readonly<Record<string, (...args: readonly SerializableValue[]) => Promise<SerializableValue>>>;

type ClientComponentType = ComponentType<Record<string, unknown>>;

interface ClientComponentProjectionProps {
  readonly node: Extract<HostNodeSnapshot, { readonly type: 'client-component' }>;
  readonly createEventHandlers?: HostNodeEventHandlerFactory;
  readonly clientComponentResolver?: ClientComponentResolver;
  readonly createServerMethods?: ClientComponentServerMethodFactory;
  readonly includeNodeId: boolean;
}

interface LoadedClientComponent {
  readonly componentId: string;
  readonly component: ClientComponentType;
}

/**
 * Projects a Host Tree snapshot into a React element tree.
 *
 * This projection contains host elements, text, client components, and
 * Fragments. It does not add browser event handlers or framework-specific
 * DOM attributes.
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
 * @param clientComponentResolver Optional resolver for client component modules.
 * @returns The complete React document tree.
 */
export const projectHostTreeDocument = (
  snapshot: HostTreeSnapshot,
  bootstrapScriptContent: string,
  createEventHandlers?: HostNodeEventHandlerFactory,
  clientComponentResolver?: ClientComponentResolver,
  createServerMethods?: ClientComponentServerMethodFactory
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
    ...bodyNode.children.map((node) =>
      projectDocumentNode(node, createEventHandlers, clientComponentResolver, createServerMethods)
    ),
    bootstrapScript
  );

  return createElement(
    'html',
    htmlNode.props,
    projectDocumentNode(headNode, createEventHandlers, clientComponentResolver, createServerMethods),
    body
  );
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
): ReactNode => projectNode(node, createEventHandlers, undefined, undefined, false);

/**
 * Projects a node as part of a complete document.
 *
 * The node identifier is included for elements with remote event bindings,
 * even when no event-handler factory is provided during server rendering.
 *
 * @param node The node to project.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @param clientComponentResolver Optional resolver for client component modules.
 * @returns The corresponding React node.
 */
const projectDocumentNode = (
  node: HostNodeSnapshot,
  createEventHandlers?: HostNodeEventHandlerFactory,
  clientComponentResolver?: ClientComponentResolver,
  createServerMethods?: ClientComponentServerMethodFactory
): ReactNode => projectNode(node, createEventHandlers, clientComponentResolver, createServerMethods, true);

/**
 * Projects a Host Tree node with optional document-specific metadata.
 *
 * @param node The node to project.
 * @param createEventHandlers Optional factory for browser event handlers.
 * @param clientComponentResolver Optional resolver for client component modules.
 * @param includeNodeId Whether to add the framework node identifier.
 * @returns The corresponding React node.
 */
const projectNode = (
  node: HostNodeSnapshot,
  createEventHandlers: HostNodeEventHandlerFactory | undefined,
  clientComponentResolver: ClientComponentResolver | undefined,
  createServerMethods: ClientComponentServerMethodFactory | undefined,
  includeNodeId: boolean
): ReactNode => {
  if (node.type === 'text') {
    return node.value;
  }

  if (node.type === 'client-component') {
    return createElement(ClientComponentProjection, {
      key: node.id,
      node,
      createEventHandlers,
      clientComponentResolver,
      createServerMethods,
      includeNodeId,
    });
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
    ...node.children.map((child) =>
      projectNode(child, createEventHandlers, clientComponentResolver, createServerMethods, includeNodeId)
    )
  );
};

/**
 * Loads and renders a client component after the initial server projection
 * has been hydrated.
 *
 * Until the module is loaded, the server-rendered children remain visible.
 * This keeps the initial browser render consistent with the server HTML.
 *
 * @param props The client component snapshot and projection options.
 * @returns The loaded client component or its server-rendered children.
 */
const ClientComponentProjection = ({
  node,
  createEventHandlers,
  clientComponentResolver,
  createServerMethods,
  includeNodeId,
}: ClientComponentProjectionProps): ReactNode => {
  const [loaded, setLoaded] = useState<LoadedClientComponent>();

  useEffect(() => {
    let cancelled = false;

    setLoaded(undefined);

    const resolveComponent = clientComponentResolver ?? loadClientComponent;

    void resolveComponent(node.componentId)
      .then((component) => {
        if (!cancelled) {
          setLoaded({
            componentId: node.componentId,
            component,
          });
        }
      })
      .catch((error: unknown) => {
        console.error(`[react-live-view] Failed to load client component "${node.componentId}".`, error);
      });

    return () => {
      cancelled = true;
    };
  }, [node.componentId, clientComponentResolver]);

  const children = node.children.map((child) =>
    projectNode(child, createEventHandlers, clientComponentResolver, createServerMethods, includeNodeId)
  );

  if (loaded?.componentId !== node.componentId) {
    return createElement(Fragment, null, ...children);
  }

  const server = createServerMethods?.(node) ?? {};
  const component = createElement(
    loaded.component,
    {
      ...node.props,
      server,
    },
    createElement(Fragment, null, ...children)
  );

  return component;
};

/**
 * Loads a component export from a stable client component identifier.
 *
 * The identifier consists of the `rlv-client:` prefix, a project-relative
 * module path, and the exported component name. Development currently
 * resolves the path through Vite's module server. Production resolution
 * can use the same identifier as a key in its generated manifest.
 *
 * @param componentId The stable module identifier and export name.
 * @returns The resolved React component.
 */
const loadClientComponent = async (componentId: string): Promise<ClientComponentType> => {
  const prefix = 'rlv-client:';

  if (!componentId.startsWith(prefix)) {
    throw new Error(`Invalid client component identifier "${componentId}".`);
  }

  const identifier = componentId.slice(prefix.length);
  const separator = identifier.lastIndexOf('#');

  if (separator <= 0 || separator === identifier.length - 1) {
    throw new Error(`Invalid client component identifier "${componentId}".`);
  }

  const modulePath = identifier.slice(0, separator);
  const exportName = identifier.slice(separator + 1);

  if (modulePath.startsWith('/') || modulePath.split('/').includes('..')) {
    throw new Error(`Invalid client component module path "${modulePath}".`);
  }

  const moduleUrl = `/${modulePath}`;
  const loadedModule = (await import(/* @vite-ignore */ moduleUrl)) as Record<string, unknown>;
  const component = loadedModule[exportName];

  if (!isClientComponentType(component)) {
    throw new Error(`Export "${exportName}" in "${moduleUrl}" is not a React component.`);
  }

  return component;
};

/**
 * Checks whether a module export is a React component type.
 *
 * @param value The value to inspect.
 * @returns Whether the value can be rendered as a React component.
 */
const isClientComponentType = (value: unknown): value is ClientComponentType => {
  if (typeof value === 'function') {
    return true;
  }

  return typeof value === 'object' && value !== null && '$$typeof' in value && typeof value.$$typeof === 'symbol';
};

/**
 * Checks whether a snapshot node is an element.
 *
 * @param node The node to inspect.
 * @returns Whether the node is an element.
 */
const isElementNode = (node: HostNodeSnapshot | undefined): node is ElementNodeSnapshot =>
  node !== undefined && node.type === 'element';
