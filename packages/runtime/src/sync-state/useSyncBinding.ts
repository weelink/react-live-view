import { Effect } from 'effect';
import { useContext, useLayoutEffect, useState } from 'react';

import { makeSyncBindingId } from './SyncBindingId.js';
import { SyncBindingRuntimeContext } from './SyncBindingRuntimeContext.js';

/**
 * Creates and manages the identity of one synchronized state binding.
 *
 * The identity is stable for the lifetime of the hook instance. Activation
 * occurs after a successful React commit, and deactivation occurs on unmount.
 *
 * @returns The opaque identity of this binding.
 * @throws If the hook is used outside a synchronized runtime.
 *
 * @internal
 */
export const useSyncBinding = () => {
  const runtime = useContext(SyncBindingRuntimeContext);

  if (runtime === undefined) {
    throw new Error('useSyncBinding must be used inside a synchronized runtime.');
  }

  const [id] = useState(makeSyncBindingId);

  useLayoutEffect(() => {
    Effect.runSync(runtime.registry.activate(id));

    return () => {
      const cleanup = runtime.registry.deactivate(id).pipe(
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
  }, [id, runtime]);

  return id;
};
