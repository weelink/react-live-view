# Session Messaging Architecture

## Status

Proposed implementation architecture.

## Architectural intent

React Live View takes the runtime and communication model of Phoenix LiveView and uses React as its component model and renderer.

The goal is one React application that runs primarily on the server, not two cooperating application runtimes split between server and browser. React components and their server-side state define the application. The browser is primarily the interactive projection of that application, with an explicit escape hatch for client-side components and synchronized state.

This is an architectural direction, not a goal to reproduce every Phoenix abstraction. Phoenix Channels are useful inspiration, but React Live View should expose only the primitives its model needs.

## Core model

Each successful document request creates an independent Session for that browser tab. The Session owns that application's server-side React execution: its component tree, application state, renderer, Host Tree and lifecycle. A Session has one browser connection; separate tabs have separate Sessions.

The browser is primarily a projection of the server-rendered React tree. It applies Host Tree updates, captures user interactions and provides the limited client-side escape hatch for explicitly client-side components. It is not a second owner of the application's server-side logic or state.

### Session isolation across tabs

Every successful document GET request creates an independent Session. Two tabs belonging to the same user therefore have two independent server-side React runtimes:

- a separate React root and Fiber tree;
- separate component instances and ordinary React state;
- a separate renderer and Host Tree;
- a separate Session lifecycle and browser connection.

Sessions are sibling resources owned by the application runtime. They do not share a React tree or renderer. Cross-Session state synchronization never merges their component trees or ordinary React state.

Navigation in one tab consequently affects only that tab by default. An application may deliberately distribute an action through a shared reducer binding so other tabs respond, but each Session still updates and renders its own tree. Synchronizing route state, browser history or URL changes is application behavior, not an implicit framework feature.

## Existing WebSocket responsibilities

The WebSocket connects one Session to its browser and has three responsibilities:

1. **Host Tree projection:** deliver server-rendered components and Host Tree snapshots/commits so the browser can maintain its DOM projection.
2. **Client events:** deliver browser interactions to the server-side React event handlers belonging to that Session.
3. **Synchronized state:** carry the protocol messages used by `useSyncState` to synchronize explicitly selected state with the browser.

These are parts of the same React application runtime, not separate application systems. The Session's renderer and application state remain server-side. The browser holds the projection and the explicitly synchronized/client-side state required by the runtime.

### `useSyncState` is an explicit cross-runtime state binding

`useSyncState` is a distributed variant of React's `useState`. It lets corresponding hooks in the server and browser runtimes share one state binding within the same Session. It is not a general application store or a mechanism for communicating between Sessions.

Every binding has one authoritative owner, determined by where the owning hook executes: a Server Component owns server-side state, while a Client Component owns browser-side state. The other runtime maintains a replica. The replica can update its local value optimistically and propose that value to the owner; the owner decides whether to accept it and publishes the authoritative state. The owner therefore wins conflicts.

Corresponding hooks refer to the same binding through the existing shared hook identity mechanism. IDs must be unique within a Session; an explicit ID is needed when separate hook instances must refer to the same binding. The binding follows the React component and hook lifecycle, and is disposed when its component unmounts.

Ordinary `useState` remains local to its runtime. Use `useSyncState` only when a value genuinely needs to be available to corresponding components on both sides. It synchronizes current state, not an event history, and does not provide persistence or application-level conflict resolution. The WebSocket carries its proposal and publication messages as an explicit protocol; PubSub remains the separate mechanism for notifying other server-side Sessions.

## Responsibilities

### Session processing

A Session processes inputs that belong to its own server-side React application. Inputs can originate from:

- the browser connection, including client events and existing protocol control messages;
- shared reducer-state snapshots delivered to the Session;
- Session-local runtime work, such as timers or other internal events.

A Session-local inbox/dispatcher can provide a common, ordered ingress point for work addressed to that Session. It must preserve source distinctions and must not turn all WebSocket protocol traffic into generic application events. Shared reducer actions are processed in their selected execution context; they are not independently reduced by every Session. Only resulting state snapshots are delivered to subscribing Sessions.

