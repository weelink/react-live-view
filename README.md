# react-live-view

A server-driven React framework with persistent component sessions.

> **Alpha status:** the current release contains the persistent React renderer, Host Tree, and Effect-native in-memory sessions. Network transports and the browser DOM runtime are still under development. APIs may change without backward compatibility.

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
