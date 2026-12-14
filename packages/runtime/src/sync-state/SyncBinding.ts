import type { SyncBindingId } from './SyncBindingId.js';

/**
 * The minimal lifecycle contract for a synchronized state binding.
 *
 * A binding belongs to one hook instance. Its resources are released when
 * the hook instance unmounts or its owning runtime is disposed.
 */
export interface SyncBinding {
  /** The opaque identity of this binding. */
  readonly id: SyncBindingId;

  /**
   * Releases resources owned by this binding.
   *
   * Implementations should make this operation idempotent.
   */
  dispose(): void;
}
