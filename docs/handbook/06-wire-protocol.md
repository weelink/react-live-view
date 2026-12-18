# 06 — Wire protocol

## 1. Purpose and framing

The browser and server communicate using a versioned JSON protocol over one WebSocket per browser Session. The current protocol version is 1.

Every message contains protocolVersion and a type discriminator. The runtime validates decoded, untrusted messages with Effect Schema before dispatching them. Encoding and decoding are centralized; application modules should not construct arbitrary protocol frames.

The current maximum protocol message size is 1 MiB. Binary WebSocket frames are not supported. The protocol payload uses JSON-compatible values only.

## 2. Message catalogue

The following table describes the current message families. Exact field types are defined by the runtime schemas; this document describes their semantics and direction.

| Message | Direction | Purpose |
| --- | --- | --- |
| host-tree-snapshot | Server → browser | Complete authoritative Host Tree plus Session Host Tree revision. |
| host-tree-commit | Server → browser | One committed set of Host Tree mutations, commit ID and revision. |
| request-host-tree-snapshot | Browser → server | Request a complete snapshot after detecting a gap or inconsistent projection. |
| client-event | Browser → server | Deliver a supported remote event to a server-side event binding. |
| client-call | Browser → server | Invoke one explicitly granted Client Component server capability. |
| client-call-result | Server → browser | Resolve or reject a previously issued capability call. |
| navigation-location | Browser → server | Report current pathname and query string for the Session. |
| navigation-command | Server → browser | Ask the browser to push or replace a same-origin path. |
| session-expired | Server → browser | Terminal signal that the server Session is no longer available. |
| sync-binding-register | Both directions | Register an owner binding and establish a remote replica. |
| sync-binding-propose | Browser → server | Propose a value to a server-owned synchronized state binding. |
| sync-binding-publish | Both directions | Publish an authoritative value from the owner to its replica. |
| sync-binding-reconcile | Browser → server | Reconcile the current inventory of browser-owned bindings after reconnect. |
| sync-binding-unregister | Both directions | Remove a binding registration when its component unmounts. |

Some message types travel in both directions because the owner may be either the server or browser. The owner field and message direction are validated; the sender cannot claim a different runtime role arbitrarily.

## 3. Important message shapes

~~~ts
interface HostTreeSnapshotMessage {
  protocolVersion: 1;
  type: 'host-tree-snapshot';
  hostRevision: number;
  snapshot: HostTreeSnapshot;
}

interface HostTreeCommitMessage {
  protocolVersion: 1;
  type: 'host-tree-commit';
  commitId: string;
  hostRevision: number;
  mutations: HostTreeMutation[];
}

interface ClientEventMessage {
  protocolVersion: 1;
  type: 'client-event';
  bindingId: string;
  event: RemoteEventPayload;
}

interface ClientCallMessage {
  protocolVersion: 1;
  type: 'client-call';
  callId: string;
  nodeId: string;
  method: string;
  args: SerializableValue[];
}
~~~

A successful capability result contains a JSON-compatible result. A failed result contains a sanitized error object with a message. The server does not return the application exception object or stack trace.

## 4. Host Tree revision semantics

The Session owns the authoritative Host Tree revision. It increments when a committed snapshot diff contains mutations. Each commit represents one React commit's resulting mutations.

The browser tracks the last accepted revision. It must not apply a commit out of sequence. When a gap or invalid mutation is detected, it asks for a full snapshot. A full snapshot replaces the browser's projection and establishes a new revision baseline.

A newly attached WebSocket gets a snapshot immediately. The protocol does not replay all commits produced while no browser connection was attached. This is safe because the snapshot represents the current committed state.

## 5. Event delivery semantics

A client-event refers to a server event binding associated with a Host Tree node and React prop. The browser sends only the event fields permitted by the remote-event schema. The server rechecks the current binding and event/target consistency before invoking the handler.

Messages received over one connection are consumed through a single ordered ingress loop. A browser event is local to its originating Session. The runtime does not automatically broadcast it to other Sessions. Application code may explicitly dispatch a shared reducer action as a consequence of the event.

There is no durable event queue. If the socket is unavailable, the browser cannot assume the event will be delivered later. Delivery acknowledgements and exactly-once semantics are not provided.

## 6. Capability call semantics

A call carries callId, nodeId, method and an array of serialized arguments. The server validates the method against the currently committed Client Component node in the originating Session. Server functions are retained server-side; only method names appear in snapshots.

