# 7. Keep applications server-owned with optional client islands

- Status: Accepted
- Date: 2026-12-03

## Context

Some interactions benefit from browser execution, including DOM-heavy editors, maps, animations, and high-frequency input. Supporting browser execution for selected components does not require turning the entire application into a client-rendered React application. Client-centric applications are already well served by frameworks such as React Router and TanStack Start.

## Decision

The application root is always server-owned. Server components are the default application model. Whole-application client-side rendering is a non-goal.

A later extension will support explicit client component islands for functionality that benefits from browser-local React execution. A client island contains ordinary browser React component code and may use browser-compatible libraries.

Client boundaries require serializable props, initially limited to JSON values. Server callbacks and React Context do not implicitly cross the boundary. Build tooling must split client module graphs so server-only dependencies and secrets are not shipped to the browser.

Changing execution location is a remount, not live migration of hook state. State that must survive a boundary change needs an explicit serializable representation or external owner.

Client islands are a later milestone. Their future inclusion should not delay proving the server renderer, sessions, mutations, and transports.

## Consequences

- The framework remains focused on persistent server-driven React rather than competing as a general client-side application framework.
- High-frequency events inside an island can remain local instead of making server round trips.
- Only explicitly marked component graphs need browser bundling.
- Execution boundaries introduce restrictions around props, callbacks, Context, and state continuity.
- Developers retain ordinary React and library choices inside client components.

## Alternatives considered

### Support a whole-application browser entry point

This would duplicate the goals of established client-centric frameworks and weaken the project's server-driven focus.

### Migrate components transparently between server and browser

React fibers, hook state, closures, and resources cannot be transferred transparently. Explicit boundaries and remount semantics are more predictable.
