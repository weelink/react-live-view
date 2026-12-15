import { Effect, Option } from 'effect';
import { useContext, useLayoutEffect, useState } from 'react';

import { SyncBinding } from './SyncBinding.js';
import { makeSyncBindingId } from './SyncBindingId.js';
import { SyncBindingRuntimeContext } from './SyncBindingRuntimeContext.js';

/**
 * Creates and manages one synchronized state binding.
 *
 * An explicit identifier allows corresponding hooks in the server and
 * browser runtimes to refer to the same binding.
 *
 * Existing bindings are reused when they have already been registered
 * by the synchronization protocol.
 *
 * @typeParam T The type of the synchronized state value.
 * @param initialValue The initial local state value.
 * @param id An optional stable identifier shared by both runtimes.
 * @returns The binding owned by this hook instance.
 * @throws If the hook is used outside a synchronized runtime or the
 * existing binding has a different runtime role.
 *
 * @internal
 */
export const useSyncBinding = <T>(initialValue: T, id?: string): SyncBinding<T> => {
  const runtime = useContext(SyncBindingRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncBinding must be used inside a synchronized runtime.');
  }

  const [binding] = useState(() => {
    const bindingId = makeSyncBindingId(id);
    const existing = Effect.runSync(runtime.registry.getBinding(bindingId));

    if (Option.isSome(existing)) {
      if (existing.value.role !== runtime.role) {
        throw new Error(
          `Synchronized state binding "${bindingId}" has role "${existing.value.role}", ` +
            `but the current runtime requires role "${runtime.role}".`
        );
      }

      return existing.value as SyncBinding<T>;
    }

    return new SyncBinding(bindingId, initialValue, runtime.role);
  });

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
