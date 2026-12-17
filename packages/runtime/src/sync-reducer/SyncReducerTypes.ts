import type { Reducer } from './ReducerBinding.js';

export type { Reducer } from './ReducerBinding.js';

/** Selects the execution context that owns a synchronized reducer binding. */
export type SyncReducerRange = 'browser' | 'user' | 'application';

/** Explicit identity for a reducer binding shared beyond one browser Session. */
export interface SyncReducerOptions {
  readonly id: string;
}

/** Dispatch submits an action to the owning execution context. */
export type SyncReducerDispatch<Action> = (action: Action) => Promise<void>;

/**
 * Public call signature for useSyncReducer.
 *
 * Browser bindings receive an automatically generated identity. User- and
 * application-scoped bindings require an explicit stable identity.
 */
export interface UseSyncReducer {
  <State, Action>(
    reducer: Reducer<State, Action>,
    initialState: State,
    range: 'browser'
  ): [state: State, dispatch: SyncReducerDispatch<Action>];

  <State, Action>(
    reducer: Reducer<State, Action>,
    initialState: State,
    range: 'user',
    options: SyncReducerOptions
  ): [state: State, dispatch: SyncReducerDispatch<Action>];

  <State, Action>(
    reducer: Reducer<State, Action>,
    initialState: State,
    range: 'application',
    options: SyncReducerOptions
  ): [state: State, dispatch: SyncReducerDispatch<Action>];
}

export type DispatchSyncReducerOptions<Action> =
  | { readonly range: 'user'; readonly userId: string; readonly id: string; readonly action: Action }
  | { readonly range: 'application'; readonly id: string; readonly action: Action };
