# React Live View

**React Live View** is an experimental server-driven UI framework built on React.

Write ordinary React components and hooks. Server components execute server-side by default, where React manages their state, effects, event handlers and lifecycle. The browser displays the resulting UI and forwards user interactions to the server over WebSocket.

Client Components can be introduced explicitly using the `"use client"` directive. This allows applications to combine server-owned UI and state with interactive components running in the browser.

The project is inspired by Phoenix LiveView and aims to bring the React component model to server-driven applications.

The [Architecture & Engineering Handbook](docs/handbook/README.md) is the current functional and architectural specification, including the Session/bootstrap lifecycle, React renderer, Client Component boundary, protocol, HMR, state scopes, testing strategy, release process and greenfield delivery plan.

> **Experimental:** APIs and protocol details may change. The framework is not yet recommended for production use.

## Packages

| Package                                                                              | Description                                                           |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| [`@react-live-view/runtime`](https://www.npmjs.com/package/@react-live-view/runtime) | Server-side React renderer, Sessions, Host Tree and protocol.         |
| [`@react-live-view/vite`](https://www.npmjs.com/package/@react-live-view/vite)       | Vite development and production integration, browser runtime and HMR. |

## Requirements

- Node.js compatible with Vite 8.
- React 19.3 or later within the React 19 release line.
- Vite 8.
- pnpm, npm or another compatible package manager.

## Installation

Install the packages in your application:

```bash
pnpm add @react-live-view/runtime @react-live-view/vite react react-dom
pnpm add -D vite typescript @types/react @types/react-dom
```

## Getting started

### 1. Configure Vite

Create `vite.config.ts`:

```ts
import { reactLiveView } from '@react-live-view/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    reactLiveView({
      entry: './src/App.tsx',
    }),
  ],
});
```

The `entry` option points to the application component. It must have a default React component export.

### 2. Create your application

Create `src/App.tsx`:

```tsx
import { useState } from 'react';

function App() {
  const [count, setCount] = useState(0);

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>React Live View</title>
      </head>
      <body>
        <main>
          <h1>React Live View</h1>
          <p>Current value: {count}</p>

          <button type="button" onClick={() => setCount((value) => value - 1)}>
            Decrement
          </button>

          <button type="button" onClick={() => setCount((value) => value + 1)}>
            Increment
          </button>
        </main>
      </body>
    </html>
  );
}

export default App;
```

The application component executes on the server:

- `useState` manages server-side component state.
- Event handlers execute on the server after browser events are forwarded.
- `useEffect` runs in the server React runtime and its cleanup runs when the component is disposed.
- React commits are reflected in the browser through Host Tree updates.

The application owns the complete HTML document, including `html`, `head` and `body`.

### 3. Start the development server

Add a development script to `package.json`:

```json
{
  "scripts": {
    "dev": "vite"
  }
}
```

Then run:

```bash
pnpm dev
```

Open the local URL printed by Vite.

## Demo

The [demo application](examples/demo/README.md) demonstrates the `browser`, `user`, and `application` scopes of `useSyncReducer`. Run it with:

```bash
pnpm --filter @react-live-view/example-demo dev
```

## Client Components

Modules marked with `"use client"` are loaded in the browser instead of being evaluated in the server runtime.

```tsx
'use client';

import { useState } from 'react';

export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}
```

A Server Component can import and render this component like an ordinary React component.

The Client Component module and its transitive imports execute in the browser. Hooks and helpers imported by a Client Component therefore run in the browser too. Its event handlers receive normal browser React events, including `preventDefault()`. By contrast, handlers on Server Components receive serialized remote event payloads, not browser events.

The current implementation supports default and named exports. Ordinary props must be serializable across the server/client boundary. Server-rendered `children` are preserved. For explicit server work, a Server Component can grant a Client Component a small set of asynchronous capabilities through its special `server` prop:

```tsx
<ClientComposer
  server={{
    submit: async (draft: string) => {
      const message = await saveMessage(draft);
      return { id: message.id };
    },
  }}
/>
```

The Client Component calls `await server.submit(draft)` from its browser-side event handler. Only the declared method names cross the boundary; the original functions remain in the server Session. Arguments and results must be JSON-serializable. Calls use the current Session connection, are not replayed after reconnect, and do not change the semantics of `useSyncState` or `useSyncReducer`.

See the [`@react-live-view/vite` documentation](packages/vite/README.md#calling-explicit-server-capabilities) for the full API and limits.

## Synchronized state

`useSyncState` provides state bindings shared between the server and browser runtimes.

Corresponding hooks use the same explicit binding ID to refer to the same state:

```tsx
const [value, setValue] = useSyncState(0, {
  id: 'application:counter',
});
```

The runtime assigns an owner and replica role to each binding. The owner maintains the authoritative value. Changes made by a replica are proposed to the owner, which accepts valid proposals and publishes the resulting state.

This is separate from local state-management libraries such as Zustand or Jotai. Those libraries can continue to manage state within their own runtime; `useSyncState` provides the synchronization boundary between runtimes.

See the [`@react-live-view/runtime` documentation](packages/runtime/README.md#synchronized-state) for details.

## Production

The Vite integration provides separate production builds for the server and browser.

```bash
pnpm build
```

For Node.js applications, `@react-live-view/vite/node` exports a `createNodeServerAdapter` that connects the production runtime to an existing Node HTTP server.

The adapter serves generated client assets, injects the browser entry into rendered documents and handles browser WebSocket connections. The host application remains responsible for the HTTP server lifecycle and for routes not handled by React Live View.

See the [production integration guide](packages/vite/README.md#production) for a complete example.

## Current capabilities

- Server-side React rendering using a custom React reconciler.
- Persistent server-side Host Tree.
- Server-side React state, effects and event handlers.
- Browser event forwarding over WebSocket.
- Incremental Host Tree updates.
- Full-document HTML rendering.
- Vite development-server integration.
- Vite production server and client builds.
- Node.js production HTTP server adapter.
- Production client asset serving and Client Component resolution.
- Session lifecycle and temporary-disconnection retention.
- Browser reconnection using the existing Session.
- React Fast Refresh with server-side component state preservation.
- `"use client"` module boundary with browser-loaded Client Components.
- Default and named Client Component exports.
- Synchronized state bindings between server and browser runtimes through `useSyncState`.
- Browser integration tests using Chromium.
- Protocol validation and serialization using Effect Schema.

## Current limitations

The framework is still under active development.

- No first-party router is included. Client-side routing works inside Client Components; server-side route matching and request-aware rendering are not provided. See the [routing guide](docs/guides/routing.md).
- Multiple simultaneous connections per Session are not supported.
- Message sizes and internal queues have explicit bounds, but comprehensive production overload management, rate limiting, operational metrics and distributed coordination are not implemented.

## Architecture

React Live View has two runtime environments:

- **Server runtime:** owns Server Components, their React lifecycle, state, effects and event handlers.
- **Browser runtime:** renders Client Components, maintains the DOM projection and forwards supported user interactions to the server.

The server Host Tree is the source of truth for server-rendered output. React DOM manages browser DOM mutations.

The two runtimes communicate through a versioned JSON protocol over WebSocket.

## Development

This repository is a pnpm monorepo.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

The runnable demo application is available in `examples/demo`.

## License

MIT
