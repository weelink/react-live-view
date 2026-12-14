import type { Brand } from 'effect';

/**
 * Opaque identifier for one synchronized state binding.
 */
export type SyncBindingId = string & Brand.Brand<'SyncBindingId'>;

/**
 * Creates a unique synchronized state binding identifier.
 *
 * @returns A new opaque binding identifier.
 */
export const makeSyncBindingId = (): SyncBindingId => crypto.randomUUID() as SyncBindingId;
