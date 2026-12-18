import { createElement, type ReactNode, useCallback, useMemo, useSyncExternalStore } from 'react';

import type { HostTreeSnapshot, SerializableValue } from '../protocol/HostTreeSchema.js';
import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import {
  type ClientComponentResolver,
  projectHostTreeDocument,
} from '../renderer/HostTreeProjection.js';
import type { SyncBindingCommit } from '../sync-state/SyncBinding.js';
import type { SyncBindingId } from '../sync-state/SyncBindingId.js';
import type { SyncBindingRegistryService } from '../sync-state/SyncBindingRegistry.js';
import type { SyncBindingRegistration } from '../sync-state/SyncBindingRuntimeContext.js';
import { SyncBindingRuntimeContext } from '../sync-state/SyncBindingRuntimeContext.js';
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

  /** Invokes a server capability granted to a projected Client Component. */
  readonly onServerCall?: (
    nodeId: string,
    method: string,
    args: readonly SerializableValue[]
  ) => Promise<SerializableValue>;

  /**
   * Resolves stable client component identifiers.
   *
   * When omitted, the runtime uses its development module loader.
   */
  readonly clientComponentResolver?: ClientComponentResolver;

  /** The browser Session's synchronized state binding registry. */
  readonly syncBindingRegistry: SyncBindingRegistryService;

  /** Reports errors encountered while releasing synchronized bindings. */
  readonly onSyncBindingError?: (error: unknown) => void;

  /** Receives synchronized state changes after a successful React commit. */
  readonly onSyncStateCommit?: (commit: SyncBindingCommit<unknown>) => void;

  /** Receives a newly activated browser-owned binding. */
  readonly onSyncBindingRegister?: (registration: SyncBindingRegistration) => void;

  /** Receives an unmounted browser-owned binding identity. */
  readonly onSyncBindingUnregister?: (id: SyncBindingId) => void;
}

/**
 * React projection of the current browser-side Host Tree.
 *
 * React DOM remains the sole owner of DOM mutations. The component subscribes
 * to the HostTreeStore and provides the browser Session's synchronization
 * runtime to projected client components.
 *
 * @param props The store, bootstrap data, event transport, and runtime services.
 * @returns The projected complete HTML document.
 */
export const HostTreeView = ({
  store,
  serverSnapshot,
  bootstrapScriptContent,
  onEvent,
  onServerCall,
  clientComponentResolver,
  syncBindingRegistry,
  onSyncBindingError,
  onSyncStateCommit,
  onSyncBindingRegister,
  onSyncBindingUnregister,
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

  const createServerMethods = useCallback(
    (node: (typeof snapshot.root)[number] & { readonly type: 'client-component' }) =>
      Object.fromEntries(
        (node.serverMethods ?? []).map((method) => [
          method,
          (...args: readonly SerializableValue[]) => {
            if (onServerCall === undefined) {
              return Promise.reject(new Error('Server capability calls are not available in this browser runtime.'));
            }

            return onServerCall(node.id, method, args);
          },
        ])
      ),
    [onServerCall]
  );

  const runtimeValue = useMemo(
    () => ({
      role: 'replica' as const,
      registry: syncBindingRegistry,
      onCommit: onSyncStateCommit,
      onRegister: onSyncBindingRegister,
      onUnregister: onSyncBindingUnregister,
      onError: onSyncBindingError,
    }),
    [syncBindingRegistry, onSyncStateCommit, onSyncBindingRegister, onSyncBindingUnregister, onSyncBindingError]
  );

  const document = projectHostTreeDocument(
    snapshot,
    bootstrapScriptContent,
    createEventHandlers,
    clientComponentResolver,
    createServerMethods
  );

  return createElement(
    SyncBindingRuntimeContext.Provider,
    {
      value: runtimeValue,
    },
    document
  );
};
