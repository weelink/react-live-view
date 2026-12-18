# 09 — Testing and acceptance

## 1. Testing philosophy

Test behavior at the lowest level that provides meaningful confidence, then add integration tests for the boundaries between subsystems. Test public behavior through public APIs; use internal imports for focused unit tests where that is the module's actual contract.

A browser test is not a substitute for a unit test of a protocol schema. A unit test is not proof that the browser, Vite module graph and WebSocket cooperate correctly.

## 2. Required test layers

### Unit tests

Verify contracts of individual modules, including:

- Protocol schemas, codecs and remote-event payload constraints.
- Host Tree insert/remove/move/update behavior.
- Snapshot validation and serialization failures.
- Snapshot diff generation and revision handling.
- React Host Config / renderer commit behavior.
- Event binding lookup and invalid/stale target rejection.
- Server capability node/method lookup and serializable arguments/results.
- Session connection lease replacement.
- Reducer binding semantics, reducer purity assumptions and queue ordering.
- useSyncState revision, ownership and lifecycle behavior.
- WebSocket reader/writer queues, payload limits and cleanup.
- Client Component directive parsing and export discovery.

### Subsystem integration tests

Verify cooperation among a few architectural components:

- DocumentHandler creates and closes Sessions.
- SessionManager retention and generation checks.
- Connection replacement and stale disconnect handling.
- Host Tree snapshot delivery and full-snapshot recovery.
- User/application reducer registry sharing and queue semantics.
- Navigation location propagation.
- Vite server middleware and WebSocket adapter lifecycle.

### Public API integration tests

Exercise supported package entry points rather than internal helper imports. Examples:

- createDocumentHandler renders a valid document and bootstrap payload.
- A connected browser event invokes a server handler and produces a Host Tree update.
- Server capabilities work through the DocumentHandler/Session/protocol path.
- Session retention allows reconnect and rejects expired Sessions.
- The Node adapter serves manifest assets and handles documents/WebSocket upgrades.

### Browser integration tests

Use a real browser engine for behavior that depends on React DOM, browser events, hydration or Vite's browser module graph.

Required scenarios include:

- Bootstrap payload is read and validated.
- HTML hydration does not introduce mismatches.
- A remote event reaches the server and a subsequent commit updates the visible DOM.
- Client Component module code and transitive hook imports execute in the browser.
- A Client Component's local state and real browser event object work, including preventDefault.
- A Client Component calls a server capability, receives its result and handles a failure.
- Duplicate tabs create independent Sessions.
- Reconnect uses the same browser identity and retained Session.
- Navigation updates URL and Session location.
- HMR preserves compatible state and falls back safely for incompatible updates.
- Production build resolves all discovered Client Component exports.

## 3. Core acceptance scenarios

These scenarios are the end-to-end proofs of the architecture.

| Scenario | Given | When | Then |
| --- | --- | --- | --- |
| Initial render | A configured document component | Browser requests the document | Server renders a Session and browser receives HTML plus validated bootstrap data. |
| Remote server event | A Server Component with supported event prop | User triggers the event | Current Session handler runs and resulting commit updates the browser DOM. |
| Tab isolation | One document is opened in two browser runtimes | Both runtimes connect | Each has its own server React root and ordinary component state. |
| Duplicate-tab isolation | Browser duplicates a document before/after connection | New Window starts | It receives a new client ID and independent Session. |
| Reconnect | A connected runtime temporarily loses transport | Same Window reconnects before retention expiry | Existing Session state is reused and current snapshot is sent. |
| Session expiry | A disconnected Session exceeds retention | Browser reconnects | No new Session is silently substituted for that client identity. |
| Client Component boundary | Server parent renders use client export | Browser hydrates | Server does not execute the Client Component module; browser does. |
| Server capability | Parent grants one method | Client calls that method | Only that current node/method is invoked and a serialized result is returned. |
| State synchronization | Corresponding hooks share an ID | Replica updates | Owner accepts/rejects by revision and publishes authoritative value. |
| Reducer ranges | Corresponding hooks use a scope | One Session dispatches | Only the intended Session/user/application group observes the state transition. |
| Host Tree recovery | Browser misses a commit | It observes revision gap | It requests and applies a complete current snapshot. |
| HMR | Compatible component changes | Vite updates module graph | Existing state is preserved where React Refresh compatibility permits. |
| Release | A changeset is merged | Version PR and release workflow run | Both packages receive compatible versions and release checks match the tag. |

## 4. Failure-path requirements

Positive tests are insufficient for a distributed runtime. Include negative coverage for:

- Invalid JSON and unsupported protocol version.
- Wrong message direction and incorrect owner role.
- Oversized and binary WebSocket frames.
- Unknown event binding, stale node ID and wrong event target.
- Unknown capability node, removed capability method and too many arguments.
- Non-serializable props, state, arguments or capability results.
- Old connection sending after a newer lease is attached.
- Old connection closing after a replacement is active.
- Full inbound/outbound queues and Session mailbox overflow.
- Reconnect after retention expiry.
- Expiry of a duplicated-tab Session while the original bootstrap Session remains active; the stale client must be rejected and must never attach to the original tab's Session.
- Anonymous use of user-scoped reducer state.
- Reducer exception and queue capacity exhaustion.
- Client Component export removed/changed in an HMR update.
- Disposal while socket acquisition or WebSocket shutdown is in progress.

Tests should prove both that a failure is reported and that the owning scope remains consistent or is correctly disposed.

## 5. Determinism

Prefer explicit synchronization barriers, deferred values, fake sockets and controlled test schedulers over arbitrary sleeps. Time-based Session retention tests should control time or use narrow, justified timing assertions.

Browser tests should wait for observable application state or protocol readiness, not fixed sleeps wherever avoidable. Parallel Vite test servers must use isolated dependency optimizer caches to avoid cache races.

## 6. CI and local verification

The current repository verification pipeline runs the following commands:

~~~sh
pnpm install --frozen-lockfile
pnpm --filter @react-live-view/vite exec playwright install --with-deps chromium
pnpm lint
pnpm typecheck
pnpm test
pnpm build
~~~

CI runs on Node 24, uses pnpm, installs Chromium and executes the same major verification steps on pull requests and pushes to main.

A documentation-only change does not require code tests to validate markdown semantics, but it should be checked for link correctness, Mermaid syntax and consistency with source contracts. A source change must add the appropriate tests and pass the full CI workflow unless a documented reason prevents a step from running.

## 7. Test organization and ownership

The source repository's test structure is a useful reference for subsystem ownership: protocol, renderer, Session, transport, document, navigation, synchronization, Vite adapter, Client Components and browser integration.

New tests should live with the behavior they protect. A test should not dictate public API shape or introduce a production dependency solely to make the test easy.

## 8. Definition of done for a feature

A feature is complete only when:

1. Its execution owner and lifetime are documented.
2. Its normal and failure semantics are specified.
3. Untrusted inputs are validated.
4. Resource ownership and cleanup are covered.
5. Unit tests cover local invariants.
6. Integration tests cover the relevant subsystem boundary.
7. Browser tests cover behavior that depends on browser/Vite/React DOM.
8. The handbook and public API docs are updated.
9. A changeset is included for a publishable package change.
10. CI passes and the PR states any intentionally untested behavior.
