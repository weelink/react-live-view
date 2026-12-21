# React Live View — Architecture & Engineering Handbook

**Status:** Current architecture reference  
**Baseline:** Repository state after the 0.1.0 version PR  
**Audience:** Engineers implementing or evolving React Live View from a greenfield repository

This handbook is the primary architectural and functional specification for React Live View. It is intentionally written at the system-contract level: it defines responsibilities, observable behavior, invariants, protocol semantics, lifecycle rules and acceptance criteria without prescribing a file layout or every implementation detail.

## Read this first

The project is an experimental server-driven React framework. Server Components execute in a persistent server-side React root. The browser receives a projection of their committed output, captures supported interactions, and sends them to that Session. Explicit Client Components run in the browser and can request narrowly granted server capabilities.

The central rule is:

> Each browser tab has an independent server-side React Session. Server Components are reconciled on the server. The browser owns the DOM projection and explicitly client-side component state. Cross-boundary behavior is explicit.

## Document map

| Document | Purpose |
| --- | --- |
| [00 — Product and design principles](00-product-and-design.md) | Product intent, functional requirements, non-goals and design rules. |
| [01 — System architecture](01-system-architecture.md) | Components, responsibilities, ownership and dependency boundaries. |
| [02 — Request, bootstrap and Session lifecycle](02-request-bootstrap-session-lifecycle.md) | Full HTTP-to-WebSocket lifecycle, tab identity, duplicate tabs, reconnect and expiry. |
| [03 — React renderer and Host Tree](03-react-renderer-and-host-tree.md) | React reconciler, Host Config, commits, snapshots, projection and hydration. |
| [04 — Client Components and server capabilities](04-client-components-and-server-capabilities.md) | Directive semantics, module boundary, browser execution and explicit server calls. |
| [05 — State model and scopes](05-state-model-and-scopes.md) | State ownership, useSyncState, useSyncReducer and scope semantics. |
| [06 — Wire protocol](06-wire-protocol.md) | Message catalogue, validation, direction, ordering, recovery and limits. |
| [07 — Vite, builds and HMR](07-vite-builds-and-hmr.md) | Development integration, client discovery, production builds and Fast Refresh. |
| [08 — Reliability, security and operations](08-reliability-security-operations.md) | Concurrency, backpressure, trust boundaries, lifecycle and known operational limits. |
| [09 — Testing and acceptance](09-testing-and-acceptance.md) | Test levels, required scenarios and release gates. |
| [10 — Release and npm distribution](10-release-and-npm-distribution.md) | Changesets, version PRs, GitHub releases and package publication workflow. |
| [11 — Greenfield delivery plan](11-greenfield-delivery-plan.md) | Suggested implementation order and collaboration model for a senior/junior team. |

## How to interpret this handbook

Three kinds of statements are deliberately distinguished:

- **Current contract** describes behavior present in the implementation and protected by tests at the baseline above.
- **Invariant** describes a property future implementations must preserve unless the architecture is deliberately redesigned.
- **Open / not implemented** describes a limitation or a design decision that must not be mistaken for an existing feature.

This handbook is based on the source, tests, package documentation and architecture notes in the repository. Where an older design note conflicts with the current source and tests, this handbook describes the current implementation. The older notes remain useful as design history, not as the normative specification.

## Scope of the baseline

The baseline includes:

- A server-side React renderer and per-tab Sessions.
- Full-document rendering and browser bootstrap.
- A WebSocket transport with a versioned JSON protocol.
- Host Tree snapshots and incremental mutations.
- Server-side remote event handlers.
- Explicit browser Client Components using the use client directive.
- Explicit asynchronous Client Component-to-server capabilities.
- useSyncState ownership and synchronization.
- Browser-, user- and application-scoped useSyncReducer bindings.
- Session-scoped URL synchronization and navigation hooks.
- Vite development integration, production builds and a Node HTTP adapter.
- State-preserving React Fast Refresh for compatible updates.
- CI, Changesets and a GitHub Release-triggered publishing workflow.

This is not a production-readiness certification. The project still labels itself experimental. See [08 — Reliability, security and operations](08-reliability-security-operations.md) for the limits that matter when evaluating deployment readiness.
