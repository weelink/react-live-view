# 05 — State model and scopes

## 1. Two separate state mechanisms

React Live View deliberately exposes two different mechanisms:

- useSyncState synchronizes one state binding between a Server Component and a Client Component inside one Session.
- useSyncReducer shares reducer state between multiple server-side Sessions, within a selected server-side execution scope.

They solve different problems and must not be conflated.

Ordinary useState and useReducer remain local to the React runtime in which the component executes.

## 2. useSyncState: owner and replica

A synchronized state binding represents one current value shared by corresponding hooks in the server and browser runtimes of one Session.

~~~tsx
const [count, setCount] = useSyncState(0, { id: 'counter' });
~~~

The same binding ID refers to the same logical binding in that Session. IDs must be unique within the Session; explicit IDs are used when separate corresponding components need to refer to the same binding. When no explicit ID is supplied, the runtime generates a React-stable hook identity.

Ownership follows execution location:

- A binding created by a Server Component is server-owned.
- A binding created by a Client Component is browser-owned.

The owner stores the authoritative value and revision. The other runtime stores a replica. The replica may display a local optimistic value and proposes committed values to the owner. The owner accepts or rejects a proposal according to the last authoritative revision it knows, then publishes its authoritative snapshot. The owner always wins conflicts.

The protocol sends complete state values, not a durable log of individual operations. Multiple local commits can produce proposals based on the same last-known revision. Stale proposals are ignored by the owner; stale publications are ignored by the replica.

A React commit, not an arbitrary render attempt, is the point at which the synchronization runtime observes a committed binding change. Aborted renders must not publish state.

## 3. useSyncState lifecycle and recovery

A binding follows its component and hook lifetime, not the lifetime of one socket. It is activated after a successful commit and unregistered when its component unmounts.

On connection attachment, the Session sends registrations for server-owned bindings. Browser-owned bindings register from the browser. On reconnect, the browser sends a complete inventory of its browser-owned bindings so the Session can reconcile current values and remove bindings that no longer exist in that browser runtime.

This is best-effort synchronization for current state. It is not event delivery, persistence, offline action replay, or a CRDT. The value must pass the protocol's JSON-compatible serialization boundary.

## 4. useSyncReducer: shared reducer state

useSyncReducer executes a pure synchronous reducer in one authoritative server-side registry. A dispatch submits an action to that registry, processes it in order, commits a new snapshot and notifies the Sessions subscribed to the binding.

~~~tsx
const [count, dispatch] = useSyncReducer(
  reducer,
  0,
  'application',
  { id: 'global-counter' }
);
~~~

The hook returns current state and an asynchronous dispatch function. A dispatch Promise resolves after the owning reducer has run, the new snapshot has been committed and subscribers have been notified.

Reducer functions must be deterministic, synchronous and side-effect-free. Perform database writes and other side effects in application handlers or explicit server capabilities, then dispatch a state action when appropriate. Do not put network calls, async work or impure behavior inside a reducer.

## 5. The three ranges

### browser

- One independent binding per Session/tab.
- Uses a React-generated hook identity; no explicit options object is required.
- The binding is owned by that Session's server-side reducer registry.
- Two tabs have independent state, even for the same user.

The name browser means browser-runtime/tab scope. It does not mean that the reducer executes in the browser.

### user

- One binding shared by Sessions that resolve to the same trusted user identity.
- Requires a non-empty explicit ID.
- Requires the DocumentHandler's resolveUser callback to return an authenticated, non-empty string.
- Anonymous Sessions cannot use the user range.
- Binding identity is namespaced by user ID and the supplied application-level ID.

The browser cannot choose the user ID. It is derived from the incoming HTTP request by trusted host application code and retained by the server Session.

### application

- One binding shared by all Sessions created by the same DocumentHandler.
- Requires a non-empty explicit ID.
- Is shared regardless of user identity.
- Is namespaced by the application ID supplied by the developer.

Application scope does not mean every Node process, every deployment replica or every application that happens to use the same string. It is in-memory scope within one DocumentHandler / SessionManager instance.

## 6. Initialization, registry and queues

The first Session that registers a user/application binding creates it and supplies the initial state. Later Sessions registering the same namespaced identity attach to the existing binding; their initial state and reducer function do not replace the first registration.

Corresponding hook instances must agree on reducer behavior and state/action shapes. Since TypeScript types do not exist at runtime, the framework cannot prove that two different JavaScript reducer implementations are semantically compatible.

Actions are serialized through one dispatch queue per execution context:

- One queue for each browser Session.
- One queue per authenticated user.
- One queue for the application registry.

This means two bindings in the same execution context also have a deterministic relative dispatch order. The current queue capacity is 64 pending operations. If the queue is full, dispatch rejects rather than growing memory without bound.

## 7. Lifetime and persistence

- Browser reducer bindings live with their Session.
- User and application reducer bindings live in the DocumentHandler's application runtime.
- Session expiry releases its local registry/subscriptions.
- Disposing the DocumentHandler releases all Sessions and shared registries.
- All reducer state is in-memory. A process restart loses it.
- A multi-process deployment does not share state unless the host application supplies an external coordination/persistence layer. Such a layer is not part of this hook's current implementation.

## 8. Choosing the right primitive

| Requirement | Appropriate primitive |
| --- | --- |
| Local component input, open/closed state, focus state | useState in the owning runtime |
| One value shared between corresponding server and client components within a Session | useSyncState |
| State isolated to one browser tab's server Session | useSyncReducer with browser |
| Shared server state between tabs for one authenticated user | useSyncReducer with user |
| Shared in-memory server state across all Sessions of one DocumentHandler | useSyncReducer with application |
| Durable business data, audit history, transactions or cross-node state | Database / external application service |

A shared reducer is not a database and must not become the source of truth for durable business records.

## 9. Ownership table

| State kind | Authority | Shared with | Durability |
| --- | --- | --- | --- |
| useState in Server Component | Server Session | No other Session | Session lifetime |
| useState in Client Component | Browser React component | Local Client Component tree | Browser component lifetime |
| Server-owned useSyncState | Server Session binding | Corresponding browser hook in same Session | Session/binding lifetime |
| Browser-owned useSyncState | Browser binding | Corresponding server replica in same Session | Browser runtime/binding lifetime |
| browser useSyncReducer | Session registry | Components in that Session | Session lifetime |
| user useSyncReducer | User registry | Sessions with same trusted user ID | DocumentHandler process lifetime |
| application useSyncReducer | Application registry | All Sessions in that handler | DocumentHandler process lifetime |

## 10. Invariants

1. Ordinary React state is not automatically distributed.
2. Every useSyncState binding has exactly one authoritative owner.
3. A replica cannot override a newer authoritative revision.
4. useSyncState is scoped to one Session, not a broadcast mechanism across tabs.
5. useSyncReducer state is owned by one server-side registry.
6. The user range requires trusted identity from the server request.
7. The application range is per DocumentHandler instance, not cluster-wide.
8. Reducers are synchronous and pure.
9. Dispatch ordering and queue limits are explicit.
10. Durable data belongs in application persistence, not these in-memory registries.
