import { type ReactNode, useSyncExternalStore } from 'react';

import type { HostTreeSnapshot } from '../protocol/HostTreeSchema.js';
import { projectHostTreeDocument } from '../renderer/HostTreeProjection.js';
import type { HostTreeStore } from './HostTreeStore.js';

/**
 * Properties accepted by the Host Tree React projection.
 */
export interface HostTreeViewProps {
  /** The browser-side Host Tree store. */
  readonly store: HostTreeStore;

  /**
   * The original snapshot from the HTTP bootstrap payload.
   *
   * React uses this snapshot while hydrating the server-rendered document.
   * After hydration, it reads the current snapshot from the store.
   */
  readonly serverSnapshot: HostTreeSnapshot;

  /**
   * The original serialized bootstrap payload.
   *
   * This content is kept unchanged during Host Tree updates because the
   * bootstrap script is framework-owned document infrastructure, not a
   * mutable Host Tree node.
   */
  readonly bootstrapScriptContent: string;
}

/**
 * React projection of the current browser-side Host Tree.
 *
 * The component subscribes to the HostTreeStore through
 * `useSyncExternalStore`. React DOM remains the sole owner of DOM mutations.
 *
 * During hydration, React uses the original bootstrap snapshot. Once
 * hydration completes, subsequent renders use the latest store snapshot.
 *
 * @param props The store and initial document bootstrap data.
 * @returns The projected complete HTML document.
 */
export const HostTreeView = ({ store, serverSnapshot, bootstrapScriptContent }: HostTreeViewProps): ReactNode => {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, () => serverSnapshot);

  return projectHostTreeDocument(snapshot, bootstrapScriptContent);
};
