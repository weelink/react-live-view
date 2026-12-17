import { Effect } from 'effect';
import { useCallback, useContext, useId, useState, useSyncExternalStore } from 'react';

import { makeSyncBindingId } from '../sync-state/SyncBindingId.js';
import { SyncReducerRuntimeContext } from './SyncReducerRuntimeContext.js';
import type { Reducer } from './ReducerBinding.js';
import type { SyncReducerDispatch, SyncReducerOptions, UseSyncReducer } from './SyncReducerTypes.js';

/**
 * Creates reducer state in the selected execution context.
 *
 * Browser bindings use an automatically generated identity local to the
 * current Session. User bindings are namespaced by authenticated identity,
 * while application bindings are shared by every Session in the handler.
 */
export const useSyncReducer: UseSyncReducer = <State, Action>(
  reducer: Reducer<State, Action>,
  initialState: State,
  range: 'browser' | 'user' | 'application',
  options?: SyncReducerOptions
): [state: State, dispatch: SyncReducerDispatch<Action>] => {
  const runtime = useContext(SyncReducerRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncReducer must be used within a reducer runtime context.');
  }

  const reactId = useId();
  let registry = runtime.registry;
  let bindingId: string;
  let executionContextId: string | undefined;

  if (range === 'browser') {
    bindingId = reactId;
  } else if (range === 'user') {
    if (runtime.userId === undefined || runtime.userId === null) {
      throw new Error("The 'user' range of useSyncReducer requires an authenticated user.");
    }

    if (runtime.userRegistry === undefined) {
      throw new Error("The 'user' range of useSyncReducer requires a user reducer registry.");
    }

    if (options === undefined || options.id.length === 0) {
      throw new Error("The 'user' range of useSyncReducer requires a non-empty options.id.");
    }

    registry = runtime.userRegistry;
    executionContextId = JSON.stringify(['user', runtime.userId]);
    bindingId = JSON.stringify(['user', runtime.userId, options.id]);
  } else {
    if (runtime.applicationRegistry === undefined) {
      throw new Error("The 'application' range of useSyncReducer requires an application reducer registry.");
    }

    if (options === undefined || options.id.length === 0) {
      throw new Error("The 'application' range of useSyncReducer requires a non-empty options.id.");
    }

    registry = runtime.applicationRegistry;
    executionContextId = JSON.stringify(['application']);
    bindingId = JSON.stringify(['application', options.id]);
  }

  const [binding] = useState(() =>
    Effect.runSync(
      registry.getOrCreate(makeSyncBindingId(bindingId), reducer, initialState, executionContextId)
    )
  );

  const snapshot = useSyncExternalStore(binding.subscribe, binding.getSnapshot, binding.getSnapshot);
  const dispatch = useCallback<SyncReducerDispatch<Action>>((action) => binding.dispatch(action), [binding]);

  return [snapshot.state, dispatch];
};
