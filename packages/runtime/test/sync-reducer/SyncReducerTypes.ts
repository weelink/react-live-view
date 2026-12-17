import type { UseSyncReducer } from '../../src/sync-reducer/SyncReducerTypes.js';

declare const reducerHook: UseSyncReducer;

const reducer = (state: number, _action: 'increment') => state + 1;

const [browserState, dispatchBrowser] = reducerHook(reducer, 0, 'browser');
const stateIsNumber: number = browserState;
dispatchBrowser('increment');

// @ts-expect-error Browser bindings receive no explicit identity options.
reducerHook(reducer, 0, 'browser', { id: 'counter' });

// @ts-expect-error User-scoped bindings require an explicit identity.
reducerHook(reducer, 0, 'user');

// @ts-expect-error Application-scoped bindings require an explicit identity.
reducerHook(reducer, 0, 'application');

reducerHook(reducer, 0, 'user', { id: 'dashboard:counter' });
reducerHook(reducer, 0, 'application', { id: 'dashboard:counter' });

// @ts-expect-error Shared bindings require a non-optional id property.
reducerHook(reducer, 0, 'user', {});

// @ts-expect-error Dispatch accepts only the reducer's action type.
dispatchBrowser('decrement');

void stateIsNumber;
