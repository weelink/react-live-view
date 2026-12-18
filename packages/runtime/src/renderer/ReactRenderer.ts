import { createElement, type ReactNode } from 'react';
import ReactReconciler from 'react-reconciler';
import type { RemoteEventPayload } from '../protocol/RemoteEventSchema.js';
import { CLIENT_COMPONENT_TAG } from '../internal/ClientComponentReference.js';
import { LocationStoreContext, NavigationCommandContext } from '../navigation/LocationContext.js';
import type { LocationStore } from '../navigation/LocationStore.js';
import type { ReducerBindingRegistryService } from '../sync-reducer/ReducerBindingRegistry.js';
import { SyncReducerRuntimeContext } from '../sync-reducer/SyncReducerRuntimeContext.js';
import type { SyncBindingCommit } from '../sync-state/SyncBinding.js';
import type { SyncBindingId } from '../sync-state/SyncBindingId.js';
import type { SyncBindingRegistryService } from '../sync-state/SyncBindingRegistry.js';
import type { SyncBindingRegistration } from '../sync-state/SyncBindingRuntimeContext.js';
import { SyncBindingRuntimeContext } from '../sync-state/SyncBindingRuntimeContext.js';
import type { HostChildInstance, HostContainer, HostElementInstance, HostTextInstance } from './HostInstance.js';
import { makeHostContainer } from './HostInstance.js';
import type { HostNodeId } from './HostNode.js';
import type { HostTree } from './HostTree.js';
import { getNode, makeHostTree } from './HostTree.js';
import { createReactHostConfig, reactRootTag } from './ReactHostConfig.js';

type Reconciler = ReactReconciler.Reconciler<
  HostContainer,
  HostElementInstance,
  HostTextInstance,
  never,
  never,
  HostChildInstance
>;

/** The result of dispatching a remote event to the server renderer. */
export type EventDispatchResult =
  | {
      readonly dispatched: true;
      readonly result: unknown;
    }
  | {
      readonly dispatched: false;
      readonly reason: 'invalid-binding' | 'missing-node' | 'missing-handler' | 'invalid-event';
    };

/** Result of resolving an explicit Client Component server capability. */
export type ServerCallDispatchResult =
  | { readonly dispatched: true; readonly result: unknown }
  | { readonly dispatched: false; readonly reason: 'missing-node' | 'missing-method' };

/**
 * Options accepted when creating a React renderer.
 */
export interface ReactRendererOptions {
  /** Called after React has completed a commit and the Host Tree is updated. */
  readonly onCommit?: (tree: HostTree) => void;

  /** Called when React reports an uncaught or recoverable renderer error. */
  readonly onError?: (error: unknown) => void;

  /** The Session-owned registry for synchronized state bindings. */
  readonly syncBindingRegistry?: SyncBindingRegistryService;

  /** The Session-owned registry for browser-scoped reducer bindings. */
  readonly reducerBindingRegistry?: ReducerBindingRegistryService;

  /** The application-owned registry for user-scoped reducer bindings. */
  readonly userReducerBindingRegistry?: ReducerBindingRegistryService;

  /** The application-owned registry for application-scoped reducer bindings. */
  readonly applicationReducerBindingRegistry?: ReducerBindingRegistryService;

  /** The trusted authenticated user identity associated with this Session. */
  readonly userId?: string | null;

  /** The Session-owned browser location store. */
  readonly locationStore?: LocationStore;

  /** Sends a navigation command to the browser attached to this Session. */
  readonly onNavigate?: (to: string, replace?: boolean) => void;

  /** Receives synchronized state changes after a successful React commit. */
  readonly onSyncStateCommit?: (commit: SyncBindingCommit<unknown>) => void;

  /** Receives a newly activated server-owned binding. */
  readonly onSyncBindingRegister?: (registration: SyncBindingRegistration) => void;

  /** Receives a server-owned binding when its React hook is unmounted. */
  readonly onSyncBindingUnregister?: (id: SyncBindingId) => void;
}

/**
 * A persistent React renderer backed by a committed Host Tree.
 */
export interface ReactRenderer {
  /**
   * Renders a React node into this renderer's persistent root.
   *
   * @param element The React element tree to render.
   */
  render(element: ReactNode): void;

  /**
   * Dispatches a remote browser event to the current handler on a Host Tree node.
   *
   * @param bindingId The remote event binding identifier.
   * @param event The serializable remote event payload.
   * @returns Whether a handler was invoked and its return value, or a reason
   * why dispatch was ignored.
   */
  dispatchEvent(bindingId: string, event: RemoteEventPayload): EventDispatchResult;

  /** Invokes a server capability retained by the current Client Component Host Tree node. */
  dispatchServerCall(nodeId: string, method: string, args: readonly unknown[]): ServerCallDispatchResult;

  /** Checks whether a capability is still committed on its originating node. */
  hasServerMethod(nodeId: string, method: string): boolean;

  /** Unmounts the React root and removes its committed Host Tree nodes. */
  unmount(): void;

  /** Returns the committed Host Tree owned by this renderer. */
  getHostTree(): HostTree;
}

const expectedEventTypeByPropName = {
  onClick: 'click',
  onInput: 'input',
  onChange: 'change',
  onSubmit: 'submit',
  onKeyDown: 'keydown',
  onKeyUp: 'keyup',
} as const;

/**
 * Resolves a binding identifier into its Host Tree node identifier and
 * React event prop name.
 *
 * @param bindingId The event binding identifier.
 * @returns The parsed binding or undefined if the identifier is malformed.
 */
