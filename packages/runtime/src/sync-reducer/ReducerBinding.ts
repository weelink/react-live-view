import type { SyncBindingId } from '../sync-state/SyncBindingId.js';

/** A pure synchronous reducer function. */
export type Reducer<State, Action> = (state: State, action: Action) => State;

/** The complete authoritative state of one reducer binding. */
export interface ReducerBindingSnapshot<State> {
  readonly state: State;
  readonly revision: number;
}

/** The lifecycle contract retained by a reducer binding registry. */
export interface ReducerBindingLifecycle {
  readonly id: SyncBindingId;
  readonly getSnapshot: () => ReducerBindingSnapshot<unknown>;
  dispose(): void;
}

/**
 * Owns one reducer and its authoritative state.
 *
 * Dispatches are serialized. A failed reducer invocation leaves the previous
 * snapshot untouched and does not prevent later actions from being processed.
 *
 * @typeParam State The reducer state.
 * @typeParam Action The reducer action.
 * @internal
 */
export class ReducerBinding<State, Action> implements ReducerBindingLifecycle {
  readonly id: SyncBindingId;

  private snapshot: ReducerBindingSnapshot<State>;
  private readonly listeners = new Set<() => void>();
  private pending: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(
    id: SyncBindingId,
    private readonly reducer: Reducer<State, Action>,
    initialState: State,
    private readonly onSubscriberError: (error: unknown) => void = () => undefined
  ) {
    this.id = id;
    this.snapshot = {
      state: initialState,
      revision: 0,
    };
  }

  /** Returns the current immutable state snapshot. */
  readonly getSnapshot = (): ReducerBindingSnapshot<State> => this.snapshot;

  /** Subscribes to successful state transitions. */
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
   * Processes an action after previously submitted actions.
   *
   * The returned Promise resolves after the reducer has completed, the new
   * snapshot has been committed, and subscribers have been notified.
   */
  readonly dispatch = (action: Action): Promise<void> => {
    const operation = this.pending.then(() => {
      if (this.disposed) {
        throw new Error(`Reducer binding "${this.id}" has been disposed.`);
      }

      const previous = this.snapshot;
      const state = this.reducer(previous.state, action);

      this.snapshot = {
        state,
        revision: previous.revision + 1,
      };

      this.notifySubscribers();
    });

    // Keep the queue usable after a failed action while preserving the
    // individual dispatch Promise's rejection.
    this.pending = operation.then(
      () => undefined,
      () => undefined
    );

    return operation;
  };

  /** Indicates whether this binding has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Releases subscriptions and rejects actions that have not started. */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.listeners.clear();
  }

  private notifySubscribers(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        try {
          this.onSubscriberError(error);
        } catch {
          // A subscriber error must not turn a committed reducer action into
          // a failed dispatch or prevent other subscribers from being notified.
        }
      }
    }
  }
}
