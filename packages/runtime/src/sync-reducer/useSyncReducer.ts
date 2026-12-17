import { Effect } from 'effect';
import { useCallback, useContext, useId, useState, useSyncExternalStore } from 'react';

import { makeSyncBindingId } from '../sync-state/SyncBindingId.js';
import { SyncReducerRuntimeContext } from './SyncReducerRuntimeContext.js';
import type { Reducer } from './ReducerBinding.js';
import type { SyncReducerDispatch } from './SyncReducerTypes.js';

/**
 * Creates reducer state scoped to the current browser Session.
 *
 * The React-generated ID is used only inside this Session's registry. It is
 * not used to associate reducer state across independent Sessions.
 *
 * @param reducer A pure synchronous reducer.
 * @param initialState The initial state used on first registration.
 * @param range The synchronization range. Only 'browser' is implemented here.
 * @returns The current state and an asynchronous dispatch function.
 */
export const useSyncReducer = <State, Action>(
  reducer: Reducer<State, Action>,
  initialState: State,
  range: 'browser'
): [state: State, dispatch: SyncReducerDispatch<Action>] => {
  void range;

  const runtime = useContext(SyncReducerRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncReducer must be used within a reducer runtime context.');
  }

  const reactId = useId();
  const [binding] = useState(() =>
    Effect.runSync(runtime.registry.getOrCreate(makeSyncBindingId(reactId), reducer, initialState))
  );

  const snapshot = useSyncExternalStore(binding.subscribe, binding.getSnapshot, binding.getSnapshot);
  const dispatch = useCallback<SyncReducerDispatch<Action>>((action) => binding.dispatch(action), [binding]);

  return [snapshot.state, dispatch];
};
