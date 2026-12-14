import { createContext } from 'react';

import type { SyncBindingCommit, SyncBindingRole, SyncBindingSnapshot } from './SyncBinding.js';
import type { SyncBindingId } from './SyncBindingId.js';
import type { SyncBindingRegistryService } from './SyncBindingRegistry.js';

/**
 * Initial registration data for a synchronized state binding.
 */
export interface SyncBindingRegistration {
  /** The stable identity of the binding. */
  readonly id: SyncBindingId;

  /** The role of the runtime registering the binding. */
  readonly role: SyncBindingRole;

  /** The current binding snapshot. */
  readonly snapshot: SyncBindingSnapshot<unknown>;
}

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

  /** Receives a newly activated owner binding. */
  readonly onRegister?: (registration: SyncBindingRegistration) => void;

  /** Receives an owner binding when its React hook is unmounted. */
  readonly onUnregister?: (id: SyncBindingId) => void;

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
