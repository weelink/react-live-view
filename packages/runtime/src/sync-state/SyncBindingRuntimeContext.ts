import { createContext } from 'react';

import type { SyncBindingRegistryService } from './SyncBindingRegistry.js';

/**
 * Runtime services available to synchronized state hooks.
 *
 * @internal
 */
export interface SyncBindingRuntimeContextValue {
  /** The registry owned by the current Session. */
  readonly registry: SyncBindingRegistryService;

  /** Reports errors encountered while releasing a binding. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Provides the Session-owned synchronization lifecycle to React components.
 *
 * @internal
 */
export const SyncBindingRuntimeContext = createContext<SyncBindingRuntimeContextValue | undefined>(undefined);
