# Client–Server Event Protocol

## 1. Purpose

This document defines the protocol between the browser runtime and a server-side Session.

The protocol supports:

- Forwarding browser events to server-side React event handlers.
- Delivering committed Host Tree updates to the browser.
- Initial Host Tree snapshots and subsequent incremental updates.
- Ordering and validating messages.
- Recovering from missing updates through snapshots.
- Buffering events during initial synchronization.

The protocol is independent of the transport implementation, although the initial implementation uses a WebSocket connection.

## 2. Design Principles

The protocol follows these principles:

- The server-side React renderer owns the server Host Tree.
- React commits define the boundaries of Host Tree updates.
- The browser receives snapshots and mutations, not server-side React components.
- Browser events are represented using a serializable browser-native event model.
- The protocol does not expose React-specific event names or React SyntheticEvent objects.
- All messages are explicitly typed and validated.
- A React commit is delivered as one atomic update.
- The browser applies updates in revision order.
- Initial synchronization and reconnects use the same snapshot mechanism.

JSON is the initial transport encoding. Protocol types remain independent of JSON.

## 3. Protocol Version

The bootstrap payload and WebSocket messages use one shared protocol version.

```ts
interface ProtocolMessage {
  readonly protocolVersion: number;
  readonly type: string;
}
```

The protocol version is included in every WebSocket message.

The bootstrap payload also contains the protocol version:

```ts
interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: HostTreeSnapshot;
}
```

The browser and server must use compatible protocol versions. An incompatible version causes the connection to be rejected.

## 4. Browser Events

### 4.1 Event model

The protocol distinguishes three layers:

1. **Browser Event** — the actual native DOM event.
2. **Remote Event** — a serializable representation of the browser event.
3. **React event handler** — the server-side handler receiving the Remote Event.

The browser captures event information when the event occurs. It does not send the native DOM event object itself.

Server-side handlers do not receive a native browser event or React SyntheticEvent. They cannot invoke browser APIs such as `preventDefault()` or access DOM elements.

Such behavior belongs in client-side components, where normal browser APIs and React event semantics are available.

### 4.2 RemoteEventTarget

The target and currentTarget are represented by a fixed serializable structure.

```ts
interface RemoteEventTarget {
  readonly nodeId: string;
  readonly tagName: string;
  readonly name?: string;
  readonly type?: string;
  readonly value?: string;
  readonly checked?: boolean;
  readonly multiple?: boolean;
  readonly selectedValues?: readonly string[];
}
```

Properties are included when applicable to the target element.

`target` identifies the original event target. `currentTarget` identifies the element whose registered handler is being invoked. They may differ during event propagation.

Both are snapshots captured in the browser at event handling time.

### 4.3 RemoteEvent

```ts
interface RemoteEvent<TType extends string, TTarget extends RemoteEventTarget = RemoteEventTarget> {
  readonly type: TType;
  readonly target: TTarget;
  readonly currentTarget: RemoteEventTarget;
}
```

The event model contains only explicitly selected, serializable properties. It does not expose native event methods, DOM references, or browser runtime objects.

### 4.4 Supported event types

The initial protocol supports these native browser event types:

| Event     | Additional properties                                                                 |
| --------- | ------------------------------------------------------------------------------------- |
| `click`   | `button`, `buttons`, `clientX`, `clientY`, `altKey`, `ctrlKey`, `metaKey`, `shiftKey` |
| `input`   | `data: string \| null`, `inputType`, `isComposing`                                    |
| `change`  | None; target properties contain the relevant value                                    |
| `submit`  | `submitter: RemoteEventTarget \| null`                                                |
| `keydown` | `key`, `code`, `repeat`, `altKey`, `ctrlKey`, `metaKey`, `shiftKey`                   |
| `keyup`   | `key`, `code`, `repeat`, `altKey`, `ctrlKey`, `metaKey`, `shiftKey`                   |

Corresponding event interfaces:

