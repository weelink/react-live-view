# State Synchronization Protocol

## 1. Purpose

This document defines the protocol semantics for synchronizing state between an owner and a non-owner runtime.

The protocol is designed around a simple principle:

**The owner is authoritative. The non-owner may propose state changes, but the owner determines the actual state.**

The protocol synchronizes complete state values rather than individual operations or event histories.

It supports:

- Initial synchronization
- State proposals
- Authoritative state publications
- Concurrent updates
- Multiple local commits
- Disconnections and reconnections
- Stale message handling

## 2. Ownership

Every synchronized state binding has exactly one owner.

Ownership is determined by the execution environment:

- Server-side components have server-owned state.
- Client-side components have client-owned state.

The owner maintains the authoritative state and its revision.

The non-owner maintains:

- Its last known authoritative value
- Its last known authoritative revision
- An optional optimistic value representing its latest local proposal

The owner always wins conflicts.

## 3. Message Types

The protocol uses two message types.

### 3.1 StateProposal

A non-owner sends a complete proposed state value to the owner.

```ts
interface StateProposal<T> {
  bindingId: string;
  revision: number;
  value: T;
}
```

Fields:

- `bindingId`: Identifies the synchronized binding.
- `revision`: The authoritative revision on which the proposal is based.
- `value`: The complete proposed state.

The proposal revision is not a locally incremented revision. It identifies the last authoritative state known to the non-owner when the proposal was created.

### 3.2 StatePublication

The owner publishes its complete authoritative state to the non-owner.

```ts
interface StatePublication<T> {
  bindingId: string;
  revision: number;
  value: T;
}
```

Fields:

- `bindingId`: Identifies the synchronized binding.
- `revision`: The current authoritative revision.
- `value`: The complete authoritative state.

A publication serves both as state synchronization and as the response to a proposal.

There is no separate acknowledgement message.

Every received proposal results in a publication, regardless of whether the proposal was accepted or ignored.

## 4. Revision Semantics

A revision identifies an authoritative state version.

The owner increments its revision when its authoritative state changes.

The non-owner tracks the revision of the last authoritative state it has received.

Local optimistic updates do not increment the authoritative revision.

Multiple local commits can therefore produce multiple proposals with the same revision.

For example:

```ts
// Last known authoritative state
{ value: 0, revision: 4 }

// First local commit
{ value: 1, revision: 4 }

// Second local commit
{ value: 2, revision: 4 }

// Third local commit
{ value: 3, revision: 4 }
```

All three proposals are based on authoritative revision `4`.

This distinction is fundamental:

- A local commit changes the optimistic value.
- An authoritative update changes the authoritative value and revision.

## 5. Processing State Proposals

The owner compares the proposal revision with its current authoritative revision.

```ts
if (proposal.revision <= state.revision) {
  // Ignore the stale proposal.
} else {
  // Accept the proposal.
  state.value = proposal.value;
  state.revision++;
}

// Always publish the current authoritative state.
publish(state);
```

The rules are:

- A proposal with an equal or older revision is stale.
- A proposal with a newer revision is accepted.
- An accepted proposal updates the authoritative value and increments the revision.
- Every proposal results in a publication containing the owner's current authoritative state.

The owner does not need to know how many local updates occurred at the non-owner. It only needs to determine whether the proposal is based on a sufficiently recent authoritative state.

## 6. Processing State Publications

The non-owner compares an incoming publication with its last known authoritative revision.

If the publication revision is equal to or newer than the known authoritative revision, it is accepted.

```ts
if (publication.revision >= state.revision) {
  state = {
    value: publication.value,
    revision: publication.revision,
    status: 'synchronized',
  };
}
```

Accepting a publication clears all pending optimistic state.

Any outstanding proposals based on an older or equal authoritative revision are no longer relevant.

If the publication revision is older than the last known authoritative revision, it is ignored.

The existing state remains unchanged, including its optimistic value and pending status.

```ts
if (publication.revision < state.revision) {
  // Keep the existing state.
}
```

This ensures that delayed publications cannot overwrite newer authoritative state.

**Important:** Publication revisions are compared only against the last known authoritative revision, never against a local commit or proposal count.

## 7. Optimistic Updates and React Commits

The synchronization mechanism follows React's update and commit model.

