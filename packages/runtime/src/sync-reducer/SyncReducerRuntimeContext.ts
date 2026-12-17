import { createContext } from 'react';
import type { ReducerBindingRegistryService } from './ReducerBindingRegistry.js';

/** Runtime services for browser-scoped synchronized reducer hooks. */
export interface SyncReducerRuntimeContextValue {
  /** The registry owned by the current Session. */
  readonly registry: ReducerBindingRegistryService;
}

/** Provides browser-scoped reducer bindings to the server-side React tree. */
export const SyncReducerRuntimeContext = createContext<SyncReducerRuntimeContextValue | undefined>(undefined);
