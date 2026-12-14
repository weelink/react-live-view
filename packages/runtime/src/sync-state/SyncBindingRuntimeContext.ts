import { createContext } from 'react';

import type { SyncBindingCommit, SyncBindingRole } from './SyncBinding.js';
import type { SyncBindingRegistryService } from './SyncBindingRegistry.js';

/**
 * Runtime services available to synchronized state hooks.
 *
 * @internal
 */
export interface SyncBindingRuntimeContextValue {
  /** Whether this runtime owns the authoritative state. */
  readonly role: SyncBindingRole;

  /** The registry owned by the current runtime Session. */
  readonly registry: SyncBindingRegistryService;

  /** Receives state changes after React has committed them. */
  readonly onCommit?: (commit: SyncBindingCommit<unknown>) => void;

  /** Reports errors encountered during synchronization lifecycle work. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Provides the runtime synchronization services to React components.
 *
 * @internal
 */
export const SyncBindingRuntimeContext = createContext<SyncBindingRuntimeContextValue | undefined>(undefined);
