# Test Architecture

## Purpose

This document defines the testing strategy for `react-live-view`.

The goal is to maintain a clear separation between implementation-level tests and tests that verify the framework through its public API.

Tests should provide confidence at the appropriate level without unnecessarily duplicating implementation details.

## Testing principles

### 1. Test behavior at the lowest appropriate level

Each test should verify behavior at the narrowest level that provides meaningful confidence.

- Unit tests verify individual components and their contracts.
- Integration tests verify that multiple components work together.
- Browser integration tests verify the complete server-to-browser experience.

A higher-level test does not automatically make lower-level tests redundant.

### 2. Prefer public APIs for integration tests

Integration tests should use the same public APIs available to framework consumers.

For example:

- Server-side integration tests should prefer `createDocumentHandler`.
- Vite integration tests should use the `reactLiveView` plugin.
- Browser integration tests should exercise the browser client through its supported entry point.

Internal implementation imports are appropriate in unit tests when necessary, but should not become dependencies of public API integration tests.

### 3. Keep the public API independent of testing needs

Do not introduce public APIs, dependency injection points, or configuration options solely to make tests easier.

Use existing abstractions, test doubles, and in-memory implementations where possible.

A testing requirement alone is not sufficient justification for expanding the public API.

### 4. Avoid redundant tests, not overlapping coverage

Different test levels may exercise the same behavior intentionally.

For example, event dispatch can be tested directly at the Session level and again through the public runtime API.

The tests serve different purposes:

- The unit test verifies event dispatch semantics.
- The integration test verifies that the complete message and transport flow works.

Remove a test only when its responsibility is genuinely covered elsewhere at an equally appropriate level.

## Test levels

### Unit tests

Unit tests verify individual modules and their contracts.

They should:

- Exercise implementation details when those details define the module's responsibility.
- Use focused test doubles for external dependencies.
- Cover normal behavior, edge cases, and failure handling.
- Avoid starting unnecessary servers or involving unrelated framework layers.

Examples include:

- Protocol schemas and codecs.
- Host Tree operations and diffing.
- React renderer behavior.
- Session event dispatch.
- Session connection leases.
- WebSocket transport behavior.
- Browser client retry behavior.

### Component integration tests

These tests verify cooperation between closely related internal components.

They may use internal APIs when necessary, but should remain focused on a meaningful subsystem.

Examples include:

- Session management and resource lifecycle.
- Document rendering and Session lifecycle.
- Browser hydration and Host Tree updates.

### Public API integration tests

These tests verify that the framework works through its supported public interfaces.

They should avoid reaching into internal implementation modules.

Examples include:

- Rendering a document through `createDocumentHandler`.
- Connecting a transport to a Session through `DocumentHandler.connect`.
- Dispatching browser events through the transport.
- Receiving Host Tree updates after server-side React state changes.

The runtime integration tests should remain independent of the Vite plugin implementation.

### Vite integration tests

Vite integration tests verify the framework's integration with Vite itself.

They should exercise actual Vite behavior where that matters.

Examples include:

- SSR route handling.
- Browser client injection.
- Normal Vite asset and module handling.
- WebSocket connection and event delivery.
- Hot module replacement behavior.

### Browser integration tests

Browser integration tests verify the complete browser-facing behavior.

They should cover:

- Bootstrap handling.
- Browser session initialization.
- Host Tree hydration.
- Event forwarding.
- Applying server updates to the visible DOM.
- Connection and cleanup behavior where relevant.

Prefer public entry points where possible. Internal imports are acceptable when testing browser-specific behavior that has no suitable public entry point.

## Current test responsibilities

| Area                | Primary responsibility                                     |
| ------------------- | ---------------------------------------------------------- |
| Protocol            | Message validation, schemas and serialization              |
| Renderer            | Host Tree operations, snapshots, diffs and React rendering |
| Session             | Session lifecycle, event dispatch and connection leases    |
| Transport handler   | Protocol direction, message handling and connection errors |
| Document handler    | HTML generation and Session lifecycle                      |
| Browser client      | Bootstrap, WebSocket initialization and browser events     |
| WebSocket transport | WebSocket-to-transport adaptation                          |
| Vite plugin         | SSR integration, assets, WebSocket routing and HMR         |
| Runtime integration | Public runtime API and server-side event flow              |
| Browser integration | Hydration and visible DOM updates                          |

## Guidelines for adding tests

When adding a test, consider the following questions:

1. Which module or public contract owns the behavior?
2. Can the behavior be tested at the unit level?
3. Does the behavior involve cooperation between multiple components?
4. Is there already a test at the appropriate level?
5. Would a public API integration test provide additional confidence?
6. Does the test require a new abstraction, or can an existing interface be used?

Prefer adding a focused test to an existing suite when it belongs to that suite's responsibility.

Create a new suite when it introduces a distinct testing responsibility or requires a different test environment.

## Test maintenance

- Keep unit tests fast and deterministic.
- Avoid timing-dependent assertions where deterministic synchronization is possible.
- Keep test helpers close to the tests that use them.
- Share helpers only when they represent genuinely shared behavior.
- Do not expose test helpers as part of the public package API.
- Do not remove lower-level tests merely because a higher-level test exercises the same feature.
- Keep browser, runtime and Vite test responsibilities distinct.

## Guiding rule

**Test implementation contracts internally; test framework behavior through public APIs.**

The public API should remain small and independent of the testing architecture. The test architecture should adapt to the framework, not the other way around.
