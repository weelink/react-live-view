import { Effect } from 'effect';
import { useContext, useLayoutEffect, useState } from 'react';

import { SyncBinding } from './SyncBinding.js';
import { makeSyncBindingId } from './SyncBindingId.js';
import { SyncBindingRuntimeContext } from './SyncBindingRuntimeContext.js';

/**
 * Creates and manages one synchronized state binding.
 *
 * The binding identity and initial state remain stable for the lifetime
 * of the hook instance. Activation occurs after a successful React commit,
 * and deactivation occurs on unmount.
 *
 * Owner bindings are announced to the runtime after activation and removed
 * from the remote runtime when the hook is unmounted.
 *
 * @typeParam T The type of the synchronized state value.
 * @param initialValue The initial local state value.
 * @returns The binding owned by this hook instance.
 * @throws If the hook is used outside a synchronized runtime.
 *
 * @internal
 */
export const useSyncBinding = <T>(initialValue: T): SyncBinding<T> => {
  const runtime = useContext(SyncBindingRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncBinding must be used inside a synchronized runtime.');
  }

  const [binding] = useState(() => new SyncBinding(makeSyncBindingId(), initialValue, runtime.role));

  useLayoutEffect(() => {
    Effect.runSync(runtime.registry.activate(binding));

    if (binding.role === 'owner') {
      try {
        runtime.onRegister?.({
          id: binding.id,
          role: binding.role,
          snapshot: binding.getSnapshot(),
        });
      } catch (error) {
        runtime.onError?.(error);
      }
    }

    return () => {
      if (binding.role === 'owner') {
        try {
          runtime.onUnregister?.(binding.id);
        } catch (error) {
          runtime.onError?.(error);
        }
      }

      const cleanup = runtime.registry.deactivate(binding.id).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            try {
              runtime.onError?.(error);
            } catch {
              // Error reporting must not interrupt React cleanup.
            }
          })
        )
      );

      Effect.runFork(cleanup);
    };
  }, [binding, runtime.registry, runtime.onRegister, runtime.onUnregister, runtime.onError]);

  return binding;
};
