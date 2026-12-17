# @react-live-view/runtime

The server-side runtime for [React Live View](https://github.com/weelink/react-live-view), an experimental server-driven UI framework built on React.

The runtime provides the server-side React renderer, persistent Host Tree, Session lifecycle, document handling and the protocol used to synchronize browser interactions with the server.

> **Experimental:** APIs and protocol details may change. This package is not yet recommended for production use.

## Installation

```bash
pnpm add @react-live-view/runtime react react-dom
```

The runtime requires React 19.3 or later within the React 19 release line.

## How it works

React Live View keeps the Server Component React tree on the server.

- Server Components render and maintain their state.
- Event handlers execute on the server when browser interactions are received.
- React commits are applied to a persistent Host Tree.
- Host Tree updates are sent to the browser over a bidirectional transport.
- The browser uses React DOM to update the actual document.
- Client Component references are represented explicitly in the Host Tree protocol.

The runtime is server-framework-agnostic and uses Web Standard `Request` and `Response` objects for document handling. Its connection layer is implemented with Effect Socket; framework integrations are responsible for accepting WebSocket connections and adapting them to that internal connection layer.

For a ready-to-use Vite development integration, see [`@react-live-view/vite`](https://www.npmjs.com/package/@react-live-view/vite).

## Document handler

The main integration API is `createDocumentHandler`.

```ts
import { createDocumentHandler } from '@react-live-view/runtime';
import App from './App.js';

const handler = createDocumentHandler({
  App,
  onError(error) {
    console.error('React Live View error:', error);
  },
});
```

The returned handler exposes the following methods:

| Method           | Description                                               |
| ---------------- | --------------------------------------------------------- |
| `fetch(request)` | Creates a Session and returns the rendered HTML document. |
| `dispose()`      | Disposes the handler and its application runtime.         |

A successful `GET` request creates a new Session. The response contains the rendered document and the bootstrap data needed by the browser runtime.

The browser subsequently connects using the Session ID from that bootstrap data.

### Session retention

Sessions survive temporary connection interruptions so that the browser can reconnect without creating a new server-side React tree.

Session retention can be configured through `sessionRetention`:

```ts
const handler = createDocumentHandler({
  App,
  sessionRetention: {
    initialConnectionMs: 30_000,
    disconnectedMs: 30_000,
  },
});
```

- `initialConnectionMs` controls how long a newly created Session can wait for its first browser connection.
- `disconnectedMs` controls how long a disconnected Session is retained.

Both values default to 30 seconds.

### Transport integration

The runtime's Session connection handler consumes Effect Socket connections. The
connection entry point on `DocumentHandler` is an internal integration detail,
not part of the supported public API. In particular, the runtime no longer
exports the callback-based `DuplexTransport` interface, and
`handler.connect(sessionId, transport)` is not available.

Use a framework adapter to accept browser WebSocket connections and connect
them to the runtime. The supported Vite integration is provided by
`@react-live-view/vite`; its Node.js server adapter manages the WebSocket
server and Session connections for you. See the
[Vite integration documentation](https://www.npmjs.com/package/@react-live-view/vite)
for setup instructions.

When the application server shuts down, dispose the document handler:

```ts
await handler.dispose();
```

This closes the application runtime and the Sessions it owns.

## Synchronized state

The runtime exports `useSyncState` for sharing state between corresponding components in the server and browser runtimes.

```tsx
import { useSyncState } from '@react-live-view/runtime';

function ServerComponent() {
  const [count, setCount] = useSyncState(0, {
    id: 'application:counter',
  });

  return (
    <main>
      <p>Count: {count}</p>
      <button onClick={() => setCount((value) => value + 1)}>Increment</button>
    </main>
  );
}
```

A corresponding Client Component imports the hook from the browser entry point:

```tsx
'use client';

import { useSyncState } from '@react-live-view/runtime/client';

export function CounterDisplay() {
  const [count, setCount] = useSyncState(0, {
    id: 'application:counter',
  });

  return <button onClick={() => setCount((value) => value + 1)}>Count: {count}</button>;
}
```

Both hooks use the same binding ID to identify the shared state. IDs must be unique within a Session.

### **Ownership and synchronization**

Each binding has an owner and a replica:

- The owner maintains the authoritative state and revision.
- The replica maintains a local snapshot and can optimistically propose changes.
- The owner accepts proposals based on the revision they were created from.
- Accepted changes advance the authoritative revision and are published to replicas.
- Stale proposals are rejected.

The runtime handles this synchronization lifecycle. Components use the familiar React state API and do not need to manage protocol messages or revisions themselves.

### **API**

```typescript
useSyncState<T>(
  initialValue: T,
  options?: SyncStateOptions,
): [T, Dispatch<SetStateAction<T>>];
```

`SyncStateOptions`:

| Option | Type     | Description                                               |
| ------ | -------- | --------------------------------------------------------- |
| `id`   | `string` | Optional stable identifier shared by corresponding hooks. |

When no ID is provided, the runtime generates a unique identifier for that hook. Use an explicit ID when separate components must refer to the same binding.

The setter accepts either a value or an updater function, following React's `useState` conventions.

## Synchronized reducers

The runtime exports `useSyncReducer` for reducer state owned by a browser Session, an authenticated user, or the application.

```tsx
import { useSyncReducer } from '@react-live-view/runtime';

function SharedCounter() {
  const [count, dispatch] = useSyncReducer(
    (state: number, action: { type: 'increment' }) => (action.type === 'increment' ? state + 1 : state),
    0,
    'application',
    { id: 'shared-counter' }
  );

  return <button onClick={() => void dispatch({ type: 'increment' })}>Count: {count}</button>;
}
```

The synchronization range determines which Sessions share a reducer binding:

- `browser`: one independent binding per Session. React generates its identity; no options are needed.
- `user`: one binding shared by Sessions with the same trusted user identity. Requires `{ id }` and a configured `resolveUser` document-handler option.
- `application`: one binding shared by all Sessions created by the same document handler, regardless of user. Requires `{ id }`.

User and application bindings are initialized by the first Session that registers the ID. Later Sessions attach to the existing state; their `initialState` is ignored. IDs are independent per range and user namespace.

Reducer actions are processed serially within their owning execution context. Application-scoped reducers share one application queue; user-scoped reducers have one queue per user. Reducers must be synchronous and pure, and corresponding hook instances must agree on reducer behavior and action/state shapes.

Dispatch is asynchronous and resolves after the owning reducer commits the new state:

```tsx
await dispatch({ type: 'increment' });
```

The runtime keeps these bindings in memory for the lifetime of the document handler. It does not persist state across process restarts. Applications remain responsible for authorization, validation, side effects, and persistence.

## Renderer API

For lower-level integrations, the package also exports `createReactRenderer`.

```ts
import { createReactRenderer } from '@react-live-view/runtime';
import { createElement } from 'react';

const renderer = createReactRenderer({
  onCommit(tree) {
    // Observe a committed Host Tree.
  },
  onError(error) {
    console.error(error);
  },
});

renderer.render(createElement('main', null, 'Hello from React Live View'));

const tree = renderer.getHostTree();

// Dispose the React root when it is no longer needed.
renderer.unmount();
```

The renderer exposes:

- `render(element)` to render a React node.
- `getHostTree()` to access the committed Host Tree.
- `dispatchEvent(bindingId, event)` to dispatch a remote browser event.
- `unmount()` to dispose the React root.

Most integrations should use `createDocumentHandler` rather than assembling the renderer and Session infrastructure themselves.

## Browser-side exports

The `./client` subpath provides the browser-side Host Tree implementation:

```ts
import { HostTreeClient, HostTreeStore, HostTreeView } from '@react-live-view/runtime/client';
```

It also exports the associated types, protocol version, message encoding and Host Tree snapshot validation utilities.

These exports are primarily intended for browser integrations and framework adapters.

## Protocol

The runtime defines and validates the messages exchanged between the server and browser.

The protocol currently supports:

- Initial Host Tree snapshots.
- Incremental Host Tree commits.
- Remote browser events.
- Requests for a fresh Host Tree snapshot.
- Client Component nodes with serializable props and server-rendered children.

Messages are validated using Effect Schema and encoded as JSON.

The protocol is versioned. The server and browser runtime must use compatible versions.

## Current limitations

- Production server adapters are not yet provided.
- Production Client Component chunk resolution is not implemented.
- Multiple simultaneous connections per Session are not supported.
- Advanced backpressure and operational safeguards are not implemented.

The runtime is currently intended to be used with the development integration in `@react-live-view/vite`.

## Related packages

- [`@react-live-view/vite`](https://www.npmjs.com/package/@react-live-view/vite) — Vite development-server integration.
- [GitHub repository](https://github.com/weelink/react-live-view) — source code, examples and development documentation.

## License

MIT

### Server-side reducer dispatch

Services and background jobs can dispatch through the same reducer owner and execution-context queue used by React components. The binding must already have been registered by a mounted `useSyncReducer` hook; this API does not create bindings or accept a reducer function.

```ts
await handler.dispatchReducer({ range: 'application', id: 'shared-counter', action: { type: 'increment' } });
await handler.dispatchReducer({
  range: 'user',
  userId: authenticatedUser.id,
  id: 'shopping-cart',
  action: { type: 'add', productId: 'product-1' },
});
```

The `id` must match the hook registration. This server-side API targets user- and application-scoped bindings; browser-scoped bindings remain local to their Session. Callers must authorize user-scoped dispatches before supplying `userId`. Dispatch rejects if the target binding is unavailable or if the reducer throws.
