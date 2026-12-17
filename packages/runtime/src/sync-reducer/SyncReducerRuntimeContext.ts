import { createContext } from 'react';
import type { ReducerBindingRegistryService } from './ReducerBindingRegistry.js';

/** Runtime services for synchronized reducer hooks. */
export interface SyncReducerRuntimeContextValue {
  /** The registry owned by the current browser Session. */
  readonly registry: ReducerBindingRegistryService;
  /** The application-owned registry used for user-scoped bindings. */
  readonly userRegistry?: ReducerBindingRegistryService;
  /** The application-owned registry used for application-scoped bindings. */
  readonly applicationRegistry?: ReducerBindingRegistryService;
  /** The trusted authenticated identity associated with this Session. */
  readonly userId?: string | null;
}

/** Provides synchronized reducer bindings to the server-side React tree. */
export const SyncReducerRuntimeContext = createContext<SyncReducerRuntimeContextValue | undefined>(undefined);
