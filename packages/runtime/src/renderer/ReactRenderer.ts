import type { ReactNode } from 'react';
import ReactReconciler from 'react-reconciler';
import type { HostChildInstance, HostContainer, HostElementInstance, HostTextInstance } from './HostInstance.js';
import { makeHostContainer } from './HostInstance.js';
import type { HostTree } from './HostTree.js';
import { makeHostTree } from './HostTree.js';
import { createReactHostConfig, reactRootTag } from './ReactHostConfig.js';

type Reconciler = ReactReconciler.Reconciler<
  HostContainer,
  HostElementInstance,
  HostTextInstance,
  never,
  never,
  HostChildInstance,
  never
>;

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

  const render = (element: ReactNode): void => {
    reconciler.updateContainerSync(element, root, null, null);
    reconciler.flushSyncWork();
  };

  const unmount = (): void => {
    reconciler.updateContainerSync(null, root, null, null);
    reconciler.flushSyncWork();
  };

  return {
    render,
    unmount,
    getHostTree: () => tree,
  };
};