const parseEventBindingId = (
  bindingId: string
): { readonly nodeId: HostNodeId; readonly propName: keyof typeof expectedEventTypeByPropName } | undefined => {
  const separatorIndex = bindingId.lastIndexOf(':');

  if (separatorIndex <= 0 || separatorIndex === bindingId.length - 1) {
    return undefined;
  }

  const nodeId = bindingId.slice(0, separatorIndex) as HostNodeId;
  const propName = bindingId.slice(separatorIndex + 1);

  if (!Object.hasOwn(expectedEventTypeByPropName, propName)) {
    return undefined;
  }

  return {
    nodeId,
    propName: propName as keyof typeof expectedEventTypeByPropName,
  };
};

/**
 * Creates a persistent React renderer backed by the custom Host Config.
 *
 * @param options Optional commit, synchronization, and error callbacks.
 * @returns A new React renderer.
 */
export const createReactRenderer = (options: ReactRendererOptions = {}): ReactRenderer => {
  const tree = makeHostTree();
  const container: HostContainer = makeHostContainer(tree, options.onCommit);
  const reconciler: Reconciler = ReactReconciler(createReactHostConfig());

  reconciler.injectIntoDevTools();

  const root = reconciler.createContainer(
    container,
    reactRootTag,
    null,
    false,
    null,
    'react-live-view-',
    (error) => options.onError?.(error),
    (error) => options.onError?.(error),
    (error) => options.onError?.(error),
    () => undefined,
    null
  );

  const syncBindingRuntime =
    options.syncBindingRegistry === undefined
      ? undefined
      : {
          role: 'owner' as const,
          registry: options.syncBindingRegistry,
          onCommit: options.onSyncStateCommit,
          onRegister: options.onSyncBindingRegister,
          onUnregister: options.onSyncBindingUnregister,
          onError: options.onError,
        };

  const reducerBindingRuntime =
    options.reducerBindingRegistry === undefined
      ? undefined
      : {
          registry: options.reducerBindingRegistry,
          userRegistry: options.userReducerBindingRegistry,
          applicationRegistry: options.applicationReducerBindingRegistry,
          userId: options.userId,
        };

  const render = (element: ReactNode): void => {
    let renderedElement = element;

    if (options.locationStore !== undefined) {
      renderedElement = createElement(LocationStoreContext.Provider, { value: options.locationStore }, renderedElement);
    }

    if (options.onNavigate !== undefined) {
      renderedElement = createElement(NavigationCommandContext.Provider, { value: options.onNavigate }, renderedElement);
    }

    if (syncBindingRuntime !== undefined) {
      renderedElement = createElement(
        SyncBindingRuntimeContext.Provider,
        { value: syncBindingRuntime },
        renderedElement
      );
    }

    if (reducerBindingRuntime !== undefined) {
      renderedElement = createElement(
        SyncReducerRuntimeContext.Provider,
        { value: reducerBindingRuntime },
        renderedElement
      );
    }

    reconciler.updateContainerSync(renderedElement, root, null, null);
    reconciler.flushSyncWork();
  };

  const dispatchEvent = (bindingId: string, event: RemoteEventPayload): EventDispatchResult => {
    const binding = parseEventBindingId(bindingId);

    if (binding === undefined) {
      return { dispatched: false, reason: 'invalid-binding' };
    }

    const node = getNode(tree, binding.nodeId);

    if (node === undefined || node.kind !== 'element') {
      return { dispatched: false, reason: 'missing-node' };
    }

    if (node.events[binding.propName] === undefined || typeof node.events[binding.propName] !== 'function') {
      return { dispatched: false, reason: 'missing-handler' };
    }

    if (
      event.type !== expectedEventTypeByPropName[binding.propName] ||
      event.currentTarget.nodeId !== binding.nodeId ||
      event.currentTarget.tagName.toLowerCase() !== node.tagName.toLowerCase()
    ) {
      return { dispatched: false, reason: 'invalid-event' };
    }

    const handler = node.events[binding.propName] as (event: RemoteEventPayload) => unknown;

    return {
      dispatched: true,
      result: reconciler.flushSyncFromReconciler(() => handler(event)),
    };
  };

  const dispatchServerCall = (
    nodeId: string,
    method: string,
    args: readonly unknown[]
  ): ServerCallDispatchResult => {
    const node = getNode(tree, nodeId as HostNodeId);

    if (node === undefined || node.kind !== 'element' || node.tagName !== CLIENT_COMPONENT_TAG) {
      return { dispatched: false, reason: 'missing-node' };
    }

    const serverMethods = node.serverMethods;

    if (serverMethods === undefined || !Object.hasOwn(serverMethods, method)) {
      return { dispatched: false, reason: 'missing-method' };
    }

    const handler = serverMethods[method];

    if (typeof handler !== 'function') {
      return { dispatched: false, reason: 'missing-method' };
    }

    return {
      dispatched: true,
      result: reconciler.flushSyncFromReconciler(() => handler(...args)),
    };
  };

  const hasServerMethod = (nodeId: string, method: string): boolean => {
    const node = getNode(tree, nodeId as HostNodeId);

    return (
      node !== undefined &&
      node.kind === 'element' &&
      node.tagName === CLIENT_COMPONENT_TAG &&
      node.serverMethods !== undefined &&
      Object.hasOwn(node.serverMethods, method) &&
      typeof node.serverMethods[method] === 'function'
    );
  };

  const unmount = (): void => {
    reconciler.updateContainerSync(null, root, null, null);
    reconciler.flushSyncWork();
  };

  return {
    render,
    dispatchEvent,
    dispatchServerCall,
    hasServerMethod,
    unmount,
    getHostTree: () => tree,
  };
};