```ts
interface RemoteMouseEvent extends RemoteEvent<'click'> {
  readonly button: number;
  readonly buttons: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

interface RemoteInputEvent extends RemoteEvent<'input'> {
  readonly data: string | null;
  readonly inputType: string;
  readonly isComposing: boolean;
}

interface RemoteChangeEvent extends RemoteEvent<'change'> {}

interface RemoteSubmitEvent extends RemoteEvent<'submit'> {
  readonly submitter: RemoteEventTarget | null;
}

interface RemoteKeyboardEvent extends RemoteEvent<'keydown' | 'keyup'> {
  readonly key: string;
  readonly code: string;
  readonly repeat: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

type RemoteEventPayload =
  | RemoteMouseEvent
  | RemoteInputEvent
  | RemoteChangeEvent
  | RemoteSubmitEvent
  | RemoteKeyboardEvent;
```

Additional event types can be introduced in later protocol versions.

### 4.5 React event mapping

The protocol uses native browser event names, not React prop names.

The React adapter maps React event props to the appropriate native event types.

For example, React's `onChange` maps to the appropriate browser event depending on the element and input type. Text inputs typically use `input`, while select elements and checkboxes use `change`.

This mapping is an implementation responsibility of the React adapter. It is not part of the wire protocol.

## 5. Event Bindings

Event handlers are not serialized as functions.

The Host Tree snapshot contains event binding references:

```ts
interface EventBindingSnapshot {
  readonly id: string;
  readonly eventType: string;
}
```

`eventType` contains a native browser event name, such as `click` or `input`.

An event binding ID is derived from the Host Tree node ID and native event type:

```ts
const bindingId = `${nodeId}:${eventType}`;
```

The server retains the actual handler function and associates it with the event binding.

The browser uses the binding information to register event listeners and identify the corresponding server handler.

The server validates that an incoming binding belongs to the current Session and still exists on the referenced Host Tree node.

## 6. Client Event Message

Browser-to-server events use the following message:

```ts
interface ClientEventMessage extends ProtocolMessage {
  readonly type: 'client-event';
  readonly bindingId: string;
  readonly event: RemoteEventPayload;
}
```

The Session is determined by the WebSocket connection. Individual messages do not need to include a `sessionId`.

The server:

1. Validates the message structure and protocol version.
2. Resolves the event binding in the current Session.
3. Verifies that the binding and event target belong to the expected Host Tree.
4. Validates the event type against the registered binding.
5. Dispatches the event to the associated server-side React event handler.

Invalid or unknown bindings are rejected and logged.

## 7. Host Tree Snapshots

A snapshot represents the complete current Host Tree.

The existing `HostNodeSnapshot` type is used as the node representation:

```ts
interface HostTreeSnapshot {
  readonly root: readonly HostNodeSnapshot[];
}
```

A snapshot message is:

```ts
interface HostTreeSnapshotMessage extends ProtocolMessage {
  readonly type: 'host-tree-snapshot';
  readonly hostRevision: number;
  readonly snapshot: HostTreeSnapshot;
}
```

`hostRevision` identifies the version of the Host Tree represented by the snapshot.

The browser replaces its current Host Tree projection with the received snapshot.

Snapshots are used for:

- Initial WebSocket synchronization.
- Reconnection.
- Recovery after a missing commit.

## 8. Host Tree Commits

### 8.1 Commit message

A React commit that changes the Host Tree produces one message:

```ts
interface HostTreeCommitMessage extends ProtocolMessage {
  readonly type: 'host-tree-commit';
  readonly commitId: string;
  readonly hostRevision: number;
  readonly mutations: readonly HostTreeMutation[];
}
```

`commitId` uniquely identifies the commit.

`hostRevision` provides monotonically increasing Session-wide ordering.

All Host Tree mutations belonging to one React commit are grouped into the same message.

A React commit without Host Tree changes does not produce a message.

The `hostRevision` is incremented only when a commit message containing mutations is produced.

### 8.2 Host Tree mutations

The protocol uses five mutation types:

