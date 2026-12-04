# State Synchronization Semantics

## 1. Purpose

State synchronization allows React components to maintain state across the server/client boundary.

The framework provides a single hook, `useSyncState`, that works in both server and client components. The execution environment determines which side owns the state and acts as its authority.

The goal is to provide an intuitive React API while making distributed state ownership and synchronization explicit.

This document defines the public semantics of synchronized state. Protocol details and implementation mechanisms are covered separately.

## 2. State ownership

Every synchronized state binding has exactly one authoritative owner.

Ownership is determined by where the component executes:

- **Server components:** the server owns the state.
- **Client components:** the browser owns the state.

The non-owner maintains a local replica of the authoritative state.

The owner is always authoritative. There is no default merge strategy or multi-master conflict resolution.

### 2.1 Owner responsibilities

The owner:

- Maintains the authoritative value.
- Applies updates originating locally.
- Processes updates received from the non-owner.
- Publishes authoritative state changes to the non-owner.

### 2.2 Non-owner responsibilities

The non-owner:

- Maintains the latest authoritative value it has received.
- May propose local changes optimistically.
- Sends proposed changes to the owner.
- Accepts authoritative updates from the owner, even when they supersede local optimistic changes.

## 3. Public API

The same hook is used in both execution environments:

```tsx
const [count, setCount] = useSyncState(0);
```

The initial value is immediately available for rendering. The component does not need to wait for synchronization before rendering.

The framework manages binding identity internally. Developers do not need to provide globally unique keys.

A binding belongs to the lifecycle of its React component instance, not to the lifetime of a particular network connection.

## 4. SyncBinding

The hook returns a binding object and a setter.

The binding is represented by a discriminated union:

```typescript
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

### 4.1 Fields

- `value`: The latest authoritative value known to this runtime.
- `revision`: The revision associated with that authoritative value.
- `optimisticValue`: A locally proposed value that has not yet been resolved by the owner.
- `updateId`: Identifies the current optimistic update.
- `status`: Describes the current synchronization condition.
- `error`: The most recent synchronization error that has not yet been resolved.

The `value` field is always available, including while an optimistic update is pending.

It represents the latest known authoritative value, not necessarily the owner's current value. The owner may have changed its state while a message is still in transit.

### 4.2 Status

The initial status model contains two values:

```typescript
type SyncStatus =
  | "synchronized"
  | "pending";
```

- `synchronized`: There is no outstanding synchronization work for the current desired state.
- `pending`: A state update is still being processed or synchronized.

Status describes synchronization progress, not the outcome of an individual update.

A synchronized binding is not a guarantee that both sides will remain equal indefinitely. It means there is currently no outstanding synchronization work. The owner may publish another update at any time.

### 4.3 Errors

Synchronization errors are exposed through the optional `error` field, independently of `status`.

An error may occur while the binding is pending. For example, a timeout does not necessarily mean that the owner failed to process the update. The update may have been processed while its acknowledgement was lost.

The framework is responsible for retrying and recovering according to its synchronization policy.

The error remains available while synchronization has not successfully recovered. Once synchronization is successfully restored, the framework automatically clears the error.

Developers do not need to maintain a separate error state or implement reset logic.

For example:

```tsx
const [count, setCount] = useSyncState(0);

return (
  <>
    <span>{count.value}</span>
    {count.error && (
      <p>Synchronization failed: {count.error.message}</p>
    )}
  </>
);
```

The framework does not require errors to be represented by additional status values such as `"rejected"`, `"error"`, or `"timed-out"`.

## 5. Optimistic updates

When the non-owner calls the setter, the update is applied optimistically.

The authoritative `value` remains unchanged until an authoritative update is received.

The proposed value is exposed through `optimisticValue`, and the binding becomes `pending`.

For example:

```typescript
{
  value: 1,
  revision: 4,
  optimisticValue: 2,
  updateId: "update-b",
  status: "pending"
}
```

The developer decides how to render the binding.

For example, to display the optimistic value when available:

```tsx
const displayedCount =
  count.status === "pending"
    ? count.optimisticValue
    : count.value;
```

Alternatively, the developer may choose to display only the authoritative value.

The framework does not require optimistic rendering.

## 6. Setter semantics

The setter follows familiar React conventions.

Both direct values and functional updates are supported:

```tsx
setCount(5);

