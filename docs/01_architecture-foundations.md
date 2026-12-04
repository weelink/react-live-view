# Architecture Foundations
## React Execution and State Synchronization

**Status:** Initial architectural proposal  
**Stage:** Greenfield design  
**Language:** English

---

## 1. Vision

The framework aims to bring the React programming model to a server-driven, persistent UI architecture.

Developers should be able to use familiar React concepts:

- Function components
- JSX
- React Hooks
- React Context
- React component composition

The primary execution environment is the server. React components are rendered and maintained on the server, while a lightweight browser runtime applies updates to the DOM and forwards user interactions.

The architecture is inspired by server-driven UI systems such as Phoenix LiveView, while retaining React as the application programming model.

The framework must make the distributed nature of the application explicit. Server and browser execution are separate environments with different responsibilities, lifecycles, and state ownership.

The goal is not to hide this distinction, but to provide an ergonomic and predictable programming model around it.

## 2. Core Design Principles

### 2.1 React remains the application programming model

Application developers should primarily write ordinary React function components.

The framework should avoid introducing a parallel component model or requiring developers to learn an entirely new rendering abstraction.

### 2.2 Server-side execution is the default

Components are server-rendered unless explicitly declared otherwise.

The server maintains the persistent React component tree and is responsible for reconciliation and rendering.

The browser does not maintain a duplicate React tree for server components. It maintains a representation of the rendered UI and applies updates received from the server.

### 2.3 Client-side execution is explicit

Components can opt into browser-side execution through a client module boundary, for example:

```tsx
"use client";
```

Client components execute in the browser and have their own React lifecycle.

They are not executed by the server React renderer.

The exact module-boundary and bundling semantics must be defined by the build system.

### 2.4 Execution determines state ownership

The execution environment of a component determines the default ownership of its synchronized state.

- Server components own their state on the server.
- Client components own their state in the browser.

The framework should not require developers to configure this ownership manually for ordinary use cases.

### 2.5 Distributed execution must remain explicit

The framework must not pretend that server and browser execution happen in the same process.

Network latency, disconnections, asynchronous updates, stale messages, and concurrent changes are fundamental aspects of the architecture.

The framework should provide sensible defaults while allowing developers to make application-specific decisions.

## 3. React Execution Model

### 3.1 Server components

Server components are executed by a persistent React renderer built using `react-reconciler` and a custom Host Config.

The server owns:

- Component instances
- React state and hooks
- React Context within the server tree
- Reconciliation
- Component lifecycle
- Rendering and Host Tree mutations

The browser receives the resulting UI representation through the framework protocol.

A server component is not rendered again in the browser.

### 3.2 Client components

Client components execute in the browser using React's normal client-side rendering capabilities.

They own their own:

- Component instances
- React state and hooks
- Browser-side lifecycle
- Browser-specific functionality

Communication between client and server is handled through explicit framework synchronization and event mechanisms.

### 3.3 Execution boundaries

A component's execution environment is an architectural boundary.

This boundary determines where its React lifecycle runs and where its locally owned state lives.

The build system and runtime must preserve this distinction.

## 4. State Synchronization

State synchronization is a central framework capability.

The same synchronization API should work in both server and client components.

The execution environment determines which side owns the state and therefore which side is authoritative.

### 4.1 The `useSyncState` concept

The proposed API follows the familiar React state pattern:

```tsx
function Counter() {
  const [count, setCount] = useSyncState(0);

  return <div>{count.value}</div>;
}
```

The hook returns:

1. A synchronized state object.
2. A setter for requesting or performing state changes.

The synchronized state object exposes more than a plain value.

Its proposed shape includes:

```ts
interface SyncedState<T> {
  value: T | undefined;
  optimisticValue: T | undefined;
  status: SyncStatus;
  clock: number;
}
```

This is a conceptual interface, not a finalized public type.

The state object allows developers to choose how much synchronization information they need.

For example:

```tsx
const [theme, setTheme] = useSyncState("light");

const displayedTheme =
  theme.optimisticValue ?? theme.value;
```

Alternatively, a component can use only the last confirmed value.

### 4.2 Ownership and authority

The component execution environment determines which side is authoritative.

**Server component:**

```tsx
function Counter() {
  const [count, setCount] = useSyncState(0);

  return <div>{count.value}</div>;
}
```

The server is authoritative.

- Server-side changes are authoritative.
- Client-side changes are communicated to the server.
- Conflicting changes are resolved in favor of the server.

**Client component:**

```tsx
"use client";

function Counter() {
  const [count, setCount] = useSyncState(0);

  return <div>{count.value}</div>;
}
```

The browser is authoritative.

- Client-side changes are authoritative.
- Server-side changes are communicated to the client.
- Conflicting changes are resolved in favor of the client.

This establishes a consistent ownership rule without requiring per-hook configuration.

### 4.3 Optimistic state

The framework should distinguish between:

- The last confirmed synchronized value.
- A locally proposed optimistic value.

Optimistic updates should be supported by the synchronization infrastructure, but the framework should not dictate how applications use them.

