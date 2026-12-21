# 01 — System architecture

## 1. Component map

React Live View consists of two packages and two execution environments.

~~~mermaid
flowchart TB
  subgraph Host["Host application"]
    HTTP["HTTP server, auth, APIs, persistence"]
    App["Application React component"]
  end

  subgraph Vite["@react-live-view/vite"]
    Plugin["Vite plugin"]
    Adapter["Node server adapter"]
    Transform["Client module transform and registry"]
    HMR["React Refresh / HMR"]
  end

  subgraph Runtime["@react-live-view/runtime"]
    DH["DocumentHandler"]
    SM["SessionManager"]
    SF["SessionFactory"]
    R["ReactRenderer + React Host Config"]
    HT["Host Tree / snapshots / diffs"]
    SH["Session transport handler"]
    State["Sync bindings and reducer registries"]
  end

  subgraph Browser["Browser tab runtime"]
    Entry["Injected client entry"]
    BC["Browser Session + WebSocket"]
    Projection["Host Tree store / React DOM projection"]
    Client["Client Components"]
  end

  HTTP --> Plugin
  App --> DH
  Plugin --> DH
  Plugin --> Adapter
  Plugin --> Transform
  Plugin --> HMR
  DH --> SM --> SF --> R --> HT
  SF --> State
  SM --> SH
  SH <-->|"versioned JSON over WebSocket"| BC
  HT -->|"HTML snapshot / mutations"| Projection
  Entry --> BC
  BC --> Projection
  Projection --> Client
  Adapter -->|"HTTP + WebSocket integration"| DH
~~~

The diagram is conceptual. The runtime package does not depend on Vite. Vite is an integration that supplies the HTTP document entry, module transformation, browser entry injection, WebSocket upgrade handling and production asset integration.

## 2. Package responsibilities

### 2.1 Runtime package

The runtime is the framework core and must remain independent of Vite and any specific HTTP server framework.

It owns:

- The Web Standard document request API.
- The application-scoped Effect runtime.
- Session creation, lookup, expiry and disposal.
- A persistent React renderer for every Session.
- The custom React Host Config and internal Host Tree.
- Host Tree snapshots, revisions, diffs and projection.
- Server-side event handler registrations.
- Client Component server capability retention and validation.
- Synchronized state bindings.
- Browser-, user- and application-scoped reducer registries.
- Navigation location state for each Session.
- Versioned protocol schemas, validation and JSON encoding.
- Ordered Session connection processing and scoped resource management.

The runtime should expose the smallest public API needed by integrations. Session internals, connection leases, Host Tree mutation details and transport callback mechanics are internal implementation contracts unless deliberately promoted.

### 2.2 Vite package

The Vite package is an adapter/build integration, not the owner of application state semantics.

In development it:

- Loads the configured application entry through Vite's runnable SSR environment.
- Installs React Refresh integration before Session renderers are created.
- Transforms use client modules into server-side component references in the SSR environment.
- Discovers client component exports and generates a browser resolver.
- Injects the browser entry into rendered HTML through Vite's HTML transform.
- Serves document requests through Vite middleware.
- Accepts the configured WebSocket path and adapts accepted WebSockets into Effect Sockets.
- Coordinates server and browser HMR.

In production it:

- Builds the server entry in a server environment.
- Discovers Client Components while building the server environment.
- Generates a statically analyzable browser registry for those exports.
- Builds the browser environment and emits the client manifest.
- Supplies a Node adapter that loads the server entry, renders documents, serves referenced client assets and accepts WebSocket upgrades.

Vite must not become the source of truth for Session state, reducer ownership or protocol semantics.

### 2.3 Browser runtime

The browser runtime owns:

- Reading and validating the bootstrap payload.
- Generating a browser-runtime identity for the current Window.
- Opening, supervising and closing the WebSocket.
- The browser Host Tree store and revision tracking.
- Hydration and updates through React DOM.
- Capturing supported remote events.
- Loading Client Component exports.
- Creating server-capability proxies for Client Components.
- Maintaining browser-owned synchronized state bindings.
- Reconciliation of browser-owned bindings on reconnect.
- Browser URL/history interactions.

It does not own Server Component state or server-side event handlers.

### 2.4 Host application

The host application remains responsible for:

