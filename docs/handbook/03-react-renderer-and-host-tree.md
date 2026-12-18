# 03 — React renderer and Host Tree

## 1. Why a custom renderer exists

Server Components must execute as ordinary React components while their output is represented in a framework-owned tree that can be serialized and projected into browser DOM.

React DOM is not the server runtime. The runtime uses React's reconciler package with a custom Host Config. This keeps React responsible for Fiber, hooks, state, context, reconciliation, lifecycle and commit scheduling while replacing the host environment.

## 2. One renderer root per Session

Every Session owns one persistent ReactRenderer. It owns:

- One React reconciler instance and root.
- One Host Container and mutable Host Tree.
- The current committed event handler functions.
- Server capability functions for currently committed Client Component nodes.
- Host Tree revision and snapshots (maintained by the Session layer).
- Context providers for synchronized state, reducer bindings and Session location/navigation.

Two tabs do not share a React root, Fiber tree, renderer or Host Tree, even when they belong to the same authenticated user. They may observe a shared reducer binding, but each Session receives the state change and independently renders its own tree.

The renderer must be long-lived across ordinary user events, state updates and reconnects. A reconnect attaches a transport to the existing renderer; it does not remount the application.

## 3. Host Config responsibilities

The current Host Config is a React 19 mutation renderer:

- Mutation support is enabled.
- Persistence and hydration support are disabled in the server reconciler.
- Host element instances and text instances are created by the runtime.
- Append, insert, remove and update operations mutate host instances.
- React calls resetAfterCommit after a commit; the runtime then commits those mutations into the Host Tree and publishes the committed tree.
- The root uses a concurrent React root tag.

The Host Config should remain intentionally small. React owns reconciliation; the Host Config translates React's host operations into the framework's host instances and committed tree.

Do not confuse server reconciler hydration with browser hydration. The server renderer does not hydrate DOM. The browser later hydrates a host-only projection using React DOM.

## 4. Internal Host Tree

The Host Tree is a committed rendering representation. It contains:

- Stable node IDs for the lifetime of a node.
- Element node tag names and host properties.
- Text nodes and text values.
- Child relationships and sibling order.
- Remote event handler functions held only on the server.
- Server capability functions held only on the server for Client Component nodes.

Host Tree node IDs are internal identity. A node ID remains stable while the node remains mounted; removing and recreating a node produces a new identity. IDs are not application keys and must not be used as authorization tokens.

The Host Tree is not serialized directly. It may contain functions and implementation-specific data that are not suitable for transport.

## 5. Snapshot as the transport boundary

A snapshot copies the committed tree into an immutable data-only shape. The current snapshot node variants are:

~~~ts
type HostNodeSnapshot =
  | {
      id: string;
      type: 'text';
      value: string;
    }
  | {
      id: string;
      type: 'element';
      tagName: string;
      props: SerializableProps;
      events: readonly EventBindingSnapshot[];
      children: readonly HostNodeSnapshot[];
    }
  | {
      id: string;
      type: 'client-component';
      componentId: string;
      props: SerializableProps;
      serverMethods?: readonly string[];
      children: readonly HostNodeSnapshot[];
    };
~~~

For regular elements the snapshot contains event binding references, not handler functions. For Client Components it contains a stable component identifier, serializable props, the names of explicitly granted server methods, and the server-rendered child snapshots.

Serializable property values are JSON-compatible primitives, finite numbers, dense arrays and plain objects. Unsupported values, cyclic objects and sparse arrays fail snapshot creation explicitly. Functions, symbols, undefined, BigInt, DOM objects and class instances are not silently dropped or stringified.

Server capability function bodies never appear in the snapshot. Only method names cross the boundary.

## 6. Initial document projection and hydration

The first page response uses React DOM Server to render a projection made only from host elements, text and framework bootstrap metadata. It does not execute application components a second time.

~~~mermaid
flowchart TD
  A["Server React root"] --> B["Committed Host Tree"]
  B --> C["Immutable snapshot"]
  C --> D["Host-only React element projection"]
  D --> E["React DOM Server HTML"]
  E --> F["Browser reads bootstrap"]
  F --> G["Validate snapshot and protocol"]
  G --> H["Host-only React element projection"]
  H --> I["hydrateRoot(document, projection)"]
~~~

The application must render exactly one html element whose direct document structure is one head followed by one body. The framework appends the reserved bootstrap script to body. The application must not render an element with the reserved bootstrap ID.

The browser reconstructs the same projection from the snapshot and calls hydrateRoot on the complete document. React DOM is the sole owner of browser DOM mutations. The framework must not independently patch the DOM.

For Client Component nodes, the projection initially renders their projected server children. After hydration, the browser resolves the component module and renders the Client Component with serializable props, a special server-capability proxy object, and the preserved children.

## 7. Event bindings

For Server Component host elements, functions passed as supported React event props are retained in the current server Host Tree node. The snapshot carries a stable event binding reference, currently derived from node identity and React prop name.

The browser attaches a local React callback to the projected host element. That callback captures a supported subset of the browser event and sends a client-event message. The server verifies:

- The binding reference is structurally valid.
- The target node still exists and is an element.
- The named handler is still present.
- The event type matches that React prop.
- The event target metadata corresponds to that node.

The event handler is invoked through the current Session renderer. If it updates React state, React reconciles and commits normally. A subsequent Host Tree change is sent to the browser.

The current set of remote event props is intentionally limited (click, input, change, submit, keydown and keyup). This is not a promise that every React synthetic event, event property or browser API can be serialized remotely.

A Client Component does not use this remote event path for its own handlers. It runs in the browser and receives real React DOM events.

## 8. Incremental commits and revisions

After a successful React commit:

1. The runtime creates a new immutable snapshot.
2. It diffs the previous snapshot against the new snapshot.
3. It creates a set of explicit mutations.
4. If the diff is non-empty, the Session increments its Host Tree revision and emits one commit message.

The current mutation variants are:

- insert a node and its subtree;
- remove a node and its subtree;
- move an existing node;
- set/remove element properties and optionally replace event/server-method metadata;
- update text.

Each commit has a commit ID and monotonically increasing Host Tree revision for that Session.

The browser HostTreeClient applies a commit only when its revision is consistent with the currently held projection. If it detects a revision gap or inconsistent mutation state, it requests a complete snapshot. A snapshot is the recovery authority; the browser must not attempt to guess missing mutations.

A newly attached connection receives a complete current snapshot rather than a replay of every missed commit.

## 9. React lifecycle and Effects

React hooks and component effects run in the Session's server React runtime for Server Components. Their lifecycle follows the mounted server React tree. Unmounting the application or closing a Session unmounts the React root and allows React to run effect cleanup.

Effect is responsible for owning the resources around the renderer, not for duplicating React's hook semantics. A Session's scope must release the renderer root and its external resources exactly once.

## 10. Renderer invariants

1. One server React root and renderer per Session.
2. React is the only reconciler of Server Components.
3. Host Tree updates are published only after React commits.
4. The Host Tree is internal; the snapshot is the serialized contract.
5. Functions never cross the snapshot boundary.
6. Browser DOM changes are performed by React DOM.
7. A new connection receives a current snapshot.
8. Stale event bindings and stale server capability nodes are rejected.
9. A browser revision gap is repaired by a full snapshot.
10. Closing a Session unmounts its React root and releases its scope.
