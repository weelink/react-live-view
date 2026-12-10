# @react-live-view/vite

Vite development-server integration for [React Live View](https://github.com/weelink/react-live-view), an experimental server-driven UI framework built on React.

Use ordinary React function components and hooks. Components execute on the server, while the browser displays the UI and forwards user interactions to the server over WebSocket.

> **Experimental:** This package is part of an early development release (`0.0.1`). APIs and protocol details may change. It is not recommended for production use.

## Requirements

- Node.js compatible with your chosen Vite version.
- React 19.3 or later within the React 19 release line.
- Vite 6, 7 or 8.

## Installation

Install the Vite integration and its runtime:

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
import { useEffect, useState } from 'react';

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

          <button onClick={() => setCount((value) => value - 1)}>Decrement</button>

          <button onClick={() => setCount((value) => value + 1)}>Increment</button>

          <button onClick={() => setCount(0)}>Reset</button>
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

The application owns the complete HTML document, including `html`, `head`, and `body`. You do not need a separate HTML shell or a mount element.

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

| Option          | Type                       | Default     | Description                                                |
| --------------- | -------------------------- | ----------- | ---------------------------------------------------------- |
| `entry`         | `string`                   | Required    | Application entry module, relative to the Vite root.       |
| `webSocketPath` | `string`                   | `/__rlv/ws` | WebSocket endpoint used by browser sessions.               |
| `onError`       | `(error: unknown) => void` | —           | Receives application, HTTP, WebSocket, and cleanup errors. |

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

The plugin is intended for Vite's development server. It handles document requests after Vite's own middleware and leaves Vite's asset, module, and HMR handling intact.

## Browser runtime

The plugin automatically injects the browser entry into the rendered document.

The browser runtime:

1. Reads the Session ID and initial Host Tree snapshot from the document.
2. Opens a WebSocket connection to the configured endpoint.
3. Hydrates the document using React DOM.
4. Forwards supported browser events to the server.
5. Applies incoming Host Tree updates to the browser projection.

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

### Hot Module Replacement

When an application module in the SSR module graph changes, the plugin reloads the application module and disposes the previous document handler.

The browser then performs a full reload and creates a fresh Session.

Component state is not preserved across these application reloads.

## Current limitations

This is an early experimental release.

Not yet included:

- Production server integration.
- Client Components and the `use client` module boundary.
- Synchronized state through `useSyncState`.
- State-preserving server-side HMR.
- Multiple simultaneous connections per Session.
- Advanced reconnect and backpressure optimizations.

The plugin currently supports Vite's development server only.

## Related packages

- [`@react-live-view/runtime`](https://www.npmjs.com/package/@react-live-view/runtime) — server-side renderer, Sessions, Host Tree, and protocol.
- [GitHub repository](https://github.com/weelink/react-live-view) — source code, examples, and development documentation.

## License

MIT