The dispatcher is an internal processing mechanism. It does not replace the renderer, event dispatch, the Host Tree protocol or the `useSyncState` protocol. Existing protocol responsibilities remain explicit and retain their semantics.

### WebSocket transport

The WebSocket adapter handles the connection-specific protocol boundary:

- receives and validates browser protocol messages;
- routes client events to the originating Session's React event handlers;
- handles Host Tree snapshot/commit delivery;
- handles `useSyncState` registration and synchronization messages;
- sends Host Tree updates and synchronized-state updates to that Session's browser.

A browser event belongs to its originating Session. It is not automatically published to application PubSub. Application code may explicitly dispatch a shared reducer action as a consequence of handling that event.

## Shared reducer state

### Synchronization range and binding identity

`useSyncReducer` provides reducer state that can be shared across Sessions. Its API selects the synchronization range:

```tsx
const [localCount, dispatchLocal] = useSyncReducer(reducer, 0, 'browser');
const [userCount, dispatchUser] = useSyncReducer(reducer, 0, 'user');
const [globalCount, dispatchGlobal] = useSyncReducer(reducer, 0, 'application');
```

The third argument is a synchronization range, not a developer-defined scope name or state key:

- **`browser`:** the binding belongs to the current Session. Other tabs and users have independent state.
- **`user`:** corresponding hook instances share state across Sessions belonging to the same authenticated user.
- **`application`:** corresponding hook instances share state across Sessions in the same application, regardless of user.

The user identity is derived from trusted server-side authentication context. Application-wide participation is governed by the application's access policy; the range does not replace authorization.

Every `useSyncReducer` hook instance represents its own state binding, just as every `useReducer` call does. Two calls in the same component tree are independent even when they use the same reducer and initial state. For example, two rendered `Counter` instances have two independent counters. A corresponding hook instance in another Session resolves to the same shared binding when the selected range is `user` or `application`.

Binding identity must be reproducible for corresponding hook instances in independent server-side React roots. The current `useSyncState` implementation does not provide automatic cross-Session identity: it generates a random UUID when no explicit ID is supplied, and each Session owns a separate binding registry. We can reuse its binding ID type, store, registry and React subscription/lifecycle integration, but not its default UUID generation.

A focused test with the current renderer confirms that `useId()` returns matching IDs for equivalent component trees rendered in two independent roots, while distinct sibling component instances receive distinct IDs. All server renderer roots currently use the same React `identifierPrefix`, which is necessary for this result.

This makes React's `useId()` a candidate for automatic reducer-binding identity only when corresponding component trees remain structurally equivalent. The synchronization range determines the namespace in which that tree-derived identity would be resolved:

- `browser`: Session identity + `useId()`;
- `user`: authenticated user identity + `useId()`;
- `application`: application identity + `useId()`.

Follow-up tests expose an important limitation. When a root reorders keyed siblings, React preserves each mounted component's existing `useId()` value with that keyed instance. A second root mounted directly in the new order assigns IDs according to its own initial tree positions, so the IDs associated with the same keys differ. The same divergence occurs when a keyed sibling is conditionally inserted before an already-mounted component: the existing instance keeps its original ID, while a fresh root mounting the expanded tree from the start assigns a different ID to that component.

This means `useId()` only aligns corresponding hook instances when their tree positions and mount histories are compatible across Sessions. Keys do not make `useId()` an application-level identity: keyed component identity can survive reordering within one root without producing the same ID in a separately mounted root. Conditional branches and other Session-specific tree differences can similarly break correspondence. Keep `useId()` as a candidate only if the framework explicitly requires equivalent component trees across Sessions; otherwise a different stable identity strategy is needed.

### Execution contexts

The synchronization range also selects where reducer actions execute:

- `browser` runs in the originating Session's server-side React runtime;
- `user` runs in the shared User execution context for that authenticated user;
- `application` runs in the shared Application execution context.

A User or Application execution context is a lightweight server-side execution resource, not another React application runtime. It has no React root, Fiber tree, renderer, Host Tree or browser connection. Sessions remain independent; they submit actions to the selected context and receive state snapshots for their own local replicas.