- Creating/listening/closing the underlying HTTP server.
- Authentication and deriving a trusted user identity.
- Authorization inside granted server-capability functions and event handlers.
- Input validation and application-level business rules.
- Database persistence, transactions and external side effects.
- API endpoints and routes that the adapter does not handle.
- Operational deployment policy and process supervision.

## 3. Runtime object model

### Application / DocumentHandler

A DocumentHandler is created once for an application runtime. It owns one long-lived Effect ManagedRuntime and SessionManager. It accepts document GET requests, accepts internal Session socket attachments from the integration, supports shared reducer dispatch and provides deterministic disposal.

### SessionManager

A SessionManager owns multiple independent Sessions and their child scopes. It owns the shared in-memory user and application reducer registries. It also owns the mapping that turns one bootstrap document Session plus multiple browser-runtime identities into independent tab Sessions.

### Session

A Session is one browser tab's server-side application instance. It owns one React root/Fiber tree, renderer, Host Tree, Host Tree revision, location store, synchronized-state registry, browser-scoped reducer registry, active connection lease and a Session Effect scope.

### SessionConnection

A connection is a replaceable transport attachment. It does not own the Session's React state. A new accepted connection receives a new lease; old callbacks are ignored when the lease is no longer current.

### ReactRenderer

A renderer owns one React reconciler root and one Host Tree. It applies React commits to that tree and exposes controlled dispatch entry points for remote events and server capabilities.

### Shared reducer registries

The user and application registries are shared by Sessions managed by the same DocumentHandler. They contain state and queues, not React component trees. The browser range is held in each Session's own registry.

## 4. Ownership matrix

| Concern | Owner | Lifetime |
| --- | --- | --- |
| Application component reference | DocumentHandler / current app pointer | DocumentHandler |
| Sessions map and expiry | SessionManager | DocumentHandler |
| React root, Fiber and Host Tree | Session / ReactRenderer | Session |
| Current WebSocket attachment | Session | Connection attachment |
| Connection identity token and lease | SessionManager / Session | Connection attachment |
| User reducer binding | Shared user registry | DocumentHandler, in-memory |
| Application reducer binding | Shared application registry | DocumentHandler, in-memory |
| Browser reducer binding | Session registry | Session |
| Server-owned sync binding | Session registry | Component binding |
| Browser-owned sync binding | Browser runtime, mirrored by Session | Component binding / browser runtime |
| Client Component implementation | Vite-built/browser module graph | Browser module lifetime |
| Server capability function | Server Host Tree node | Committed node lifetime |
| HTML document | Browser document | Page lifetime |

## 5. Principal data flows

### Initial render

A host HTTP document request is adapted to Web Request, the DocumentHandler creates and renders a Session, then a committed Host Tree snapshot is serialized and projected to full HTML. Vite injects its client entry. No browser connection exists yet.

### Browser attach

The browser reads bootstrap data, generates its client ID and connects. The integration resolves the browser runtime to a concrete Session, adapts the socket to Effect Socket, and the Session sends its authoritative snapshot and server-owned synchronized binding registrations.

### Browser event

A browser callback extracts a bounded, serializable representation of the event. The runtime validates it, identifies the current node and handler, invokes the server handler in that Session's React root, and emits a Host Tree commit when React commits changes.

### Server capability call

A Client Component uses a proxy function for one server method supplied by its Server Component parent. The browser sends a call addressed to a Client Component node and method. The Session checks the current connection lease and current committed node/method, invokes the retained function and returns a sanitized result to the same active connection if it remains current.

### Shared reducer update

An action is queued and reduced once in the owning scope registry. The committed snapshot is published to subscribing Sessions. Each Session independently reconciles its own React root and emits its own Host Tree commit.

## 6. Dependency direction

Keep dependency direction deliberate:

- Runtime protocol schemas must not depend on Vite.
- Runtime React rendering must not depend on WebSocket implementation details.
- Session code should depend on a narrow transport interface, not Node's HTTP or ws package.
- Vite adapts Vite and Node primitives to runtime contracts.
- Browser projection consumes snapshots and messages, not internal server React objects.
- Host application business logic must be invoked through explicit event/capability interfaces.

A greenfield implementation should be able to test the runtime using in-memory/fake transports without starting Vite or a real HTTP server.

## 7. Extension rules

When adding a subsystem, identify its owner and lifetime before choosing an API. A feature should not add another global singleton or a second Session registry unless its sharing semantics are explicit.

A change that crosses package boundaries should first define a package-neutral contract. An adapter may implement that contract, but should not redefine it.
