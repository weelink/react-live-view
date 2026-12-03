// @vitest-environment happy-dom

import { once } from "node:events";
import { Effect } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket as NodeWebSocket, WebSocketServer } from "ws";
import {
  attachSessionTransport,
  makeBrowserRuntime,
  makeBrowserTransportConnection,
  makeClientWebSocketTransport,
  makeLiveSession,
  makeServerWebSocketTransport,
} from "../src/index";

function BrowserSocketCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("browser WebSocket runtime", () => {
  it("runs native interactions through server React and recovers by snapshot", async () => {
    const sockets = await openSocketPair();
    const root = document.createElement("div");
    document.body.appendChild(root);

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const session = yield* makeLiveSession(<BrowserSocketCounter />);
            const server = yield* makeServerWebSocketTransport(sockets.server);
            const client = yield* makeClientWebSocketTransport(sockets.client);
            yield* attachSessionTransport(session, server);
            const connection = yield* makeBrowserTransportConnection(client);
            const runtime = yield* makeBrowserRuntime({ root, connection });
            const button = root.querySelector("button");

            if (button === null) {
              throw new Error("Expected the counter button");
            }

            expect(button.textContent).toBe("Count: 0");
            button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

            yield* Effect.promise(() =>
              vi.waitFor(() => {
                expect(button.textContent).toBe("Count: 1");
                expect(runtime.revision()).toBe(2);
              }),
            );

            yield* connection.requestSnapshot;
            yield* Effect.promise(() =>
              vi.waitFor(() => {
                expect(root.querySelector("button")?.textContent).toBe(
                  "Count: 1",
                );
              }),
            );
          }),
        ),
      );
    } finally {
      await sockets.close();
    }
  });
});

async function openSocketPair() {
  const websocketServer = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
  });
  await once(websocketServer, "listening");
  const address = websocketServer.address();

  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP WebSocket server address");
  }

  const serverConnection = new Promise<NodeWebSocket>((resolve) => {
    websocketServer.once("connection", resolve);
  });
  const client = new NodeWebSocket(
    `ws://127.0.0.1:${address.port}/browser-live`,
  );
  const [server] = await Promise.all([serverConnection, once(client, "open")]);

  return {
    server,
    client,
    close: async () => {
      client.terminate();
      for (const connection of websocketServer.clients) {
        connection.terminate();
      }
      await new Promise<void>((resolve) => {
        websocketServer.close(() => resolve());
      });
    },
  };
}