Work submitted to the same execution context is serialized. In particular, user-scoped actions from all Sessions belonging to one user are processed in one well-defined order, and application-scoped actions are processed in one application-wide order. Different user contexts can make progress independently. The execution context is responsible for serializing work; individual hook bindings within it remain independent state values.

### Reducer initialization and registration

The first registration of a binding initializes it atomically with its reducer and `initialState`. Concurrent registrations are serialized by the selected execution context: one registration creates the binding, and subsequent registrations attach to the existing binding and receive its current state. Their `initialState` values do not overwrite it.

This is the same general contract developers already encounter with `useReducer`: `initialState` is an input to initialization, not a promise that the value returned by the hook will remain equal to it. Reducer execution may produce a different state. Developers should not rely on the returned state being identical to the supplied initial value.

The framework does not require initial values to be deterministic across Sessions. If two tabs independently evaluate `Math.random()`, `new Date()` or another initializer, the first registration wins and the other Session adopts the already initialized state. Applications that require a particular initial value should load or determine it through their normal application logic.

Corresponding hook instances across Sessions must use compatible reducer behavior and state/action contracts. The reducer is retained by the shared binding's execution context and runs there, not independently in every Session. Reducers should be pure, synchronous and independent of Session-specific closures. Function-reference equality is not the definition of binding identity; the developer is responsible for ensuring that corresponding hook instances represent the same reducer contract. Using different reducer behavior at corresponding hook locations is an application programming error.

The shared reducer state is in-memory runtime state, not a durable domain store. A preference or chat history that must survive application restarts still belongs in application persistence. The application loads appropriate initial state when the binding is first initialized and decides how durable changes are stored.

### `useSyncReducer` and dispatch

The proposed hook connects React's reducer model to the selected execution context:

```tsx
const [count, dispatch] = useSyncReducer(reducer, 0, 'user');

await dispatch({ type: 'inc' });
```

Unlike React's synchronous `useReducer` dispatch, `useSyncReducer` dispatch is asynchronous by design. The action is sent to another execution context, so the distributed nature of the operation is explicit in the API.

The flow is:

1. A Session calls `dispatch(action)`.
2. The action is submitted to the execution context selected by the synchronization range.
3. The context processes actions sequentially and runs the reducer exactly once for the corresponding binding.
4. After a successful reduction, the context updates the authoritative state and publishes a complete state snapshot.
5. Every subscribed Session updates its own local replica; its normal React renderer then updates that Session's Host Tree and browser.

The Session that submitted the action receives the resulting snapshot through the same subscription path as other Sessions. It must not also reduce the action locally. This avoids applying the same action twice.

The dispatch Promise resolves when the execution context has successfully processed the action and committed the resulting state. It does not wait for every subscriber to receive the snapshot or for every browser to render the resulting UI. State processing and UI delivery are separate events.

If the action cannot be accepted for processing, or if the reducer throws, the dispatch Promise rejects. A reducer failure leaves the previous authoritative state intact. It does not terminate the execution context, and subsequent actions can still be processed. Reducer exceptions are ordinary JavaScript errors propagated through the Promise; no separate reducer error protocol is required at the public API level.

The action's meaning, shape and consequences belong to the developer. The framework owns routing, serialization, state publication and subscription lifecycle. Reducers must not perform asynchronous work or side effects. Asynchronous business work belongs in application code, which dispatches a resulting action when that work completes.

A server-side dispatch API is also needed for application services and background work that do not run inside React components. It should submit actions to the same execution context and use the same ordering and error contract as hook dispatch.

### State snapshots and revisions

The execution context publishes complete state snapshots, not a stream of reducer actions to be replayed independently by every Session. Each successful state transition has a monotonically increasing revision within its binding.

A snapshot contains the binding identity, revision and complete current state. A Session applies a snapshot only when its revision is newer than the one it currently holds. Because each publication is a complete snapshot, an older or intermediate publication can be skipped when a newer snapshot is received; the latest snapshot supersedes earlier ones.

On subscription or reconnection, a Session obtains the current snapshot from the authoritative execution context. This makes resynchronization a request for current state, rather than a peer-to-peer search for another Session or replay of a durable event log.

