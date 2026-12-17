import { Effect } from 'effect';
import { Component, act, createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { createReactRenderer } from '../../src/renderer/ReactRenderer.js';
import { ReducerBindingRegistry } from '../../src/sync-reducer/ReducerBindingRegistry.js';
import { useSyncReducer } from '../../src/sync-reducer/useSyncReducer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let currentCount: number | undefined;
let dispatchCount: ((action: 'increment' | 'fail') => Promise<void>) | undefined;
let boundaryError: Error | undefined;
const pairValues: number[] = [];
const userCounts: number[] = [];
const userDispatches: Array<((action: 'increment') => Promise<void>) | undefined> = [];

const reducer = (state: number, action: 'increment' | 'fail'): number => {
  if (action === 'fail') {
    throw new Error('Reducer failed.');
  }

  return state + 1;
};

const PairProbe = () => {
  const [first] = useSyncReducer((state: number) => state + 1, 1, 'browser');
  const [second] = useSyncReducer((state: number) => state + 1, 2, 'browser');
  pairValues.splice(0, pairValues.length, first, second);
  return createElement('span', null, pairValues.join(','));
};

const UserCounterProbe = ({ index, initialState }: { readonly index: number; readonly initialState: number }) => {
  const [count, dispatch] = useSyncReducer(
    (state: number, _action: 'increment') => state + 1,
    initialState,
    'user',
    { id: 'shared-counter' }
  );

  userCounts[index] = count;
  userDispatches[index] = dispatch;

  return createElement('span', null, String(count));
};

const applicationCounts: number[] = [];
const applicationDispatches: Array<((action: 'increment') => Promise<void>) | undefined> = [];

const ApplicationCounterProbe = ({ index, initialState }: { readonly index: number; readonly initialState: number }) => {
  const [count, dispatch] = useSyncReducer(
    (state: number, _action: 'increment') => state + 1,
    initialState,
    'application',
    { id: 'shared-application-counter' }
  );

  applicationCounts[index] = count;
  applicationDispatches[index] = dispatch;

  return createElement('span', null, String(count));
};

const CounterProbe = () => {
  const [count, dispatch] = useSyncReducer(reducer, 0, 'browser');

  currentCount = count;
  dispatchCount = dispatch;

  return createElement('span', null, String(count));
};

class ErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    boundaryError = error;
  }

  override render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