Capability Promises can complete in a different order from invocation. They are correlated by callId. Result delivery is restricted to the same current connection and still-mounted node/method. Calls in flight when a connection closes are rejected at the browser and are not replayed after reconnect.

The current browser permits at most 64 pending calls. The current implementation also bounds argument count to 32 and applies the global message-size limit.

## 7. Synchronized state messages

A registration includes binding ID, owner, revision and value. The receiver creates/updates a replica. A proposal includes binding ID, the last authoritative revision known to the replica, and its proposed complete value. A publication includes the owner's authoritative revision and complete value.

A publication is the state acknowledgement: the owner responds with its current authoritative state whether it accepted or ignored the proposal. There is no separate proposal-acknowledgement message.

During reconnect, sync-binding-reconcile carries the current list of browser-owned binding IDs, revisions and values. The server treats that list as authoritative for browser-owned bindings in that Session and removes registrations absent from the inventory.

This protocol synchronizes current values; it is not an event stream, transaction log, collaborative text protocol or persistence layer.

## 8. Navigation messages

The browser reports pathname and search when its URL changes. The server stores location in the Session's LocationStore so server components/hooks can observe the current location.

A server navigation command carries a same-origin absolute path and a replace flag. The browser validates that the target is local, uses the History API, then reports the new location back to the Session.

The current feature is URL synchronization and same-Session navigation, not a route matcher. It does not automatically perform new HTTP rendering, set route HTTP status codes or run route loaders.

## 9. Ordering and concurrency

There are several distinct ordering domains:

- **Transport ingress:** one Effect fiber consumes incoming frames/messages for a connection in receive order.
- **Session output:** one scoped sender drains a bounded outbound mailbox in order.
- **Host Tree:** each Session has one monotonically increasing revision.
- **Reducer dispatch:** actions are serialized within their owning browser Session, user or application execution context.
- **Server capabilities:** the ingress loop starts application work but does not wait for each Promise; capability completion order is independent.
- **Synchronized state:** revisions determine which authoritative values can be accepted; local proposals are not an ordered event log.

Do not infer a global order across different Sessions, user queues, application queues, Client Component Promises and network reconnects.

## 10. Validation and failure handling

Treat every incoming frame as untrusted. Validate:

- WebSocket frame type and message byte size.
- JSON syntax.
- Protocol version.
- Message schema and field types.
- Message direction and owner role.
- Node IDs, event bindings and current method names.
- Serialization shape of values.
- Revision and mutation consistency.
- Current connection lease.

Malformed messages are reported and the connection is closed where appropriate. Server application exceptions are reported through the configured error handler and converted to sanitized capability failures where a result is expected.

## 11. Current resource limits

The baseline implementation includes these limits:

| Resource | Current bound | Behavior / purpose |
| --- | --- | --- |
| WebSocket payload | 1 MiB | Reject oversized frames. |
| Browser outgoing buffered bytes | 1 MiB | Refuse sends when browser buffer would exceed limit. |
| WebSocket inbound event queue | 64 | Bounds queued frames awaiting protocol dispatch. |
| WebSocket outbound frame queue | 64 | Bounds pending writes to the socket writer. |
| Session outbound mailbox | 256 | Bounds messages waiting for the active Session connection; on overflow, the connection is retired so the browser can recover from a snapshot. |
| Pending Client Component calls | 64 | Bounds unresolved browser Promises. |
| Client capability arguments | 32 | Bounds argument count per call. |
| Reducer dispatch queue | 64 per execution context | Rejects excess pending actions. |
| Browser Sessions created from one document bootstrap | 128 | Bounds duplicate-tab Session fan-out. |

These are implementation defaults, not user-tunable resource guarantees. They should be centralized, tested and reviewed whenever protocol or workload behavior changes.

## 12. Protocol evolution

A wire contract change can break old browser bundles against new servers and vice versa. A new field may be optional and backward-compatible only if both schema validation and runtime semantics truly tolerate it.

For an incompatible message shape or semantic change:

1. Update the protocol schemas and both runtime directions together.
2. Add positive and negative schema tests.
3. Add transport/session integration coverage for the behavior.
4. Add a browser integration test for the full flow.
5. Consider how cached or rolling-deployment browser assets interact with the new server.
6. Bump the protocol version when the change cannot safely interoperate.
7. Ensure server and client package versions are published as a compatible pair.

Never rely on TypeScript types alone for network safety.
