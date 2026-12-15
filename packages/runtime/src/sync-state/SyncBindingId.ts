import type { Brand } from 'effect';

/**
 * Opaque identifier for one synchronized state binding.
 */
export type SyncBindingId = string & Brand.Brand<'SyncBindingId'>;

/**
 * Creates a synchronized state binding identifier.
 *
 * When an explicit identifier is supplied, it can be used to associate
 * corresponding state hooks in the server and browser runtimes.
 *
 * @param id An optional stable identifier shared by both runtimes.
 * @returns A new opaque binding identifier.
 * @throws If the supplied identifier is empty.
 */
export const makeSyncBindingId = (id?: string): SyncBindingId => {
  if (id !== undefined) {
    if (id.length === 0) {
      throw new Error('A synchronized state binding identifier cannot be empty.');
    }

    return id as SyncBindingId;
  }

  return crypto.randomUUID() as SyncBindingId;
};
