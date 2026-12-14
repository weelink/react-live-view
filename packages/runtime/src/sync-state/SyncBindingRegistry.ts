import type { SyncBinding } from './SyncBinding.js';
import type { SyncBindingId } from './SyncBindingId.js';

/**
 * Stores the active synchronized state bindings owned by one runtime.
 *
 * The registry is independent of transport connections. A temporary
 * disconnect must not deactivate or dispose its bindings.
 */
export class SyncBindingRegistry<TBinding extends SyncBinding = SyncBinding> {
  readonly #bindings = new Map<SyncBindingId, TBinding>();

  /**
   * Activates a binding after its owning React render has committed.
   *
   * Activating the same instance more than once is harmless. Activating
   * another instance with an already active identifier is an error.
   *
   * @param binding The binding to activate.
   */
  activate(binding: TBinding): void {
    const existing = this.#bindings.get(binding.id);

    if (existing === binding) {
      return;
    }

    if (existing !== undefined) {
      throw new Error(`A synchronized state binding with ID "${binding.id}" is already active.`);
    }

    this.#bindings.set(binding.id, binding);
  }

  /**
   * Returns an active binding by its identifier.
   *
   * @param id The binding identifier.
   * @returns The active binding, or undefined if it is not registered.
   */
  get(id: SyncBindingId): TBinding | undefined {
    return this.#bindings.get(id);
  }

  /**
   * Checks whether a binding identifier is currently active.
   *
   * @param id The binding identifier.
   * @returns Whether the registry contains the identifier.
   */
  has(id: SyncBindingId): boolean {
    return this.#bindings.has(id);
  }

  /**
   * Deactivates and disposes a binding.
   *
   * The binding is removed before its resources are released. A stale
   * cleanup for an instance that is no longer registered has no effect.
   *
   * @param binding The binding instance to deactivate.
   * @returns Whether the binding was active and has been deactivated.
   */
  deactivate(binding: TBinding): boolean {
    if (this.#bindings.get(binding.id) !== binding) {
      return false;
    }

    this.#bindings.delete(binding.id);
    binding.dispose();

    return true;
  }

  /**
   * Disposes every active binding and empties the registry.
   *
   * All bindings are removed before disposal starts. If one or more
   * disposals fail, the remaining bindings are still disposed and the
   * collected failures are reported together.
   */
  disposeAll(): void {
    const bindings = [...this.#bindings.values()];

    this.#bindings.clear();

    const errors: unknown[] = [];

    for (const binding of bindings) {
      try {
        binding.dispose();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, 'Failed to dispose synchronized state bindings.');
    }
  }

  /** The number of currently active bindings. */
  get size(): number {
    return this.#bindings.size;
  }
}
