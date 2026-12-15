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

The runtime is transport- and server-framework-agnostic. It uses Web Standard `Request` and `Response` objects for document handling and defines a small interface for bidirectional transports.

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

| Method                          | Description                                                |
| ------------------------------- | ---------------------------------------------------------- |
| `fetch(request)`                | Creates a Session and returns the rendered HTML document.  |
| `connect(sessionId, transport)` | Attaches a bidirectional transport to an existing Session. |
| `dispose()`                     | Disposes the handler and its application runtime.          |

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

A server adapter supplies a transport implementing `DuplexTransport`:

```ts
import type { DuplexTransport } from '@react-live-view/runtime';
```

The interface is:

```ts
interface DuplexTransport {
  send(data: string): void;
  close(): void;
  onMessage(handler: (data: string) => void): () => void;
  onClose(handler: () => void): () => void;
  onError(handler: (error: Error) => void): () => void;
}
```

When the adapter receives a connection for a Session, it passes the Session ID and transport to the document handler:

```ts
await handler.connect(sessionId, transport);
```

The adapter is responsible for implementing the actual transport, handling incoming connections and routing them to the correct handler.

When the application server shuts down, dispose the handler:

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
