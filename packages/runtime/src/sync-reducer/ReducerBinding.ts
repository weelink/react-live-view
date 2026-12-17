import type { SyncBindingId } from '../sync-state/SyncBindingId.js';

/** A pure synchronous reducer function. */
export type Reducer<State, Action> = (state: State, action: Action) => State;

/** The complete authoritative state of one reducer binding. */
export interface ReducerBindingSnapshot<State> {
  readonly state: State;
  readonly revision: number;
}

/**
 * Serializes reducer actions within one execution context.
 *
 * A browser Session or authenticated user receives one queue, so actions
 * targeting different reducer bindings in that context still have a
 * deterministic execution order.
 */
export class ReducerDispatchQueue {
  private pending: Promise<void> = Promise.resolve();
  private pendingCount = 0;

  constructor(private readonly capacity = 64) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error('Reducer dispatch queue capacity must be a positive integer.');
    }
  }

  /** Enqueues an operation after all earlier operations in this context. */
  readonly enqueue = (operation: () => void): Promise<void> => {
    if (this.pendingCount >= this.capacity) {
      return Promise.reject(new Error(`Reducer dispatch queue is full (capacity: ${this.capacity}).`));
    }

    this.pendingCount += 1;
    const result = this.pending.then(operation);

    this.pending = result.then(
      () => {
        this.pendingCount -= 1;
      },
      () => {
        this.pendingCount -= 1;
      }
    );

    return result;
  };
}

/** Lifecycle contract retained by a reducer binding registry. */
export interface ReducerBindingLifecycle {
  readonly id: SyncBindingId;
  readonly getSnapshot: () => ReducerBindingSnapshot<unknown>;
  readonly dispatch: (action: unknown) => Promise<void>;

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
export class ReducerBinding<State, Action> {
  readonly id: SyncBindingId;

  private snapshot: ReducerBindingSnapshot<State>;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  constructor(
    id: SyncBindingId,
    private readonly reducer: Reducer<State, Action>,
    initialState: State,
    private readonly onSubscriberError: (error: unknown) => void = () => undefined,
    private readonly dispatchQueue: ReducerDispatchQueue = new ReducerDispatchQueue()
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
    return this.dispatchQueue.enqueue(() => {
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