describe('useSyncReducer', () => {
  it('updates React state after asynchronous dispatches', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* ReducerBindingRegistry.make;
        const renderer = createReactRenderer({ reducerBindingRegistry: registry });

        yield* Effect.tryPromise({
          try: () => act(async () => renderer.render(createElement(CounterProbe))),
          catch: (error) => error,
        });

        if (dispatchCount === undefined) {
          throw new Error('The reducer dispatch function was not initialized.');
        }

        yield* Effect.tryPromise({
          try: () =>
            act(async () => {
              await dispatchCount!('increment');
              await dispatchCount!('increment');
            }),
          catch: (error) => error,
        });

        const result = currentCount;
        renderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toBe(2);
  });

  it('keeps state unchanged after reducer errors and continues processing', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* ReducerBindingRegistry.make;
        const renderer = createReactRenderer({ reducerBindingRegistry: registry });

        yield* Effect.tryPromise({
          try: () => act(async () => renderer.render(createElement(CounterProbe))),
          catch: (error) => error,
        });

        const dispatch = dispatchCount;
        if (dispatch === undefined) {
          throw new Error('The reducer dispatch function was not initialized.');
        }

        let dispatchError: unknown;
        yield* Effect.tryPromise({
          try: () =>
            act(async () => {
              try {
                await dispatch('fail');
              } catch (error) {
                dispatchError = error;
              }
            }),
          catch: (error) => error,
        });

        expect(dispatchError).toEqual(expect.objectContaining({ message: 'Reducer failed.' }));
        expect(currentCount).toBe(0);

        yield* Effect.tryPromise({
          try: () => act(async () => dispatch('increment')),
          catch: (error) => error,
        });

        const result = currentCount;
        renderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toBe(1);
  });

  it('creates independent state for separate hook instances', async () => {
    pairValues.length = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* ReducerBindingRegistry.make;
        const renderer = createReactRenderer({ reducerBindingRegistry: registry });

        yield* Effect.tryPromise({
          try: () => act(async () => renderer.render(createElement(PairProbe))),
          catch: (error) => error,
        });

        const result = [...pairValues];
        renderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([1, 2]);
  });

  it('shares application-scoped reducer state across Sessions and users', async () => {
    applicationCounts.length = 0;
    applicationDispatches.length = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const applicationRegistry = yield* ReducerBindingRegistry.make;
        const firstSessionRegistry = yield* ReducerBindingRegistry.make;
        const secondSessionRegistry = yield* ReducerBindingRegistry.make;
        const firstRenderer = createReactRenderer({
          reducerBindingRegistry: firstSessionRegistry,
          applicationReducerBindingRegistry: applicationRegistry,
          userId: 'user-1',
        });
        const secondRenderer = createReactRenderer({
          reducerBindingRegistry: secondSessionRegistry,
          applicationReducerBindingRegistry: applicationRegistry,
          userId: 'user-2',
        });

        yield* Effect.tryPromise({
          try: () =>
            act(() => {
              firstRenderer.render(createElement(ApplicationCounterProbe, { index: 0, initialState: 7 }));
              secondRenderer.render(createElement(ApplicationCounterProbe, { index: 1, initialState: 99 }));
            }),
          catch: (error) => error,
        });

        expect(applicationCounts).toEqual([7, 7]);

        const dispatch = applicationDispatches[0];
        if (dispatch === undefined) {
          throw new Error('The application-scoped reducer dispatch function was not initialized.');
        }

        yield* Effect.tryPromise({
          try: () => act(async () => dispatch('increment')),
          catch: (error) => error,
        });

        const result = [...applicationCounts];
        firstRenderer.unmount();
        secondRenderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([8, 8]);
  });

  it('shares user-scoped reducer state between Sessions of the same user', async () => {
    userCounts.length = 0;
    userDispatches.length = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const userRegistry = yield* ReducerBindingRegistry.make;
        const firstSessionRegistry = yield* ReducerBindingRegistry.make;
        const secondSessionRegistry = yield* ReducerBindingRegistry.make;
        const firstRenderer = createReactRenderer({
          reducerBindingRegistry: firstSessionRegistry,
          userReducerBindingRegistry: userRegistry,
          userId: 'user-1',
        });
        const secondRenderer = createReactRenderer({
          reducerBindingRegistry: secondSessionRegistry,
          userReducerBindingRegistry: userRegistry,
          userId: 'user-1',
        });

        yield* Effect.tryPromise({
          try: () =>
            act(() => {
              firstRenderer.render(createElement(UserCounterProbe, { index: 0, initialState: 10 }));
              secondRenderer.render(createElement(UserCounterProbe, { index: 1, initialState: 99 }));
            }),
          catch: (error) => error,
        });

        expect(userCounts).toEqual([10, 10]);

        const dispatch = userDispatches[0];
        if (dispatch === undefined) {
          throw new Error('The user-scoped reducer dispatch function was not initialized.');
        }

        yield* Effect.tryPromise({
          try: () => act(async () => dispatch('increment')),
          catch: (error) => error,
        });

        const result = [...userCounts];
        firstRenderer.unmount();
        secondRenderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([11, 11]);
  });

  it('isolates user-scoped reducer state between different users', async () => {
    userCounts.length = 0;
    userDispatches.length = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const userRegistry = yield* ReducerBindingRegistry.make;
        const firstSessionRegistry = yield* ReducerBindingRegistry.make;
        const secondSessionRegistry = yield* ReducerBindingRegistry.make;
        const firstRenderer = createReactRenderer({
          reducerBindingRegistry: firstSessionRegistry,
          userReducerBindingRegistry: userRegistry,
          userId: 'user-1',
        });
        const secondRenderer = createReactRenderer({
          reducerBindingRegistry: secondSessionRegistry,
          userReducerBindingRegistry: userRegistry,
          userId: 'user-2',
        });

        yield* Effect.tryPromise({
          try: () =>
            act(() => {
              firstRenderer.render(createElement(UserCounterProbe, { index: 0, initialState: 5 }));
              secondRenderer.render(createElement(UserCounterProbe, { index: 1, initialState: 20 }));
            }),
          catch: (error) => error,
        });

        const dispatch = userDispatches[0];
        if (dispatch === undefined) {
          throw new Error('The user-scoped reducer dispatch function was not initialized.');
        }

        yield* Effect.tryPromise({
          try: () => act(async () => dispatch('increment')),
          catch: (error) => error,
        });

        const result = [...userCounts];
        firstRenderer.unmount();
        secondRenderer.unmount();
        return result;
      })
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([6, 20]);
  });

  it('throws when used without a reducer runtime context', () => {
    boundaryError = undefined;
    const renderer = createReactRenderer();

    act(() => {
      renderer.render(createElement(ErrorBoundary, null, createElement(CounterProbe)));
    });

    expect(boundaryError).toEqual(
      expect.objectContaining({
        message: 'useSyncReducer must be used within a reducer runtime context.',
      })
    );

    renderer.unmount();
  });
});
