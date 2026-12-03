# react-live-view

A server-driven React framework with persistent component sessions.

> **Alpha status:** the current release contains the persistent React renderer, Host Tree, Effect-native sessions, an in-memory browser DOM runtime, and end-to-end WebSocket, SSE + POST, and long-polling + POST connections. APIs may change without backward compatibility.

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

Browser transport connections adapt a client WebSocket or SSE stream to the same `LiveConnection` interface used by in-memory tests. They serialize event sends, track acknowledgements with Deferred values, route protocol errors to the affected event, apply recovery snapshots, and release blocked receives when closed.

The SSE implementation provides a Node HTTP listener and a fetch-based client. GET requests open one scoped downstream event stream with heartbeat comments and write backpressure; POST requests validate and queue upstream events. Mutation updates are dropped while no downstream is attached, while snapshots remain available for recovery.

Long polling uses the same protocol and session attachment. One outstanding poll per logical connection waits for the next batch or returns an empty batch on timeout. Queued messages are retained between polls, clients process validated batches sequentially, and request cancellation and queue cleanup are scoped through Effect.

`LiveSessionStore` is an Effect service with Layer-based configuration. It owns independent session scopes, assigns stable session IDs and cryptographic resume tokens, tracks active connection generations, expires disconnected sessions, enforces capacity limits, and unmounts React effects when the store closes.

`LiveServer` composes the store with transport adapters. It creates or resumes application sessions and returns routed WebSocket, SSE, or polling connections and Node listeners. Routed snapshots include optional session IDs and resume tokens so clients can reconnect with preserved React state. Attachment supervision and session-stop fallbacks ensure transport workers and connection scopes close without teardown deadlocks.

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