Every call to the state setter follows normal React semantics.

For example:

```tsx
setCount((c) => c + 1);
setCount((c) => c + 1);
setCount((c) => c + 1);
```

If the initial value is `0`, React processes the updates and produces `3`.

The synchronization layer publishes the resulting committed state, rather than publishing every setter invocation.

Consequently:

- Multiple updates within one React commit produce at most one proposal.
- An aborted or discarded render must not produce a proposal.
- The authoritative revision is not incremented by local setter calls.
- Each committed synchronized state can produce a proposal immediately.

The framework does not introduce an additional debounce, throttle, or batching window.

Developers who want delayed or debounced synchronization can implement that behavior explicitly using their preferred libraries.

## 8. Multiple Pending Updates

The non-owner stores only its latest optimistic value.

For example, while disconnected:

```ts
{ value: 0, optimisticValue: 1 }
{ value: 0, optimisticValue: 2 }
{ value: 0, optimisticValue: 3 }
{ value: 0, optimisticValue: 4 }
```

Only the latest value matters.

There is no requirement to retain a queue of proposals or replay every intermediate update.

When connectivity is restored, the latest optimistic value can be proposed again.

This protocol synchronizes current state, not an operation history.

## 9. Concurrent Updates

The owner is always authoritative.

Suppose the owner and non-owner both know revision `4`.

1. The non-owner proposes value `1`, based on revision `4`.
2. The owner independently changes its state to value `2`, producing revision `5`.
3. The proposal arrives with revision `4`.
4. The owner ignores it because it is stale.
5. The owner publishes value `2` at revision `5`.

The non-owner accepts the publication and discards its optimistic value.

No separate conflict-resolution algorithm is required.

## 10. Reconnection

A disconnection does not destroy the synchronized binding.

The non-owner retains its last known authoritative state and latest optimistic value.

When the connection is restored:

- The owner and non-owner exchange current state.
- The non-owner may submit its latest optimistic value as a proposal.
- The owner evaluates the proposal using the normal revision rule.
- The owner publishes its current authoritative state in response.

The exact order of these messages does not need a special synchronization phase.

Both sides apply the same revision checks:

- The owner rejects stale proposals.
- The non-owner ignores stale publications.

If the non-owner receives the current authoritative state before sending its proposal, it can determine that its optimistic value is already stale and omit the proposal.

If the proposal arrives first, the owner independently determines whether it is still valid.

Both paths converge to the owner's authoritative state.

No offline message queue is required.

## 11. Initial Synchronization

Initial synchronization uses the same protocol semantics.

For example:

```tsx
const [count, setCount] = useSyncState(0);
```

Before receiving the first authoritative publication, the non-owner has:

```ts
{
  value: 0,
  status: "pending"
}
```

The initial value is a local fallback. It is not a proposal to set the owner's state to `0`.

The owner publishes its current authoritative state:

```ts
{
  value: 5,
  revision: 1
}
```

The non-owner accepts the publication and becomes synchronized:

```ts
{
  value: 5,
  revision: 1,
  status: "synchronized"
}
```

If the authoritative value is also `0`, the non-owner simply becomes synchronized with that value.

Initial synchronization does not require a separate state message type.

## 12. Protocol Principles

The protocol follows these principles:

1. The owner is the sole authority for a binding.
2. Proposals and publications carry complete state values.
3. Revisions identify authoritative state versions.
4. Local commits do not increment authoritative revisions.
5. Stale proposals are ignored by the owner.
6. Stale publications are ignored by the non-owner.
7. Every received proposal results in a publication.
8. Publications also serve as proposal acknowledgements.
9. Only the latest optimistic value needs to be retained.
10. Reconnection does not require replaying an offline message queue.
11. The framework does not introduce implicit synchronization delays.
12. State synchronization is distinct from event delivery.

## 13. Out of Scope

This document defines protocol semantics, not the complete wire protocol or implementation.

The following topics remain open:

- Binding registration and activation
- Binding identity generation and lifecycle
- Initial publication triggers
- Serialization and validation of state values
- Transport framing and message envelopes
- Error handling and retry policies
- Revision initialization and numeric limits
- Multiple simultaneous connections per session
- Event synchronization and delivery guarantees

These topics can be specified independently without changing the core state synchronization semantics.