```ts
interface InsertMutation {
  readonly type: 'insert';
  readonly parentId: string;
  readonly beforeNodeId: string | null;
  readonly node: HostNodeSnapshot;
}

interface RemoveMutation {
  readonly type: 'remove';
  readonly nodeId: string;
}

interface MoveMutation {
  readonly type: 'move';
  readonly nodeId: string;
  readonly parentId: string;
  readonly beforeNodeId: string | null;
}

interface UpdateMutation {
  readonly type: 'update';
  readonly nodeId: string;
  readonly set: SerializableProps;
  readonly remove: readonly string[];
  readonly events?: readonly EventBindingSnapshot[];
}

interface UpdateTextMutation {
  readonly type: 'update-text';
  readonly nodeId: string;
  readonly value: string;
}

type HostTreeMutation = InsertMutation | RemoveMutation | MoveMutation | UpdateMutation | UpdateTextMutation;
```

### 8.3 Mutation semantics

**Insert**

Inserts a node and its complete subtree.

`parentId` identifies the parent. `beforeNodeId` identifies the sibling before which the node is inserted. A value of `null` means append to the parent.

**Remove**

Removes the referenced node and its complete subtree.

**Move**

Moves an existing node to another position while preserving its Host Tree identity.

**Update**

Updates the properties and event bindings of an existing element.

- `set` adds or replaces properties.
- `remove` removes the named properties.
- `events`, when present, replaces the complete event binding list.
- When `events` is omitted, existing event bindings remain unchanged.
- A property appearing in both `set` and `remove` makes the mutation invalid.

**Update text**

Replaces the text value of an existing text node.

### 8.4 Root container

The protocol uses the reserved identifier `root` to represent the Host Tree root container.

It is a pseudo-node and cannot be inserted, moved, or removed as an ordinary node.

For example:

```ts
{
  type: 'insert',
  parentId: 'root',
  beforeNodeId: null,
  node: /* HostNodeSnapshot */
}
```

The internal Host Tree currently represents its root parent using `null`. The protocol adapter maps `root` to that internal representation.

### 8.5 Mutation ordering and atomicity

Mutations within a commit are ordered and applied in the order received.

The browser applies a commit atomically:

1. Create a temporary Host Tree based on the current tree.
2. Apply all mutations to the temporary tree in order.
3. Validate the resulting tree.
4. Replace the active tree only after all operations succeed.

If any operation fails, the original Host Tree remains unchanged.

The browser must never expose a partially applied commit to React DOM.

This allows mutations within one commit to depend on earlier mutations in that same commit.

## 9. Revision Handling and Recovery

### 9.1 Revision ordering

The browser tracks the latest applied `hostRevision`.

A snapshot establishes the current revision.

Each subsequent commit must have the next expected revision.

For example, after applying revision 12, the browser expects revision 13.

### 9.2 Missing commits

If the browser receives a commit with a revision greater than the next expected revision, it must not apply that commit.

It requests a new snapshot:

```ts
interface RequestHostTreeSnapshotMessage extends ProtocolMessage {
  readonly type: 'request-host-tree-snapshot';
}
```

The server responds with the current complete Host Tree snapshot and revision.

The first implementation does not require commit replay or retransmission.

A commit with an already applied or older revision is not applied again.

### 9.3 Snapshot replacement

A snapshot replaces the complete current browser projection.

After applying it, the browser continues processing commits from the snapshot's revision onward.

The same mechanism is used for initial synchronization and reconnects.

## 10. Initial Synchronization and Event Buffering

### 10.1 Initial HTML

The initial HTTP response contains:

- The rendered HTML document.
- The bootstrap payload.
- The initial Host Tree snapshot.
- The Session ID and protocol version.

The browser uses the bootstrap snapshot to reconstruct the React element projection and hydrate the document.

### 10.2 WebSocket synchronization

After reading the bootstrap payload, the browser opens a WebSocket connection for the Session.

The server accepts the connection and associates it with the Session.

The server then sends a complete `HostTreeSnapshotMessage` containing the current Host Tree and its current revision.

The browser applies this snapshot, replacing its local projection with the current server state.

This snapshot is authoritative over the bootstrap snapshot because the server Host Tree may have changed between generating the HTTP response and establishing the WebSocket connection.

Once the snapshot has been successfully applied, normal event forwarding and commit processing begin.

### 10.3 Initial event buffer

The browser may receive user interactions before the initial WebSocket snapshot has been applied.

To avoid losing these interactions, the browser maintains a limited event buffer during initial synchronization.

