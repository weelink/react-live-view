# 2. Execute a persistent React tree on the server

- Status: Accepted
- Date: 2026-12-03

## Context

The framework should let developers write ordinary React function components and JSX while keeping component execution and state on the server. A session must retain its component tree across renders and temporary disconnects. React Server Components do not provide this persistent, stateful execution model.

## Decision

Build a custom renderer with `react-reconciler`. Each session owns a persistent React root whose host environment is a framework-owned Host Tree rather than a browser DOM.

The initial programming model supports ordinary function components and core hooks such as `useState`, `useReducer`, `useEffect`, and `useLayoutEffect`. React owns component state and reconciliation. Component state must not be duplicated into Effect `Ref` values or a separate application store.

The renderer will use React's mutation mode. Exact `react` and `react-reconciler` versions will be pinned, and version-sensitive APIs such as synchronous root updates, work flushing, and event flushing will be isolated behind an internal adapter.

The initial compatibility contract excludes portals, Suspense, transitions, hydration, and DOM-compatible refs. Server-side refs refer to custom host instances, not `HTMLElement` objects. Browser-only libraries are not automatically compatible with server components.

## Consequences

- Developers can use familiar component composition and hook-based state without moving component code to the browser.
- Persistent React effects require deterministic session unmounting and cleanup.
- `react-reconciler` is experimental and does not follow React's normal stability guarantees, so upgrades require adapter review and compatibility tests.
- The framework must explicitly document which React features it supports rather than claiming complete React compatibility.
- Server components cannot directly access `window`, browser DOM APIs, or browser-only refs.

## Alternatives considered

### Serialize a framework-specific UI tree from pure render functions

This is simpler but replaces ordinary stateful React components with a separate view programming model.

### Synchronize server state into client-rendered React

This creates a live-state library rather than a server-driven React renderer.

### Build on React Server Components

RSC does not supply the required persistent component lifecycle, stateful sessions, or LiveView-style event model.
