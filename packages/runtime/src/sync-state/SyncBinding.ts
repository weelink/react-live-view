import type { SyncBindingId } from './SyncBindingId.js';

/** Identifies the runtime role of a synchronized state binding. */
export type SyncBindingRole = 'owner' | 'replica';

/**
 * An immutable snapshot of the state currently held by a synchronization
 * binding.
 */
export interface SyncBindingSnapshot<T> {
  /** The current state value, including an optimistic value on replicas. */
  readonly value: T;

  /** The latest authoritative revision known to this binding. */
  readonly revision: number;
}

/** A committed local state change ready for synchronization. */
export interface SyncBindingCommit<T> {
  /** The identity of the changed binding. */
  readonly id: SyncBindingId;

  /** The runtime role of the binding. */
  readonly role: SyncBindingRole;

  /** The committed state snapshot. */
  readonly snapshot: SyncBindingSnapshot<T>;
}

/**
 * The lifecycle contract required by the binding registry.
 */
export interface SyncBindingLifecycle {
  /** The opaque identity of this binding. */
  readonly id: SyncBindingId;

  /** Whether this runtime owns the authoritative state. */
  readonly role: SyncBindingRole;

  /** Returns the current state snapshot. */
  readonly getSnapshot: () => SyncBindingSnapshot<unknown>;

  /** Releases resources owned by this binding. */
  dispose(): void;
}

/**
 * A synchronous external state store for one synchronized state binding.
 *
 * React reads snapshots synchronously. Local changes become synchronization
 * changes only when commit() is called after a successful React commit.
 *
 * @typeParam T The type of the synchronized state value.
 *
 * @internal
 */
export class SyncBinding<T> implements SyncBindingLifecycle {
  readonly id: SyncBindingId;
  readonly role: SyncBindingRole;

  private snapshot: SyncBindingSnapshot<T>;
  private committedValue: T;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  /**
   * Creates a binding with its initial state and runtime role.
   *
   * @param id The stable identity assigned to this binding.
   * @param initialValue The initial local state value.
   * @param role Whether this runtime owns the authoritative state.
   */
  constructor(id: SyncBindingId, initialValue: T, role: SyncBindingRole) {
    this.id = id;
    this.role = role;
    this.snapshot = {
      value: initialValue,
      revision: 0,
    };
    this.committedValue = initialValue;
  }

  /**
   * Returns the current immutable state snapshot.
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
   * Updates the local value while preserving its authoritative revision.
   *
   * The update is not synchronized until commit() is called after React
   * successfully commits the resulting render.
   *
   * @param update Calculates the next value from the current value.
   */
  readonly updateValue = (update: (current: T) => T): void => {
    if (this.disposed) {
      return;
    }

    const value = update(this.snapshot.value);

    if (Object.is(this.snapshot.value, value)) {
      return;
    }

    this.replaceSnapshot({
      value,
      revision: this.snapshot.revision,
    });
  };

  /**
   * Marks the current local value as committed by React.
   *
   * Owner commits advance the authoritative revision. Replica commits retain
   * the last authoritative revision and produce a proposal for the owner.
   *
   * Repeated calls without a new local value do nothing.
   *
   * @returns The synchronization change, or undefined when nothing changed.
   */
  readonly commit = (): SyncBindingCommit<T> | undefined => {
    if (this.disposed || Object.is(this.snapshot.value, this.committedValue)) {
      return undefined;
    }

    this.committedValue = this.snapshot.value;

    if (this.role === 'owner') {
      this.replaceSnapshot({
        value: this.snapshot.value,
        revision: this.snapshot.revision + 1,
      });
    }

    return {
      id: this.id,
      role: this.role,
      snapshot: this.snapshot,
    };
  };

  /**
   * Applies a proposal received by the authoritative owner.
   *
   * A proposal is accepted only when its base revision matches the current
   * authoritative revision. The owner advances the revision when accepting
   * the proposal. Stale and future proposals are rejected.
   *
   * @param revision The authoritative revision on which the proposal is based.
   * @param value The proposed complete state value.
   * @returns The current authoritative snapshot.
   */
  readonly applyProposal = (revision: number, value: T): SyncBindingSnapshot<T> => {
    if (this.disposed || this.role !== 'owner') {
      return this.snapshot;
    }

    if (revision === this.snapshot.revision) {
      this.replaceSnapshot({
        value,
        revision: this.snapshot.revision + 1,
      });
    }

    this.committedValue = this.snapshot.value;

    return this.snapshot;
  };

  /**
   * Applies an authoritative publication received by a replica.
   *
   * Publications older than the last known authoritative revision are
   * ignored. Accepted publications replace any optimistic local value.
   *
   * @param revision The authoritative publication revision.
   * @param value The authoritative complete state value.
   * @returns Whether the publication was accepted.
   */
  readonly applyPublication = (revision: number, value: T): boolean => {
    if (this.disposed || this.role !== 'replica' || revision < this.snapshot.revision) {
      return false;
    }

    this.committedValue = value;

    this.replaceSnapshot({
      value,
      revision,
    });

    return true;
  };

  /**
   * Indicates whether this binding has been disposed.
   *
   * @returns Whether this binding has been disposed.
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

  private replaceSnapshot(snapshot: SyncBindingSnapshot<T>): void {
    if (Object.is(this.snapshot.value, snapshot.value) && this.snapshot.revision === snapshot.revision) {
      return;
    }

    this.snapshot = snapshot;

    for (const listener of this.listeners) {
      listener();
    }
  }
}
