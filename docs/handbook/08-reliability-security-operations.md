# 08 — Reliability, security and operations

## 1. Reliability model

React Live View is a long-lived concurrent application runtime. Correctness depends on explicit resource ownership, bounded queues, stale-connection rejection and a recovery path for state that may have been missed.

Effect owns application, Session and connection resources. React owns component lifecycle and reconciliation. The browser owns its local React DOM root and WebSocket supervisor.

## 2. Resource scope hierarchy

~~~mermaid
flowchart TD
  A["Application / DocumentHandler scope"]
  A --> B["SessionManager"]
  B --> C["Session scope: tab A"]
  B --> D["Session scope: tab B"]
  C --> E["React renderer + Host Tree"]
  C --> F["Session queues and sync registries"]
  C --> G["Connection fiber / socket attachment"]
  B --> H["User reducer registry"]
  B --> I["Application reducer registry"]
  D --> J["Independent React renderer + Host Tree"]
~~~

A resource must have exactly one lifecycle owner. Closing a Session releases its renderer, binding registries, reducer registration/subscriptions, connection fibers and session-local queues. Disposing the application runtime closes every Session and the shared reducer registries. A transport replacement must not dispose the Session.

Use Effect scopes and finalizers for acquisition/release. Avoid unowned fibers, process-global mutable state and cleanup that depends only on a browser page-unload event.

## 3. Concurrency boundaries

### Session connection processing

Each accepted transport is adapted to an Effect Socket. Reader and writer fibers are scoped to the connection. A single ingress consumer processes received frames in order and dispatches validated messages to the Session.

A Session assigns a fresh connection lease when attaching a new transport. All event dispatch, state synchronization, snapshot requests and capability calls must validate that lease. The old transport must not be able to mutate or receive results for the current Session after replacement.

The connection-attempt token in SessionManager closes a race between accepting a socket and finishing transport acquisition. A newer connection attempt supersedes an older attempt before that older attempt can attach.

### Asynchronous server capabilities

The protocol ingress loop starts capability work in the Session scope but does not wait for the application's Promise before consuming the next message. This prevents a slow business operation from blocking unrelated protocol traffic.

This also means concurrent calls can overlap and can complete out of order. Application code must use database transactions, idempotency keys, ordering or locking where the business operation requires those properties.

### Reducer queues

Reducer actions are serialized within their execution context: one Session, one authenticated user or one application. Reducers are synchronous and pure. A failing reducer must leave the previous snapshot unchanged and must not poison the queue for later actions.

## 4. Backpressure and bounds

The baseline already has finite limits; it is inaccurate to describe every path as unbounded. It is also inaccurate to claim that these limits constitute a complete production overload strategy.

Current implementation limits are enumerated in [06 — Wire protocol](06-wire-protocol.md). Important layers include:

- A maximum WebSocket payload size.
- Bounded inbound and outbound transport queues.
- A bounded Session outbound mailbox.
- A browser outgoing buffered-byte limit.
- A bounded number of pending capability calls.
- A bounded reducer dispatch queue per execution context.
- A maximum number of browser Sessions derived from one document bootstrap.

On Session outbound mailbox overflow, the active connection is retired so the browser can recover from a current snapshot. This is preferable to silently losing stateful protocol messages and continuing with a divergent projection.

Further production hardening may require queue occupancy metrics, configurable limits, rate limiting, admission control, overload responses, memory profiling and workload-specific stress tests. These are not implied by the existence of bounded queues.

## 5. Failure and recovery matrix

| Failure | Expected behavior |
| --- | --- |
| Malformed or oversized frame | Reject/close the connection and report diagnostics. |
| Invalid protocol version or schema | Do not dispatch; close or reject the invalid message path. |
| Transport send failure | Retire the affected connection; do not accidentally close a replacement connection. |
| Browser detects Host Tree revision gap | Request an authoritative full snapshot. |
| Session outbound mailbox full | Close the connection so a reconnect can obtain a fresh snapshot. |
| Temporary socket loss | Retain Session for the configured disconnected window; browser retries. |
| Reconnect after Session expiry | Treat as terminal; obtain a new document Session. |
| Pending capability call when socket closes | Reject its Promise; do not replay. |
| Capability's node/method removed before result | Do not deliver a stale result. |
| Reducer queue full | Reject the dispatch; never grow the queue without a bound. |
| Reducer throws | Preserve previous snapshot and allow later queued actions to run. |
| Document render fails | Close the partially created Session and return an HTTP error. |
| Application shutdown | Stop accepting connections, close WebSocket resources and dispose all Sessions. |

## 6. Trust boundaries

Treat all browser-provided data as untrusted, even when it originated from a server-rendered page.

### HTTP and identity

The host application may provide resolveUser. It receives the incoming Web Request and must derive an authenticated identity from trusted server-side context. Never accept a user ID from a query parameter, local storage value or Client Component prop as the authority for user-scoped state.

A null user identity is anonymous. User-scoped reducers reject anonymous use.

### Session and client IDs

The document Session ID and browser client-instance ID select a Session; they are not user credentials. Connection tokens and leases are internal freshness checks, not a substitute for application authorization.

### Origin and transport

The Vite and Node integrations validate WebSocket Origin when present. Non-browser clients may omit Origin, so the absence of the header is not a complete security boundary. Production deployments should review TLS termination, reverse-proxy origin forwarding, authentication, rate limiting and network exposure.

### Serialization and protocol

Validate all message schemas, data types, message sizes and serialization constraints. Never evaluate code or hydrate arbitrary serialized functions from the wire.

### Server capabilities

A Client Component receives only explicitly declared method proxies, but capability invocation still requires application authorization. Validate every argument at the application boundary and return the smallest useful result. Do not rely on obscurity of node IDs or method names.

### Shared state

Application-scoped state is shared among all Sessions belonging to one DocumentHandler. User-scoped state is shared among Sessions for one trusted user. Neither scope is an authorization system. Every operation must still enforce access policy.

## 7. Operational boundaries

The current runtime is in-memory:

- Sessions are lost on process restart.
- user/application reducers are not persisted.
- There is no cross-process registry or cluster coordination.
- A single Session has one active browser connection at a time.
- In-flight server capability calls are not durable.
- A complete first-party route and data-loading layer is not provided.

For multiple server processes, a load balancer must keep the browser's document and WebSocket requests on a compatible application instance, or the architecture must be extended with explicit shared coordination. Sticky sessions alone do not make reducer state durable or cluster-wide.

## 8. Production-readiness checklist

Before using the framework for a production workload, evaluate:

- Authentication and authorization for every application operation.
- CSRF and same-origin policy for the actual deployment topology.
- WSS, reverse-proxy upgrade handling and proxy idle timeouts.
- Session admission/rate limits and memory budgets.
- Queue and message limits under realistic load.
- Session retention aligned to product behavior.
- Process restart and deployment behavior.
- Shared-state semantics across replicas.
- Logging, metrics, tracing and privacy-safe diagnostics.
- Graceful shutdown under active sockets and capability work.
- Package/protocol version compatibility during rolling deployments.
- Failure handling when the browser is offline or the server restarts.

The experimental status must remain explicit until these concerns have been evaluated against real workloads.
