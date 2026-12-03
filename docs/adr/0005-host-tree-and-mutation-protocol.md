# 5. Use a Host Tree and commit-based mutation protocol

- Status: Accepted
- Date: 2026-12-03

## Context

The custom React renderer needs a host representation that can be inspected for snapshots and translated into browser updates. Browser events must reach current server handlers without serializing functions. React effects can also commit when no browser event is being processed.

## Decision

Maintain a server-side Host Tree containing stable node IDs, element types, serializable props, ordered children, text, and separately stored event handlers.

Support an initial set of host mutations:

- Insert a node at a position
- Remove a node
- Update props
- Update text
- Update registered event names

A full snapshot represents the complete current tree and is distinct from incremental mutations. Moving an existing node must not be treated as permanent removal, and permanent removal must clean up handlers for the removed subtree.

React commits are published as atomic batches. `resetAfterCommit`, or the corresponding pinned-version mechanism, notifies session infrastructure of a completed commit. Mutation delivery must not depend only on polling after incoming events because timers and React effects can commit independently.

The reconciler never writes directly to a transport. Session infrastructure owns commit delivery and bounded backpressure.

Snapshots and mutations carry revisions. Mutation messages identify their base and resulting revisions. Clients ignore duplicates and request a fresh snapshot after a gap or incompatible base revision. Incoming JSON and normalized browser event data are validated before reaching the renderer.

## Consequences

- Stable identity supports efficient updates and correct keyed-list behavior.
- Commit batches prevent browsers from observing partially applied React commits.
- Revision checks make recovery possible without assuming exactly-once delivery.
- Event callback replacement can avoid wire traffic when the registered event names do not change.
- The Host Tree and mutation logic can be tested independently of React, Effect, and network transports.

## Alternatives considered

### Send complete snapshots after every render

This is a useful correctness baseline but wastes bandwidth and loses the benefits of React's host-level reconciliation information.

### Let the reconciler send transport messages directly

This couples synchronous React commits to network lifecycle and error handling, making backpressure and reconnection significantly harder to reason about.