The first implementation does not need a separate public resynchronization hook or a durable event log. If delivery is interrupted, the runtime can request or resend the latest snapshot. If the execution context itself no longer exists, the application initializes the binding again from its chosen source of initial state or persistence.

### Session inbox and dispatcher

Each Session owns a private inbox and dispatcher for work that belongs to its own server-side React application, including:

- browser-originated client events and their validated connection context;
- Session-local internal sources, such as timers or runtime work;
- shared reducer-state snapshots that update that Session's local replicas.

Shared reducer actions do not enter every Session's inbox for independent reduction. A dispatch is routed to its selected execution context, processed once there, and only the resulting state snapshot is delivered to subscribed Sessions.

The Session dispatcher does not replace the renderer, event dispatch, the Host Tree protocol or the `useSyncState` protocol. It must not turn all WebSocket protocol/control messages into generic application events.

A Session processes its own work independently of other Sessions. A slow or failed Session must not block a shared execution context or unrelated subscribers; per-subscriber delivery is isolated from action processing.

## Message model and trust boundaries

The internal message model distinguishes actions submitted to a shared execution context from state snapshots delivered to Sessions. It also retains the source of each operation for validation, authorization and diagnostics.

Conceptually:

```ts
type SharedReducerAction = {
  readonly source: 'session' | 'application';
  readonly sessionId?: SessionId;
  readonly binding: ReducerBindingId;
  readonly action: unknown;
};

interface ReducerStateSnapshot {
  readonly binding: ReducerBindingId;
  readonly revision: number;
  readonly state: unknown;
}

type SessionApplicationMessage =
  | {
      readonly source: 'client';
      readonly connection: SessionConnectionLease;
      readonly message: ClientApplicationMessage;
    }
  | {
      readonly source: 'reducer-state';
      readonly snapshot: ReducerStateSnapshot;
    }
  | {
      readonly source: 'internal';
      readonly payload: InternalMessage;
    };
```

This is an architectural sketch, not a committed public API. The concrete types should be derived from the runtime protocol and Effect service boundaries during implementation.

The dispatcher and execution context must preserve source distinctions:

- Client messages are untrusted input. They must be protocol-validated and checked against the active connection lease.
- Actions submitted by a Session must be associated with that Session's authenticated identity and permission to use the corresponding binding.
- Server-side application actions are trusted as to their origin, but still require application-level authorization and domain validation where appropriate.
- State snapshots are generated by the authoritative execution context and are valid only for the matching binding identity and revision.
- Internal messages follow their own lifecycle and error-handling rules.

Application payloads are interpreted by the developer's application code. The framework validates its own protocol envelope and synchronization-range access, but application-specific action schemas, action meaning, domain rules and side effects remain application responsibilities. The framework does not require developers to distinguish commands from events.

## Outbound messages

Session output remains private to that Session. Host Tree commits, snapshots and `useSyncState` protocol updates are sent through that Session's WebSocket connection.

A shared execution context publishes its state snapshot to the server-side Sessions subscribed to the corresponding binding. Applying the snapshot updates each Session's local reducer replica; the normal renderer commit path then sends any resulting Host Tree changes over that Session's own WebSocket. Shared-state publication does not directly update browser clients.

## Lifecycle

Shared reducer bindings and their execution contexts follow the existing Session and WebSocket lifecycle mechanisms rather than introducing an unrelated retention system.

- A `browser` binding belongs to one Session and is disposed with its hook/Session lifecycle.
- A `user` binding is shared by the active Sessions of one authenticated user. Closing one tab removes that Session's subscription but does not dispose state still used by another tab.
- An `application` binding is shared by the application's active Sessions. Closing one Session removes only its subscription.
- When the last relevant Session/connection is gone, cleanup follows the same lifecycle and retention behavior already used for WebSocket-backed runtime resources. A new Session can initialize the binding again after the prior resource has been disposed.
- Application disposal closes shared execution contexts and Sessions through the application runtime's resource lifecycle.

The implementation should reuse the established connection lease, cleanup and resource-finalization behavior. It should not invent a separate idle timeout or retention policy solely for reducer state.

