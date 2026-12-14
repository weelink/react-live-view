import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useContext, useLayoutEffect, useSyncExternalStore } from 'react';
import { SyncBindingRuntimeContext } from './SyncBindingRuntimeContext.js';
import { useSyncBinding } from './useSyncBinding.js';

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
 * @returns The current state and a setter accepting values or updater functions.
 *
 * @example
 * ```tsx
 * const [count, setCount] = useSyncState(0);
 *
 * setCount(10);
 * setCount((current) => current + 1);
 * ```
 */
export const useSyncState = <T>(initialValue: T): [T, Dispatch<SetStateAction<T>>] => {
  const runtime = useContext(SyncBindingRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncState must be used within a SyncBindingRuntimeContext provider.');
  }

  const binding = useSyncBinding(initialValue);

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
