import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useContext, useLayoutEffect, useSyncExternalStore } from 'react';

import { SyncBindingRuntimeContext } from './SyncBindingRuntimeContext.js';
import { useSyncBinding } from './useSyncBinding.js';

/**
 * Options for configuring a synchronized state binding.
 */
export interface SyncStateOptions {
  /**
   * Stable identifier shared by corresponding hooks in the server and
   * browser runtimes.
   *
   * Identifiers must be unique within a Session. Use the same identifier
   * in both runtimes when they need to synchronize the same state.
   *
   * When omitted, the runtime generates a unique identifier for this hook.
   */
  readonly id?: string;
}

/**
 * Provides state synchronized between the server and browser runtimes.
 *
 * The execution environment determines which runtime owns the state.
 * The owner is authoritative; the other runtime maintains a replica.
 *
 * The API follows React's `useState` setter conventions. Synchronization
 * and ownership semantics are managed by the runtime.
 *
 * @typeParam T The type of the synchronized state.
 * @param initialValue The initial local state value.
 * @param options Optional binding configuration.
 * @returns The current state and a setter accepting values or updater functions.
 *
 * @example
 * ```tsx
 * const [count, setCount] = useSyncState(0);
 *
 * setCount(10);
 * setCount((current) => current + 1);
 * ```
 *
 * @example
 * ```tsx
 * // Use the same ID in the server and browser components.
 * const [timezone, setTimezone] = useSyncState('Europe/Amsterdam', {
 *   id: 'application:timezone',
 * });
 * ```
 */
export const useSyncState = <T>(initialValue: T, options: SyncStateOptions = {}): [T, Dispatch<SetStateAction<T>>] => {
  const runtime = useContext(SyncBindingRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncState must be used within a SyncBindingRuntimeContext provider.');
  }

  const binding = useSyncBinding(initialValue, options.id);

  const snapshot = useSyncExternalStore(binding.subscribe, binding.getSnapshot, binding.getSnapshot);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (action) => {
      binding.updateValue((current) =>
        typeof action === 'function' ? (action as (previous: T) => T)(current) : action
      );
    },
    [binding]
  );

  useLayoutEffect(() => {
    const commit = binding.commit();

    if (commit === undefined) {
      return;
    }

    try {
      runtime.onCommit?.(commit);
    } catch (error) {
      runtime.onError?.(error);
    }
  });

  return [snapshot.value, setValue];
};
