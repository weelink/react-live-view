# react-live-view

A server-driven React framework with persistent component sessions.

> **Alpha status:** the current release contains the persistent React renderer, Host Tree, Effect-native sessions, an in-memory browser DOM runtime, and WebSocket session attachments. A browser-side network attachment, SSE, and long polling are still under development. APIs may change without backward compatibility.

## Renderer example

```tsx
import { useState } from "react";
import { createLiveRenderer } from "react-live-view";

function Counter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

const renderer = createLiveRenderer();
renderer.mount(<Counter />);

const snapshot = renderer.snapshot();
const button = snapshot.root.children[0];

if (button?.kind === "element") {
  renderer.dispatchEvent(button.id, "click");
}

console.log(renderer.snapshot());
renderer.unmount();
```

The renderer executes ordinary React function components and hooks, maintains stable host-node IDs, emits atomic mutation commits, and runs React effect cleanup when unmounted.

Effect-native in-memory sessions add ordered event processing, scoped connection lifetimes, connection generations, reconnect snapshots, bounded outbound queues, and preserved React state across disconnects.

The browser runtime applies snapshots and mutations directly to the DOM without React DOM. It queues native events through Effect, normalizes browser event data, supports controlled inputs and declarative submit prevention, and preserves DOM nodes and listeners across keyed moves.

The versioned wire protocol uses Effect Schema to validate client events, connection generations, snapshots, and mutation batches before they reach the renderer. A generic bidirectional transport boundary and bounded in-memory transport pair provide the basis for network adapters.

The WebSocket adapter works with browser-compatible sockets and Node's `ws` implementation. It validates JSON text frames synchronously at the socket boundary, applies bounded-queue backpressure, closes invalid connections with appropriate protocol codes, and releases listeners and streams through Effect scopes.

Session attachments send an initial snapshot, forward mutation commits, answer snapshot requests, and dispatch validated client events. Event acknowledgements are idempotent: repeated event IDs return the cached acknowledgement without invoking application handlers again, while sequence gaps and stale generations produce protocol errors.

## Development

```sh
pnpm install
pnpm check
pnpm typecheck
pnpm test
pnpm build
```

The build produces ESM and TypeScript declarations only. Biome enforces formatting, lint rules, import organization, two-space indentation, and braces around control-flow bodies.

## Architecture

Significant design decisions are documented in the [architecture decision records](./docs/adr/README.md).
