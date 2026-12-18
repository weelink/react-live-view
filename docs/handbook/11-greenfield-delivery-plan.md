# 11 — Greenfield delivery plan

## 1. Purpose

This plan describes a sensible sequence for building React Live View from an empty repository. It defines dependency order and review checkpoints, not a mandatory source file structure.

The team is one experienced senior developer and one junior developer. Both understand React and Effect. The senior should own the cross-cutting architecture decisions and review boundaries; the junior should own well-bounded subsystem work with explicit contracts and tests.

## 2. Recommended implementation sequence

### Phase 1 — Architecture and executable contracts

Before coding, agree on:

- Product scope and non-goals.
- The distinction between application, Session and connection.
- Server-first React execution.
- Client Component semantics.
- Session identity and bootstrap handshake.
- Host Tree and snapshot boundary.
- Protocol versioning and validation strategy.
- State ownership and scope semantics.
- Resource lifetimes and error policy.
- Testing and release strategy.

Produce diagrams and acceptance scenarios first. Keep unresolved design choices visible.

### Phase 2 — Renderer and Host Tree

Implement the smallest vertical slice:

1. A custom React Host Config using React reconciler.
2. One persistent renderer root and Host Tree.
3. Host instances, stable node identity and commit processing.
4. Snapshot creation and strict serialization.
5. Snapshot projection into host React elements.
6. Server-rendered complete HTML and bootstrap payload.

Acceptance: a Server Component with state can render a complete document and produce a stable committed Host Tree. No WebSocket or Vite integration is needed yet.

### Phase 3 — Session and document lifecycle

Introduce Effect-owned application and Session scopes:

1. DocumentHandler and SessionManager.
2. SessionFactory and one renderer per Session.
3. Initial location and trusted user context.
4. Initial-connection and disconnected retention timers.
5. Connection-attempt tokens and Session leases.
6. Idempotent Session and application disposal.

Acceptance: a document GET creates a Session, failures clean up partial Sessions, and Session expiry releases all owned resources.

### Phase 4 — Protocol and transport

Define schemas and codecs before building higher-level behavior:

1. Versioned message envelope and strict JSON validation.
2. Host Tree snapshot and commit messages.
3. Remote event payload and event binding mapping.
4. Session connection handler and ordered ingress.
5. Bounded WebSocket reader/writer adaptation.
6. Snapshot recovery and stale connection rejection.

Acceptance: a browser can connect, receive a snapshot, trigger a supported remote event and observe a subsequent Host Tree commit.

### Phase 5 — Browser projection

Build the browser runtime:

1. Read and validate bootstrap JSON.
2. Generate per-Window client identity.
3. Create and supervise WebSocket connection.
4. Reconstruct the document projection and hydrate with React DOM.
5. Attach remote event callbacks.
6. Apply Host Tree mutations and request snapshots on gaps.
7. Reconnect with the same identity and reconcile state.

Acceptance: the browser can load a server-rendered page, interact with it, reconnect while retained and recover from a stale projection.

### Phase 6 — State primitives

Implement the state tools separately:

- useSyncState: owner/replica binding, revision semantics, registration, proposal, publication, unregister and reconnect reconciliation.
- useSyncReducer: one registry per browser Session, shared user and application registries, pure synchronous reducer, execution-context dispatch queues and subscriptions.

Acceptance: tests prove state ownership and scope isolation, including anonymous user rejection and separate tabs.

### Phase 7 — Client Components and server capabilities

Implement the browser module boundary:

1. Parse use client directives and explicit exports.
2. Replace SSR modules with server-side component references.
3. Generate the browser export registry.
4. Preserve server-rendered children until client module resolution.
5. Enforce serializable ordinary props.
6. Add local browser interaction behavior.
7. Add retained server capability functions and proxy calls.
8. Validate current node/method and connection lease before invocation/result.

Acceptance: a component marked use client and its transitive helpers execute in the browser; it can call one declared asynchronous server capability and receive a serializable result.

### Phase 8 — Vite development and HMR

Integrate after the runtime works independently:

- SSR module runner and development DocumentHandler.
- Virtual client entry and HTML injection.
- Client Component transform and discovery.
- WebSocket upgrade adaptation.
- React Refresh instrumentation in both environments.
- Server entry re-import, refresh scheduling and full-reload fallback.
- Awaitable cleanup on Vite shutdown.

Acceptance: source edits update compatible server and browser components without corrupting Session roots or confusing the Live View and HMR sockets.

### Phase 9 — Production build and Node adapter

Add separate server/client build environments, manifest generation and statically analyzable Client Component registry. Then add the Node adapter for the host HTTP server, assets, document requests, WebSocket upgrade and shutdown.

Acceptance: a clean production build can be served without the Vite development server.

### Phase 10 — Navigation, hardening and release

Add Session-scoped location/navigation; explicitly defer a complete route matcher until designed. Review queue bounds, message sizes, retention, authorization, proxy behavior, logging and operational metrics. Complete CI, Changesets and npm release automation.

Acceptance: all core scenarios in [09 — Testing and acceptance](09-testing-and-acceptance.md) pass, and the remaining production limitations are documented rather than hidden.

## 3. Senior/junior collaboration

The senior developer should own the architecture map and review decisions that cross subsystem boundaries:

- Session identity and connection lifecycle.
- React reconciler and Host Tree commit model.
- Protocol semantics and versioning.
- State ownership and sharing.
- Client/server module boundary.
- Effect scope/resource ownership.
- HMR and production build interactions.
- Security and overload policy.

The junior developer can own bounded tasks once the contract exists:

- Focused Host Tree operations and schema validation.
- Serialization and negative tests.
- Browser projection components.
- Queue and adapter tests.
- Reducer binding tests.
- Documentation examples and test fixtures.
- Package/release checks.

Ownership is not a hierarchy of importance. Every contribution should include a written contract, test plan and peer review. The senior should explain the invariant being protected, not merely request a code shape.

## 4. Parallelization rules

Good candidates for parallel work are subsystems with already agreed interfaces, such as:

- Protocol schema tests while the Host Tree model is stable.
- Browser projection work against a frozen snapshot schema.
- Reducer registry work independent of the Vite plugin.
- Package metadata and CI work once package boundaries are agreed.

Do not parallelize two changes that both redefine Session IDs, protocol envelopes, Host Tree snapshots or state ownership without a shared design decision. Those are architecture choke points.

## 5. Pull request discipline

Keep PRs narrow enough to review, but large enough to deliver a coherent behavior. For cross-layer features, prefer a vertical slice that includes:

- Runtime contract and implementation.
- Protocol changes, if any.
- Browser/Vite integration, if any.
- Unit and integration coverage.
- At least one end-to-end scenario where a real browser boundary is involved.
- Public API documentation and a changeset.

Use feature branches and PRs. Do not implement directly on main. Merge only after CI and review pass.

## 6. Architecture decision record (ADR) practice

Write a short ADR when changing an invariant or selecting between materially different architectures. Each ADR should record:

- Context and problem.
- Decision and rationale.
- Alternatives considered.
- Consequences and trade-offs.
- Migration/compatibility implications.
- Tests that prove the decision.

Do not create an ADR for every minor refactor. Use it for decisions that future contributors would otherwise have to rediscover.

## 7. Definition of project-level completion

A greenfield implementation is not complete merely because the demo renders. It is complete when the documented behavioral contracts can be reproduced from tests, production integration works, lifecycle cleanup is proven, and package/release behavior is verified. Any feature intentionally deferred must be recorded as an open limitation with a clear boundary.
