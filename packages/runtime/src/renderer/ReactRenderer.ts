import { createElement, type ReactNode } from 'react';
import ReactReconciler from 'react-reconciler';
import type { RemoteEventPayload } from '../protocol/RemoteEventSchema.js';
import type { SyncBindingCommit } from '../sync-state/SyncBinding.js';
import type { SyncBindingRegistryService } from '../sync-state/SyncBindingRegistry.js';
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

/**
 * Options accepted when creating a React renderer.
 */
export interface ReactRendererOptions {
  /**
   * Called after React has completed a commit and the Host Tree is updated.
   */
  readonly onCommit?: (tree: HostTree) => void;

  /**
   * Called when React reports an uncaught or recoverable renderer error.
   */
  readonly onError?: (error: unknown) => void;

  /** The Session-owned registry for synchronized state bindings. */
  readonly syncBindingRegistry?: SyncBindingRegistryService;

  /** Receives synchronized state changes after a successful React commit. */
  readonly onSyncStateCommit?: (commit: SyncBindingCommit<unknown>) => void;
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
   * The binding identifier has the form `${nodeId}:${propName}`. The handler
   * is resolved from the committed Host Tree at dispatch time, so rerenders
   * automatically use the latest committed handler.
   *
   * @param bindingId The remote event binding identifier.
   * @param event The serializable remote event payload.
   * @returns Whether a handler was invoked and its return value, or a reason
   * why dispatch was ignored.
   */
  dispatchEvent(bindingId: string, event: RemoteEventPayload): EventDispatchResult;

  /**
   * Unmounts the React root and removes its committed Host Tree nodes.
   */
  unmount(): void;

  /**
   * Returns the committed Host Tree owned by this renderer.
   *
   * @returns The renderer's Host Tree.
   */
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
 * Host node IDs are generated as UUIDs and do not contain colons. The final
 * colon therefore separates the node ID from the React prop name.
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
 * The renderer uses a concurrent React root and exposes synchronous
 * render operations for deterministic initial development and testing.
 *
 * @param options Optional commit and error callbacks.
 * @returns A new React renderer.
 */
export const createReactRenderer = (options: ReactRendererOptions = {}): ReactRenderer => {
  const tree = makeHostTree();

  const container: HostContainer = makeHostContainer(tree, options.onCommit);

  const reconciler: Reconciler = ReactReconciler(createReactHostConfig());

  // Register this custom renderer with React DevTools and Fast Refresh.
  reconciler.injectIntoDevTools();

  const root = reconciler.createContainer(
    container,
    reactRootTag,
    null,
    false,
    null,
    'react-live-view-',
    (error) => {
      options.onError?.(error);
    },
    (error) => {
      options.onError?.(error);
    },
    (error) => {
      options.onError?.(error);
    },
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
          onError: options.onError,
        };

  const render = (element: ReactNode): void => {
    const renderedElement =
      syncBindingRuntime === undefined
        ? element
        : createElement(SyncBindingRuntimeContext.Provider, { value: syncBindingRuntime }, element);

    reconciler.updateContainerSync(renderedElement, root, null, null);
    reconciler.flushSyncWork();
  };

  const dispatchEvent = (bindingId: string, event: RemoteEventPayload): EventDispatchResult => {
    const binding = parseEventBindingId(bindingId);

    if (binding === undefined) {
      return {
        dispatched: false,
        reason: 'invalid-binding',
      };
    }

    const node = getNode(tree, binding.nodeId);

    if (node === undefined || node.kind !== 'element') {
      return {
        dispatched: false,
        reason: 'missing-node',
      };
    }

    if (node.events[binding.propName] === undefined || typeof node.events[binding.propName] !== 'function') {
      return {
        dispatched: false,
        reason: 'missing-handler',
      };
    }

    if (
      event.type !== expectedEventTypeByPropName[binding.propName] ||
      event.currentTarget.nodeId !== binding.nodeId ||
      event.currentTarget.tagName.toLowerCase() !== node.tagName.toLowerCase()
    ) {
      return {
        dispatched: false,
        reason: 'invalid-event',
      };
    }

    const handler = node.events[binding.propName] as (event: RemoteEventPayload) => unknown;

    return {
      dispatched: true,
      result: reconciler.flushSyncFromReconciler(() => handler(event)),
    };
  };

  const unmount = (): void => {
    reconciler.updateContainerSync(null, root, null, null);
    reconciler.flushSyncWork();
  };

  return {
    render,
    dispatchEvent,
    unmount,
    getHostTree: () => tree,
  };
};