setCount(previous => previous + 1);
```

### 6.1 Owner-side updates

When called by the owner, the setter updates the authoritative state.

The owner publishes the resulting state to the non-owner.

### 6.2 Non-owner-side updates

When called by the non-owner, the setter updates the local optimistic state and proposes the resulting value to the owner.

The authoritative value remains unchanged until an authoritative update is received.

### 6.3 Functional updates

Functional updates follow React's sequential update semantics.

Multiple calls in the same event handler are applied in order:

```tsx
setCount(n => n + 1);
setCount(n => n + 1);
setCount(n => n + 1);
```

The result is a single state value three greater than the original value.

The framework may coalesce multiple updates and synchronize only the final resulting value. It must preserve the observable React update semantics even when synchronization is optimized.

## 7. Multiple updates and state convergence

The binding represents the latest known authoritative value and, optionally, the latest optimistic value.

It is not an event log or a queue of pending operations.

A new optimistic update replaces the previous optimistic value.

Consider the following sequence:

| Step | Value | Optimistic value | Status |
|---|---:|---:|---|
| Initial | 0 | — | synchronized |
| Update A | 0 | 1 | pending |
| Update B | 0 | 2 | pending |
| A confirmed | 1 | 2 | pending |
| B confirmed | 2 | — | synchronized |

An authoritative confirmation may update `value` and `revision` without clearing a newer optimistic update.

However, if a newer update is confirmed first, older updates become irrelevant.

For example, if update B is confirmed before update A:

```typescript
{
  value: 2,
  revision: 2,
  status: "synchronized"
}
```

The binding does not remain pending merely because an obsolete update may still be technically in flight.

The synchronization model is based on state convergence, not on requiring every individual update to complete independently.

## 8. Authoritative updates

The owner is always authoritative.

When the owner publishes a new authoritative value, the non-owner must accept it.

An authoritative update supersedes any outstanding optimistic update at the non-owner.

For example, before the update:

```typescript
{
  value: 1,
  revision: 4,
  optimisticValue: 2,
  updateId: "update-b",
  status: "pending"
}
```

After receiving an authoritative update:

```typescript
{
  value: 3,
  revision: 5,
  status: "synchronized"
}
```

The optimistic value is discarded.

This rule applies regardless of why the owner changed the value. The non-owner does not need to distinguish between validation, business logic, or a concurrent owner-side update.

### 8.1 Revision ordering

Authoritative revisions increase monotonically.

A runtime must never allow an older revision to overwrite a newer authoritative value.

Revisions provide ordering for authoritative state changes. They do not, by themselves, represent a history of individual update operations.

## 9. Connection lifecycle

A synchronized binding belongs to its React component instance, not to a WebSocket connection.

A temporary disconnect does not dispose of the binding.

On reconnection, the non-owner receives the latest authoritative state. This replaces any stale local state and clears outstanding optimistic state.

A definitive component unmount disposes of the binding and its associated resources.

A subsequent mount creates a new binding.

## 10. Design principles

The following principles guide the synchronization model:

1. **One authority per binding.** Ownership follows the component's execution environment.
2. **React-like API.** The same hook and setter conventions are used on both sides.
3. **Explicit optimistic state.** The framework exposes optimistic values but does not dictate how they are rendered.
4. **Latest state over update history.** A binding represents state, not an event or operation log.
5. **Authority wins.** Authoritative updates always supersede local optimistic values.
6. **State convergence.** The framework synchronizes the desired state rather than requiring every intermediate update to complete.
7. **Connection-independent lifecycle.** A binding survives temporary disconnections.
8. **Monotonic revisions.** Stale authoritative messages cannot overwrite newer state.
9. **Declarative errors.** Synchronization errors are observable through the binding and automatically cleared after successful recovery.

## 11. Related protocol design

The following concerns are intentionally outside the scope of this document and will be addressed by the protocol specification:

- State update and authoritative state message formats.
- Revision and update correlation.
- Handling obsolete in-flight updates.
- Retry, timeout, and error recovery policies.
- Determining when the current desired state has converged.
- Initial synchronization and reconnection behavior.
- Delivery guarantees and ordering.

The protocol must implement these concerns without weakening the public semantics defined above.
