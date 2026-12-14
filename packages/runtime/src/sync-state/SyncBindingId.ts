/**
 * Opaque identifier for one synchronized state binding.
 *
 * A binding identifier is stable for the lifetime of one hook instance.
 * It is generated internally and must be treated as an opaque value.
 */
declare const SyncBindingIdBrand: unique symbol;

export type SyncBindingId = string & {
  readonly [SyncBindingIdBrand]: 'SyncBindingId';
};

/**
 * Creates a unique identifier for a synchronized state binding.
 *
 * The identifier is generated during render and has no registry or
 * transport side effects.
 *
 * @returns A new opaque binding identifier.
 */
export const createSyncBindingId = (): SyncBindingId => `sync_${globalThis.crypto.randomUUID()}` as SyncBindingId;
