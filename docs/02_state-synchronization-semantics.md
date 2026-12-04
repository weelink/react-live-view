# State Synchronization Semantics

## 1. Purpose

`useSyncState` is a distributed variant of React's `useState`.

It provides React state that is synchronized between the server and browser runtimes.

The goal is to preserve normal React state semantics while adding synchronization across the runtime boundary.

The framework manages synchronization. Application developers decide explicitly which state should be distributed.

## 2. Core Principles

### React semantics first

`useSyncState` should behave as closely as possible to React's `useState`.

In particular:

- State belongs to the component that owns the hook.
- State remains stable across rerenders of the same component instance.
- State updates follow normal React update semantics.
- Functional updates are supported.
- React determines rendering, batching, and commit behavior.
- Unmounting the component disposes its binding.
- Remounting creates a new binding.

Synchronization must not introduce a separate component lifecycle or reconciliation model.

### Explicit synchronization

Ordinary `useState` remains local to its React runtime.

`useSyncState` explicitly opts into synchronization with the other runtime.

The framework must not automatically synchronize every piece of client state. This avoids unnecessary network traffic, particularly for large or frequently changing values.

### Runtime determines ownership

The execution environment determines which runtime owns the state:

- A server component has server-owned state.
- A client component has browser-owned state.

The owner is authoritative. The other runtime maintains a replica.

No additional ownership configuration is required from the developer.

## 3. Public API

The API follows the familiar React tuple:

```tsx
const [counter, setCounter] = useSyncState(0);
```

The state value is represented by a synchronization binding, allowing the developer to inspect both the current value and its synchronization status.

The setter supports the usual React update patterns:

```tsx
setCounter(10);

setCounter((current) => current + 1);
```

The exact public types remain subject to refinement.

## 4. Synchronization Binding

Conceptually, a binding contains:

```ts
interface SyncBindingBase<T> {
  value: T;
  revision: number;
  error?: Error;
}

interface SyncSynchronized<T> extends SyncBindingBase<T> {
  status: "synchronized";
}

interface SyncPending<T> extends SyncBindingBase<T> {
  optimisticValue: T;
  updateId: string;
  status: "pending";
}

type SyncBinding<T> =
  | SyncSynchronized<T>
  | SyncPending<T>;
```

### Fields

- `value`: The latest authoritative value known to this runtime.
- `revision`: The revision of that authoritative value.
- `optimisticValue`: A locally proposed value that has not yet been confirmed.
- `status`: The current synchronization condition.
- `error`: The most recent synchronization error that has not yet been resolved.

The developer decides whether to render `value`, `optimisticValue`, or a combination of both.

The framework does not automatically impose optimistic rendering.

## 5. Ownership and Updates

### Owner updates

When the owner updates the state:

1. React processes the update normally.
2. The authoritative state changes.
3. The authoritative revision advances.
4. The framework publishes the new state to the non-owner.

### Non-owner updates

When the non-owner updates the state:

1. React processes the local update normally.
2. The local optimistic value changes.
3. The framework sends a State Proposal to the owner.
4. The owner evaluates the proposal against its current revision.
5. The owner publishes its current authoritative state.

The owner always wins conflicts.

An authoritative publication replaces the non-owner's optimistic state when its revision is at least as recent as the non-owner's last known authoritative revision.

## 6. State Convergence

The synchronization model represents current state, not an event log or operation history.

Multiple local updates may replace one another before synchronization completes.

Only the latest optimistic value needs to be retained.

For example, if the non-owner proposes values `1`, `2`, `3`, and `4` while disconnected, it only needs to retain `4` for synchronization after reconnecting.

State convergence does not imply cancellation or rollback of side effects initiated by earlier updates.

## 7. Revision Semantics

Revisions order authoritative state versions.

A proposal carries the revision on which it is based.

The owner accepts a proposal only if its revision is greater than the owner's current revision. Otherwise, the proposal is stale and is ignored.

Every received proposal results in a publication containing the owner's current authoritative state, including when the proposal is ignored.

The non-owner accepts a publication when its revision is greater than or equal to its last known authoritative revision.

Older publications are ignored.

Local updates on the non-owner do not increment the authoritative revision.

## 8. Lifecycle

A synchronization binding belongs to the lifecycle of its React component and hook instance, not to the WebSocket connection.

Conceptually:

1. The binding is created during render without external side effects.
2. After a successful React commit, the binding is activated.
3. The binding remains active while its component remains mounted.
4. Reconnect restores transport communication without recreating the binding.
5. Unmounting disposes the binding and its synchronization resources.

The binding receives a framework-generated opaque identity.

Its identity remains stable across rerenders and reconnects, but does not survive unmounting and remounting.

## 9. Initial Synchronization and Reconnection

The initial value supplied to `useSyncState` is immediately available locally.

For a non-owner, this value is a local fallback until the authoritative value arrives. It is not automatically a proposal to overwrite the owner.

After reconnecting, the latest authoritative state and any current optimistic value are reconciled using the normal revision rules.

No separate synchronization phase is required.

## 10. Error Semantics

Synchronization errors are independent of the binding's synchronization status.

An error remains available until synchronization successfully recovers.

The framework does not introduce application-level error handling or automatically convert synchronization errors into application state.

## 11. Separation of Responsibilities

`useSyncState` is responsible for distributed state synchronization.

It is not responsible for:

- Managing asynchronous event handlers.
- Cancelling asynchronous operations.
- Serializing application operations.
- Managing database transactions.
- Automatically debouncing or throttling updates.
- Synchronizing arbitrary local state.
- Providing application-level conflict resolution.

Side effects and their concurrency semantics remain the responsibility of application code.

## 12. Architectural Principle

**`useSyncState` is a distributed variant of React's `useState`.**

The execution environment determines ownership. React retains responsibility for component lifecycle, state updates, rendering, and reconciliation. The framework adds authoritative state synchronization between the server and browser runtimes without changing the fundamental React programming model.

The synchronization mechanism should remain transparent to ordinary application logic while making distributed behavior, ownership, revisions, and network failures explicit where relevant.