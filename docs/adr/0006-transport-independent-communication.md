# 6. Make client-server communication transport-independent

- Status: Accepted
- Date: 2026-12-03

## Context

WebSocket is a natural fit for bidirectional LiveView traffic, but some deployments require SSE or long polling. SSE and request-based transports split downstream and upstream traffic across separate HTTP resources. The session model should not depend on socket-specific behavior.

## Decision

Define a logical bidirectional transport boundary with an inbound stream of validated client envelopes and an effectful outbound send operation. Transport implementations are scoped resources. React and session logic do not call WebSocket APIs directly.

Implement adapters incrementally:

1. In-memory transport for deterministic tests
2. WebSocket for the first real vertical slice
3. SSE for downstream messages with HTTP POST for upstream messages
4. Long polling for batched downstream messages with HTTP POST upstream

Use transport-neutral protocol concepts including session identity, connection generations, client event IDs, client sequence numbers, event acknowledgements, and server revisions. Retry handling must not assume exactly-once delivery. Duplicate events require deduplication, and duplicate or missing server revisions require idempotent application or snapshot recovery.

Transport adapters own heartbeat, reconnect, HTTP request, proxy, and framing details. Logical connections and sessions use bounded queues so slow clients cannot create unbounded memory growth.

Automatic WebSocket-to-SSE-to-long-polling fallback is deferred. Initial deployments select a transport explicitly.

## Consequences

- Applications use the same component and session semantics across transports.
- SSE and long polling can be added without redesigning session ownership.
- HTTP POST concurrency makes client event identity and ordering part of the core protocol rather than WebSocket-specific features.
- Long-poll request completion is not treated as connection termination.
- Each adapter must pass a shared conformance suite covering ordering, duplication, recovery, backpressure, and cleanup.

## Alternatives considered

### Build WebSocket assumptions into sessions

This reduces initial API surface but makes request-based transports require a later lifecycle redesign.

### Standardize on SSE only

SSE provides efficient downstream streaming but still needs an independent upstream channel and has authentication and proxy constraints that do not make it universally superior.
