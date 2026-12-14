import type { SyncBindingId } from './SyncBindingId.js';

/**
 * An immutable snapshot of the state currently held by a synchronization
 * binding.
 */
export interface SyncBindingSnapshot<T> {
  /** The current state value. */
  readonly value: T;

  /** The authoritative revision associated with this value. */
  readonly revision: number;
}

/**
 * The lifecycle contract required by the binding registry.
 */
export interface SyncBindingLifecycle {
  /** The opaque identity of this binding. */
  readonly id: SyncBindingId;

  /**
   * Releases resources owned by this binding.
   *
   * Implementations must make this operation idempotent.
   */
  dispose(): void;
}

/**
 * A synchronous external state store for one synchronized state binding.
 *
 * React reads snapshots synchronously, while the Session-owned Effect scope
 * controls when the binding is activated and disposed.
 *
 * @typeParam T The type of the synchronized state value.
 *
 * @internal
 */
export class SyncBinding<T> implements SyncBindingLifecycle {
  readonly id: SyncBindingId;

  private snapshot: SyncBindingSnapshot<T>;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  /**
   * Creates a binding with its initial state.
   *
   * @param id The stable identity assigned to this binding.
   * @param initialValue The initial local state value.
   */
  constructor(id: SyncBindingId, initialValue: T) {
    this.id = id;
    this.snapshot = {
      value: initialValue,
      revision: 0,
    };
  }

  /**
   * Returns the current immutable state snapshot.
   *
   * The returned object remains referentially stable until the snapshot
   * changes.
   *
   * @returns The current snapshot.
   */
  readonly getSnapshot = (): SyncBindingSnapshot<T> => this.snapshot;

  /**
   * Subscribes to changes in the current snapshot.
   *
   * @param listener Called whenever a new snapshot is published.
   * @returns A function that removes the subscription.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => undefined;
    }

    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Replaces the current snapshot and notifies subscribers.
   *
   * The synchronization layer is responsible for validating revisions
   * and determining whether an update is authoritative.
   *
   * @param snapshot The next snapshot.
   */
  readonly setSnapshot = (snapshot: SyncBindingSnapshot<T>): void => {
    if (this.disposed || Object.is(this.snapshot, snapshot)) {
      return;
    }

    this.snapshot = snapshot;

    for (const listener of this.listeners) {
      listener();
    }
  };

  /**
   * Updates the local value while preserving its current authoritative
   * revision.
   *
   * @param update Calculates the next value from the current value.
   */
  readonly updateValue = (update: (current: T) => T): void => {
    if (this.disposed) {
      return;
    }

    const current = this.snapshot;
    const value = update(current.value);

    if (Object.is(current.value, value)) {
      return;
    }

    this.setSnapshot({
      value,
      revision: current.revision,
    });
  };

  /**
   * Indicates whether this binding has been disposed.
   *
   * @returns Whether the binding has been disposed.
   */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Releases all subscriptions owned by this binding.
   *
   * Repeated calls have no effect.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.listeners.clear();
  }
}