The buffer follows these rules:

- Events are captured when they occur.
- Event properties are recorded immediately, not read again when the event is sent.
- Events retain their original order.
- After the initial snapshot has been successfully applied, buffered events are sent in FIFO order.
- Events are not deduplicated or coalesced.
- The buffer has a fixed maximum size.
- If the maximum size is exceeded, the buffer is cleared and a fresh snapshot is requested.
- If the connection fails before initial synchronization completes, the buffer is discarded.

This buffering is limited to initial synchronization. It is not a general offline queue and does not provide event replay during reconnects.

## 11. Connection Lifecycle

The initial implementation supports one active WebSocket connection per Session.

The Session owns the persistent React renderer and Host Tree. The WebSocket connection is a replaceable attachment to that Session.

When a new connection replaces an existing one:

- The new connection becomes active.
- The old connection is invalidated.
- Messages from the old connection are no longer processed.
- Cleanup of the old connection must not affect the new connection.

A disconnected connection does not terminate the Session.

On reconnect, the server sends a complete current Host Tree snapshot. The browser does not need to replay previous Host Tree commits.

The architecture should not prevent supporting multiple simultaneous connections in a later version.

## 12. Message Types

The initial protocol supports these messages:

| Message                      | Direction        | Purpose                                      |
| ---------------------------- | ---------------- | -------------------------------------------- |
| `client-event`               | Browser → Server | Forward a browser event                      |
| `host-tree-snapshot`         | Server → Browser | Replace the browser's Host Tree projection   |
| `host-tree-commit`           | Server → Browser | Apply committed Host Tree mutations          |
| `request-host-tree-snapshot` | Browser → Server | Request recovery through a complete snapshot |

All messages carry the shared protocol version.

The Session ID is supplied through the bootstrap payload and connection context, not repeated in every message.

## 13. Message Validation and Error Handling

All incoming messages must be validated before processing.

Validation includes:

- Protocol version.
- Message type.
- Required fields and field types.
- Serializable values.
- Valid event payloads.
- Valid event binding references.
- Valid Host Tree node references.
- Valid mutation structure.
- Revision ordering.

Validation has two levels:

1. **Structural validation:** verifies that the message conforms to the protocol schema.
2. **Contextual validation:** verifies that the message is valid for the current Session, connection, binding, or Host Tree revision.

Invalid messages are rejected and logged.

A failed Host Tree commit is never partially applied.

An incompatible protocol version causes the connection to be rejected.

Application-level errors from server-side event handlers are separate from protocol validation errors.

## 14. Established Design Decisions

The following decisions are part of the initial protocol design:

- Browser-native event names are used on the wire.
- React event props are mapped to native events by the React adapter.
- Remote events contain only explicitly selected serializable properties.
- Server handlers do not receive native browser event objects.
- Event bindings reference server-side handlers; functions are never serialized.
- Each React commit produces at most one Host Tree commit message.
- Empty Host Tree commits do not produce messages.
- Host Tree commits are applied atomically.
- Host Tree updates use ordered mutations.
- A snapshot is the recovery mechanism for missing commits.
- Initial synchronization and reconnect use the same snapshot mechanism.
- Events are buffered only during initial synchronization.
- The initial implementation supports one active connection per Session.

## 15. Out of Scope

The initial protocol does not define:

- Client Components and remote component boundaries.
- Synchronized state bindings.
- General offline event queues or event replay.
- Multiple simultaneous connections per Session.
- Commit replay or retransmission.
- Event deduplication.
- Compression or binary transport encoding.
- Distributed transactions.
- Automatic browser-side `preventDefault()` behavior for server handlers.
- Additional event types beyond the initial supported set.

## 16. Implementation Details to Resolve

The following details are implementation concerns rather than changes to the protocol model:

- The concrete WebSocket handshake and connection endpoint.
- The runtime validation library and schemas.
- The exact browser event listener implementation.
- The React prop-to-native-event mapping.
- The maximum initial event buffer size.
- The Host Tree cloning and replacement mechanism.
- How failed snapshot requests and repeated synchronization failures are reported.
- How commit IDs are generated.
- How the browser projection store notifies React DOM after an atomic update.