For example, an application may choose to render the optimistic value immediately or wait until the change has been confirmed.

The framework is responsible for exposing sufficient information to make this decision.

### 4.4 Synchronization metadata

Updates require metadata to distinguish newer changes from stale messages and to handle concurrent updates.

Logical clocks, revisions, or other causal metadata may be used internally.

Lamport clocks and vector clocks have been considered, but no final choice has been made.

The initial implementation should favor the simplest mechanism that correctly handles the framework's ownership model.

### 4.5 Synchronization identity

Developers should not need to invent globally unique synchronization keys.

Each binding should have an identity managed by the framework.

A possible internal identity is derived from:

- The component instance.
- The hook position within that component.
- The lifetime of that component instance.

This identity must remain stable across ordinary rerenders and change appropriately when the component instance is replaced.

The exact identity mechanism remains an implementation detail to be designed.

## 5. Synchronization and React

`useSyncExternalStore` is a potential building block for integrating synchronized state with React.

A synchronization binding could be represented internally as an external store that provides:

- A stable snapshot.
- A subscription mechanism.
- State update operations.
- Processing of incoming synchronization messages.

React can subscribe to this store and schedule updates when its snapshot changes.

This is particularly interesting for server-side components because the synchronized state may be updated by external events, such as incoming WebSocket messages.

However, using `useSyncExternalStore` is not yet a finalized implementation decision.

The synchronization store must also have a stable identity and lifecycle independent of individual render executions.

## 6. State Synchronization and Event Communication

State synchronization and event communication should remain conceptually separate.

**State synchronization:**

- Represents the latest known state.
- Maintains a current value.
- Can coalesce intermediate updates where appropriate.
- Updates can trigger React rendering.

**Event communication:**

- Represents individual occurrences.
- Does not necessarily maintain a current state value.
- Requires explicit ordering and delivery semantics.
- Must not silently discard events through state-style coalescing.

Both mechanisms may share transport, serialization, validation, and error-handling infrastructure.

Their semantics should remain distinct.

## 7. Runtime and Lifecycle Architecture

The framework uses Effect as its application runtime.

Effect is responsible for:

- Application lifecycle
- Session lifecycle
- Connection lifecycle
- Resource management
- Concurrency
- Message processing
- WebSocket and HTTP integration

React remains responsible for component lifecycle and reconciliation.

The React renderer and synchronization protocol should remain independent of Effect-specific implementation details.

The Host Tree and protocol should be represented as ordinary TypeScript data structures.

### 7.1 Session and connection

A session owns the persistent server-side React tree.

A connection represents a temporary transport attachment.

Disconnecting a connection should not automatically destroy the session or its React state.

On reconnect, the browser receives a complete snapshot of the current Host Tree.

The initial implementation will support one active connection per session while keeping the architecture extensible to multiple connections.

## 8. Architectural Invariants

The following principles should guide implementation and future design decisions:

1. Server execution is the default.
2. Client execution is explicit.
3. A server component is not duplicated as a browser React component.
4. Component execution determines state ownership.
5. The authoritative side wins conflicting state updates.
6. Synchronization is explicit and has its own lifecycle.
7. Optimistic state is supported without prescribing application behavior.
8. Synchronization identities are managed by the framework.
9. State synchronization and event delivery have distinct semantics.
10. React manages component lifecycle; Effect manages application and resource lifecycle.
11. The browser runtime does not need to recreate the server React component tree.

## 9. Open Architectural Questions

The following areas require further investigation before implementation contracts are finalized.

### Synchronization protocol

- How are updates acknowledged?
- How are stale updates detected?
- What revision or clock mechanism should be used?
- How are optimistic updates confirmed or rejected?
- How are multiple outstanding updates handled?

### Initial synchronization

- How are initial values established?
- How are client-owned values restored after reconnect?
- How do we prevent late initial messages from overwriting newer local state?
- How should pending values be represented?

### Setter semantics

- What happens when the non-authoritative side invokes a setter?
- Does the setter return a promise?
- Does its completion indicate remote execution or confirmed synchronization?
- How should failures and timeouts be exposed?

### Client module boundaries

- What exactly does `"use client"` mean in the build system?
- How are client modules and their dependencies bundled?
- How are client-side components represented in the server Host Tree?

### External stores

- Should synchronized state always use an external store internally?
- What is the correct integration with React's `useSyncExternalStore`?
- How should store lifetimes relate to component and session lifetimes?

### Advanced synchronization

- Should document-like state use a separate synchronization mechanism?
- When would CRDTs or more sophisticated causal metadata be justified?
- How should multiple connections and multiple independent writers be handled?

---

## 10. Design Philosophy

The framework should provide sensible defaults without restricting developers who need more control.

It should preserve the ergonomics of React while making server/browser boundaries and distributed state behavior explicit.

The central architectural idea is:

**React components execute in a defined environment. That environment determines state ownership. The framework synchronizes state across the boundary while preserving the semantics of each execution environment.**

This is the foundation upon which the rest of the framework should be built.