# @react-live-view/vite

Vite development-server integration for [React Live View](https://github.com/weelink/react-live-view), an experimental server-driven UI framework built on React.

Use ordinary React components and hooks. Server Components execute on the server, while the browser displays the UI and forwards user interactions over WebSocket.

The integration also supports browser-loaded Client Components through the `"use client"` directive and state-preserving React Fast Refresh during development.

> **Experimental:** APIs and protocol details may change. This package is not yet recommended for production use.

## Requirements

- Node.js compatible with Vite 8.
- React 19.3 or later within the React 19 release line.
- Vite 8.

## Installation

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

The `entry` option points to the application module. It must have a default export containing the document component.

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
- React commits are reflected in the browser through Host Tree updates.

The application owns the complete HTML document, including `html`, `head` and `body`. You do not need a separate HTML shell or mount element.

### 3. Start the development server

Add a development script to `package.json`:

```json
{
  "scripts": {
    "dev": "vite"
  }
}
```

Start Vite:

```bash
pnpm dev
```

Open the local URL printed by Vite.

## Plugin options

The `reactLiveView` plugin accepts the following options:

| Option          | Type                       | Default     | Description                                               |
| --------------- | -------------------------- | ----------- | --------------------------------------------------------- |
| `entry`         | `string`                   | Required    | Application entry module, relative to the Vite root.      |
| `webSocketPath` | `string`                   | `/__rlv/ws` | WebSocket endpoint used by browser Sessions.              |
| `onError`       | `(error: unknown) => void` | —           | Receives application, HTTP, WebSocket and cleanup errors. |

Example:

```ts
reactLiveView({
  entry: './src/App.tsx',
  webSocketPath: '/__rlv/ws',
  onError(error) {
    console.error('React Live View error:', error);
  },
});
```

The plugin is intended for Vite's development server. It handles document requests after Vite's own middleware and leaves Vite's asset, module and HMR handling intact.

## Browser runtime

The plugin automatically injects the browser entry into the rendered document.

The browser runtime:

1. Reads the Session ID and initial Host Tree snapshot from the document.
2. Opens a WebSocket connection to the configured endpoint.
3. Initializes the browser Host Tree projection.
4. Loads and renders Client Components when present.
5. Forwards supported browser events to the server.
6. Applies incoming Host Tree updates to the browser DOM.

You do not need to initialize the browser runtime manually when using the Vite plugin.

### Advanced: starting a browser Session manually

The package also exports `startBrowserSession` from its `./client` subpath:

```ts
import { startBrowserSession } from '@react-live-view/vite/client';

const session = await startBrowserSession({
  webSocketPath: '/__rlv/ws',
  onError(error) {
    console.error(error);
  },
});

// When the browser integration is disposed:
session.close();
```

This API is intended for custom browser integrations. The normal Vite plugin setup already starts the browser runtime.

## Client Components

A module can opt into browser execution using the `"use client"` directive:

```tsx
'use client';

import { useState } from 'react';

export default function Counter({ initialCount }: { initialCount: number }) {
  const [count, setCount] = useState(initialCount);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}
```

Server Components can import and render Client Components normally.

The Vite integration transforms client modules into server-side component references. The original client module is not evaluated in the server runtime. The browser loads the module and renders the referenced export.

Current boundary behavior:

- Default and named exports are supported.
- Props crossing the boundary must be serializable.
- Server-rendered `children` are preserved and passed to the Client Component.
- Functions and callbacks cannot cross the boundary.
- Client module execution happens in the browser.

The current implementation targets Vite's development module server. Production chunk resolution and manifest integration are not yet implemented.

## Development behavior

### Server-side rendering

The Vite plugin loads the application entry through Vite's SSR module loader.

Each successful document request creates a new server Session. The Session remains alive after the HTTP response so that subsequent browser interactions can be handled.

### WebSocket connection

The default endpoint is:

```text
/__rlv/ws
```

The browser connects using the Session ID embedded in the document bootstrap payload.

The plugin uses a dedicated WebSocket server and does not replace Vite's own HMR WebSocket connection.

### Reconnection

When a browser connection is temporarily interrupted, the browser runtime attempts to reconnect using the existing Session ID.

The browser reuses its existing Host Tree client and React root. Events are not queued or replayed while disconnected.

The server retains disconnected Sessions for a configurable period. Sessions that expire are not reconnected.

### Hot Module Replacement

The plugin integrates React Fast Refresh with the server-side React renderer.

When application modules change, the plugin reloads the application module and updates the existing document handler. React Refresh applies the updates to registered renderers.

This allows compatible component changes to preserve existing Session and component state.

When Fast Refresh cannot handle an update, the plugin falls back to a full reload.

## Current limitations

- Production server integration and production client asset resolution are not implemented.
- Synchronized state through `useSyncState` is not implemented.
- Multiple simultaneous connections per Session are not supported.
- Advanced backpressure and operational safeguards are not implemented.
- The plugin currently supports Vite's development server only.

## Related packages

- [`@react-live-view/runtime`](https://www.npmjs.com/package/@react-live-view/runtime) — server-side renderer, Sessions, Host Tree and protocol.
- [GitHub repository](https://github.com/weelink/react-live-view) — source code, examples and development documentation.

## License

MIT
