# 4. Separate session and connection lifetimes

- Status: Accepted
- Date: 2026-12-03

## Context

Browser connections are temporary. React component state should survive disconnects and reconnects, while transport workers and request resources must be cleaned up promptly. Long polling also requires multiple HTTP requests to participate in one logical connection.

## Decision

A session owns the persistent React renderer and has its own Effect `Scope`. A logical connection is a child scope of a session. Connection resources and workers end with that child scope; closing a connection does not close its session.

The initial model permits one active logical connection per session. A replacement connection receives a new generation identifier so stale connections cannot publish events or receive mutations.

Reconnecting performs an atomic attach and snapshot operation. After the snapshot boundary, subsequent commits are routed to the new connection. Mutations produced while disconnected are discarded rather than accumulated indefinitely because reconnect always uses a fresh snapshot.

Sessions have an explicit disconnected time-to-live and may also have capacity and absolute-lifetime limits. Removing or expiring a session closes its scope, unmounts React, and completes React effect cleanup. The initial session store is single-process and in-memory.

Individual HTTP requests used by SSE or long polling have request-scoped resources but do not independently own or terminate the logical connection.

## Consequences

- Temporary network failures do not reset component state.
- Abandoned sessions cannot retain React effects and application resources forever.
- Reconnect requires carefully coordinated snapshot revisions and connection generations.
- Passive React effect cleanup must be included in session-finalization tests.
- Server restarts and multi-node session recovery are outside the initial durability model.

## Alternatives considered

### Tie sessions to WebSocket lifetime

This simplifies ownership but loses state on every disconnect and does not fit request-based transports.

### Retain every mutation while disconnected

This permits patch replay but creates unbounded logs and unnecessary memory pressure. A full snapshot is a simpler recovery boundary.
