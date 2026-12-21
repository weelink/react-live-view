# 00 — Product and design principles

## 1. Product definition

React Live View is an experimental server-driven UI framework built on React. It lets an application author ordinary React components while choosing the server as the default execution environment.

A browser normally receives HTML, JavaScript and a client-side application bundle. In React Live View, the application component tree is instead maintained by a persistent server-side React renderer. The browser displays the committed result and sends supported interactions back to the server. A small browser runtime updates the DOM projection and provides a deliberate escape hatch for components that need to execute in the browser.

The framework is inspired by Phoenix LiveView, but React remains the application component and lifecycle model. The purpose is not to imitate every Phoenix abstraction, nor to implement React Server Components as specified by React.

## 2. Primary actors

**Application developer** writes React components and configures the Vite integration. They decide which state remains local, which state is synchronized, which reducers are shared, and which work a Client Component may request from the server.

**Browser user** receives a document, interacts with it, may navigate, may disconnect temporarily, and may reconnect while the Session is retained.

**Host application** owns the HTTP server, authentication and authorization context, API routes, persistence and process lifecycle. React Live View integrates into that host rather than replacing it.

**Framework runtime** owns a Session's server React root, Host Tree, event bindings, protocol connection and lifecycle. It also owns shared in-memory reducer registries within one DocumentHandler.

## 3. Functional requirements

A conforming implementation must provide the following user-visible behavior.

### 3.1 Server-first React

- A successful document GET creates an isolated Session.
- The configured application component executes in a persistent server-side React root.
- React state, effects, contexts, reconciliation and component lifecycle for Server Components remain on the server.
- A supported browser interaction is captured and delivered to the corresponding current server handler.
- A successful React commit is represented as Host Tree changes and delivered to the browser.

### 3.2 Complete document rendering

- The application renders the complete HTML document: one html root containing one head followed by one body.
- The framework validates document structure and injects its own bootstrap payload and client entry.
- The browser can reconstruct the initial rendered document without rerunning Server Components.
- Hydration must use a projection compatible with the HTML produced for that same Host Tree snapshot.

### 3.3 Session and connection lifecycle

- Every independent browser runtime (normally one tab) has its own server React root and Session.
- A temporary transport interruption does not immediately destroy the Session.
- A reconnect from the same browser runtime resumes the same retained Session.
- A different browser runtime created from duplicated document contents receives a separate Session.
- An expired Session is terminal; the browser must not assume its server-side component state still exists.

### 3.4 Explicit browser components

- A module marked with the use client directive executes in the browser, not in the server React renderer.
- Server Components may render those component exports as references.
- The browser hydrates the Client Component while preserving its server-rendered children until the module is loaded.
- Client Component hooks and event handlers run in the browser and receive normal browser React events.
- Server work is available only through explicit capabilities granted by a Server Component.

### 3.5 State sharing

The framework provides two different state tools because they solve different problems:

- useSyncState shares one state binding between corresponding components on the server and browser within a Session. Exactly one runtime owns the authoritative value.
- useSyncReducer shares reducer state across the selected range: browser (one Session), user (all Sessions for one trusted user identity), or application (all Sessions created by one DocumentHandler).

The framework must not silently turn ordinary useState into distributed state.

### 3.6 Navigation

The framework provides Session-scoped location state and navigation commands. A browser navigation changes the current URL and informs that Session. A server navigation command asks the browser to update its URL.

The framework does not currently provide a complete first-party route matcher, route loaders, request-aware route rendering or route-level data orchestration.

## 4. Non-functional requirements

A greenfield implementation should treat these as system requirements, not later polish:

- **Isolation:** state, React roots, Host Trees, event handlers and connection leases must not cross Session boundaries.
- **Determinism:** protocol messages and reducer actions must have explicit ordering semantics.
- **Boundedness:** untrusted messages, queues, pending calls and buffered transport data need explicit limits.
- **Recoverability:** the browser must detect protocol gaps and obtain an authoritative Host Tree snapshot.
- **Type safety:** public APIs and wire schemas should be strongly typed, while runtime validation remains mandatory at trust boundaries.
- **Resource ownership:** every socket, Fiber, queue, React root, timer and registry must have an explicit owner and disposal point.
- **Observability:** errors must be reportable without leaking arbitrary application internals to the browser.
- **Build consistency:** development and production must resolve the same Client Component exports and preserve the same execution boundary.
- **Testability:** architectural claims must be protected by tests at unit, integration and real-browser levels.

## 5. Design principles

### React owns component semantics

React is responsible for component lifecycle, hook semantics, reconciliation and commits. The framework must not implement an alternate component lifecycle.

### Effect owns resource and process lifecycles

Effect is responsible for application scopes, Session scopes, connection fibers, queues, resource acquisition and release, and concurrent work. Effect should not become an alternative React renderer.

### Execution location determines local ownership

Server Components own ordinary server React state. Client Components own ordinary browser React state. Cross-boundary state is explicit and has an owner/replica relationship.

### A Session is a runtime boundary

A Session is not merely a WebSocket. It is the lifetime of one server-side React application instance for one browser runtime. A WebSocket is an attachment to that Session and can be replaced.

### The Host Tree is not the protocol

The Host Tree is an internal committed rendering model. A separate serializable snapshot and explicit protocol schema define what may cross the network.

### The browser is not a second server application

The browser owns the actual DOM and Client Components. It does not rerun Server Components or own their hooks and handlers.

### Server capabilities are least-authority interfaces

A Client Component receives only the methods explicitly supplied by its Server Component parent. It does not receive a general RPC endpoint, server module loader or arbitrary function invocation mechanism.

## 6. Explicit non-goals of the current baseline

The following are not provided and must not be implied by the API:

- A complete first-party server router, route matching or route loaders.
- React Server Components / Flight compatibility.
- Streaming Suspense across the server/browser boundary.
- Durable Sessions, persistence of Session state or recovery after process restart.
- Durable offline event queues or replay of in-flight server calls.
- Generic RPC or browser-selected server function/module invocation.
- Automatic authorization, validation, database transactions or side-effect management for application code.
- Cross-process or multi-node reducer synchronization.
- Multiple simultaneously active WebSocket connections attached to one Session.
- Automatic global state conflict resolution beyond the documented owner/replica and reducer semantics.
- A framework-managed database or authentication system.

## 7. Decisions versus implementation freedom

The team must preserve the observable contracts and invariants in this handbook. It may choose internal data structures, module boundaries, names, dependency injection strategy and Effect composition style.

A change to Session identity, Host Tree serialization, ownership, protocol direction, Client Component semantics or reducer scoping is an architectural change. It requires an explicit design decision, compatibility analysis, updated tests and protocol/versioning review; it should not be hidden inside a refactor.

## 8. Success criteria

A fresh implementation is functionally credible when a team can demonstrate all of the following:

1. A page is rendered by a server React root and appears in a browser.
2. A browser event reaches the correct server-side React handler and a subsequent commit updates the DOM.
3. Two tabs show independent server-side component state.
4. A temporary disconnect and reconnect preserve the same Session while retained.
5. A duplicated tab receives a different Session.
6. A Client Component uses browser state and browser events while its server-supplied children remain visible during load.
7. A Client Component can invoke only its declared server capability, and an asynchronous result returns to that caller.
8. The three reducer ranges behave as documented.
9. A Host Tree revision gap can be recovered with a full snapshot.
10. Development HMR and production builds resolve both sides of the component graph correctly.
11. CI can validate lint, types, unit/integration tests, browser tests and production builds.
12. Release automation versions the packages consistently and a deliberate release publishes the intended artifacts.
