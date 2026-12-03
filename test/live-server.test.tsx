// @vitest-environment happy-dom

import { once } from "node:events";
import { Effect, Layer, Option, Stream } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket as NodeWebSocket, WebSocketServer } from "ws";
import {
  LiveServer,
  LiveSessionStore,
  makeBrowserRuntime,
  makeBrowserTransportConnection,
  makeClientWebSocketTransport,
} from "../src/index";

function RoutedCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

const serverLayer = LiveServer.layerWith({
  element: () => <RoutedCounter />,
}).pipe(Layer.provide(LiveSessionStore.layer));

afterEach(() => {
  document.body.replaceChildren();
});

describe("LiveServer", () => {
  it("routes new and resumed sessions across SSE and polling", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* LiveServer;
          const first = yield* server.sse();
          const downstream = yield* first.transport.downstream;
          const initial = yield* Stream.runHead(downstream);

          if (Option.isNone(initial)) {
            throw new Error("Expected an initial routed snapshot");
          }

          expect(initial.value).toMatchObject({
            type: "snapshot",
            sessionId: first.sessionId,
            resumeToken: first.resumeToken,
          });

          const resumed = yield* server.sse(first.resumeToken);
          expect(resumed.sessionId).toBe(first.sessionId);
          expect(resumed.attachment.generation).toBeGreaterThan(
            first.attachment.generation,
          );

          const independent = yield* server.polling();
          expect(independent.sessionId).not.toBe(first.sessionId);
        }).pipe(Effect.provide(serverLayer)),
      ),
    );
  });

  it("resumes a real WebSocket session with its React state intact", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const firstSockets = await openSocketPair();

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* LiveServer;
            const firstRouted = yield* Effect.scoped(
              Effect.gen(function* () {
                const routed = yield* server.webSocket(firstSockets.server);
                const client = yield* makeClientWebSocketTransport(
                  firstSockets.client,
                );
                const connection =
                  yield* makeBrowserTransportConnection(client);
                yield* makeBrowserRuntime({ root, connection });
                const button = root.querySelector("button");

                if (button === null) {
                  throw new Error("Expected the counter button");
                }

                expect(connection.sessionId).toBe(routed.sessionId);
                expect(connection.resumeToken).toBe(routed.resumeToken);

                button.dispatchEvent(
                  new MouseEvent("click", { bubbles: true }),
                );
                yield* Effect.promise(() =>
                  vi.waitFor(() => {
                    expect(button.textContent).toBe("Count: 1");
                  }),
                );

                return {
                  sessionId: routed.sessionId,
                  resumeToken: routed.resumeToken,
                };
              }),
            );

            const secondSockets = yield* Effect.promise(() => openSocketPair());

            try {
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const routed = yield* server.webSocket(
                    secondSockets.server,
                    firstRouted.resumeToken,
                  );
                  expect(routed.sessionId).toBe(firstRouted.sessionId);

                  const client = yield* makeClientWebSocketTransport(
                    secondSockets.client,
                  );
                  const connection =
                    yield* makeBrowserTransportConnection(client);
                  yield* makeBrowserRuntime({ root, connection });

                  expect(root.querySelector("button")?.textContent).toBe(
                    "Count: 1",
                  );
                }),
              );
            } finally {
              yield* Effect.promise(() => secondSockets.close());
            }
          }).pipe(Effect.provide(serverLayer)),
        ),
      );
    } finally {
      await firstSockets.close();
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
    `ws://127.0.0.1:${address.port}/routed-live`,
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
