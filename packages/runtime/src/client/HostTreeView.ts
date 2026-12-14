import { type ReactNode, useCallback, useSyncExternalStore } from 'react';

import type { HostTreeSnapshot } from '../protocol/HostTreeSchema.js';
import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { type ClientComponentResolver, projectHostTreeDocument } from '../renderer/HostTreeProjection.js';
import type { HostTreeStore } from './HostTreeStore.js';
import { createRemoteEventHandler } from './RemoteEventAdapter.js';

/**
 * Properties accepted by the Host Tree React projection.
 */
export interface HostTreeViewProps {
  /** The browser-side Host Tree store. */
  readonly store: HostTreeStore;

  /** The original snapshot from the HTTP bootstrap payload. */
  readonly serverSnapshot: HostTreeSnapshot;

  /** The original serialized bootstrap payload. */
  readonly bootstrapScriptContent: string;

  /** Sends browser events to the server runtime. */
  readonly onEvent: (message: ClientEventMessage) => void;

  /**
   * Resolves stable client component identifiers.
   *
   * When omitted, the runtime uses its development module loader.
   */
  readonly clientComponentResolver?: ClientComponentResolver;
}

/**
 * React projection of the current browser-side Host Tree.
 *
 * React DOM remains the sole owner of DOM mutations. The component subscribes
 * to the HostTreeStore and installs remote event handlers on projected nodes.
 *
 * @param props The store, bootstrap data, event transport, and optional component resolver.
 * @returns The projected complete HTML document.
 */
export const HostTreeView = ({
  store,
  serverSnapshot,
  bootstrapScriptContent,
  onEvent,
  clientComponentResolver,
}: HostTreeViewProps): ReactNode => {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, () => serverSnapshot);

  const createEventHandlers = useCallback(
    (node: (typeof snapshot.root)[number] & { readonly type: 'element' }) =>
      Object.fromEntries(
        node.events.map((binding) => [
          binding.propName,
          createRemoteEventHandler(binding.id, binding.propName, onEvent),
        ])
      ),
    [onEvent]
  );

  return projectHostTreeDocument(snapshot, bootstrapScriptContent, createEventHandlers, clientComponentResolver);
};