## Ordering, concurrency and backpressure

Actions submitted to the same execution context are processed serially. This gives user-scoped actions from all tabs of one user a single order, and application-scoped actions a single application-wide order. Different user execution contexts can progress independently. Reducer bindings remain independent even when they share an execution context.

The reducer runs once per accepted action, synchronously, in processing order. After a successful reduction, the context advances the binding revision and publishes a complete state snapshot. Subscribers do not independently execute the same actions, so they cannot diverge because of different action-delivery order.

A snapshot revision identifies the version of authoritative binding state, not a durable event offset. Subscribers ignore snapshots older than their current revision. A newer full snapshot supersedes intermediate snapshots, so receiving every intermediate state publication is not required for convergence while the execution context remains available.

This does not provide durable delivery of actions. An action rejected before acceptance (for example, because a bounded execution-context mailbox is full) must cause the dispatch Promise to reject and must not be silently dropped. Once accepted and successfully reduced, its result is represented in the current snapshot.

Execution-context action queues and per-Session subscriber delivery must be bounded. Session delivery must not block action processing or other subscribers indefinitely. Because state publications are complete snapshots, queued snapshots for the same binding may be coalesced to the newest revision. If a Session cannot receive the latest snapshot, it is marked as needing resynchronization and obtains the current snapshot again when its delivery path is available or it reconnects.

Transport write backpressure remains isolated to the Session's connection sender. A slow or disconnected Session must not stall state transitions for other subscribers.

## Explicit non-goals for the first implementation

- Distributed execution contexts or PubSub across Node.js processes or machines.
- Durable message storage, action replay or exactly-once delivery.
- Automatically broadcasting all client messages.
- Replacing `useSyncState` or its explicit browser synchronization protocol with shared reducer state.
- Treating the browser as a second server-side application runtime.
- Sharing a React root, Fiber tree, renderer or component state between tabs.
- Creating a separate User Session or Application Session React runtime. Shared execution contexts are lightweight application-runtime resources, not React Sessions.
- Automatically synchronizing navigation, URL state or browser history between tabs.
- Making shared reducer state a replacement for application persistence or a durable domain store.
- Routing every WebSocket protocol/control message through the application inbox without a demonstrated need.
- Introducing implicit retries or side effects inside reducers.

## Implementation sequence

1. Preserve and test the existing boundary: one independent server-side React root, Fiber tree, Host Tree and browser connection per tab.
2. Reuse the existing `useSyncState` binding store, registry and lifecycle integration; establish whether `useId()` is sufficient under the framework's Session-tree constraints, and define another stable identity strategy if corresponding trees may differ.
3. Define the synchronization-range namespaces (`browser`, `user`, `application`) and derive user/application identity from trusted server context.
4. Implement the shared execution contexts and their serialized action processing, keeping reducer bindings independent within each context.
5. Define initialization, reducer-contract expectations, dispatch Promise semantics, failure propagation and lifecycle integration with existing WebSocket/Session resources.
6. Publish complete, revisioned state snapshots to subscribed Sessions, including subscription, reconnect and latest-snapshot recovery.
7. Connect each Session's local replica to the normal React renderer path without sharing React roots or Fiber trees.
8. Keep Host Tree delivery and `useSyncState` synchronization on their existing explicit protocol paths.
9. Add tests for identity across Sessions, binding isolation between hook instances, browser/user/application ranges, authorization, one-time reducer execution, ordering, cross-user concurrency, publisher update exactly once, initialization races, reducer failure, backpressure, snapshot coalescing, reconnect recovery, lifecycle cleanup and unchanged Host Tree/`useSyncState` behavior.

## Design principle

**React Live View is Phoenix LiveView's server-side application and communication model with React as its component model and renderer.** Each browser tab owns an isolated Session and React tree. The browser is that Session's Host Tree projection with explicit client-side and `useSyncState` capabilities. WebSocket carries the projection, client interactions and per-Session state synchronization. Shared reducer actions execute once in the context selected by their synchronization range; revisioned state snapshots are replicated into the independent React trees of corresponding Sessions. Synchronization never merges Sessions or their React trees.
