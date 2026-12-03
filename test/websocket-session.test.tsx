import { once } from "node:events";
import { Effect, Option, Stream } from "effect";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { WebSocket as NodeWebSocket, WebSocketServer } from "ws";
import type { HostSnapshot, ServerWireMessage } from "../src/index";
import {
  attachSessionTransport,
  makeClientWebSocketTransport,
  makeLiveSession,
  makeServerWebSocketTransport,
  protocolVersion,
} from "../src/index";

function SocketCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

describe("WebSocket live session", () => {
  it("runs a counter through real validated socket messages", async () => {
    const sockets = await openSocketPair();

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const session = yield* makeLiveSession(<SocketCounter />);
            const server = yield* makeServerWebSocketTransport(sockets.server);
            const attachment = yield* attachSessionTransport(session, server);
            const client = yield* makeClientWebSocketTransport(sockets.client);
            const initial = yield* Stream.runHead(client.incoming);
            const buttonId = buttonIdFromSnapshot(initial);

            yield* client.send({
              type: "event",
              protocolVersion,
              generation: attachment.generation,
              eventId: "socket-event-1",
              sequence: 1,
              nodeId: buttonId,
              event: "click",
            });
            const messages = yield* client.incoming.pipe(
              Stream.take(2),
              Stream.runCollect,
            );
            expect(messages.map((message) => message.type).sort()).toEqual([
              "event-ack",
              "mutations",
            ]);

            yield* client.send({
              type: "snapshot-request",
              protocolVersion,
              generation: attachment.generation,
            });
            const refreshed = yield* Stream.runHead(client.incoming);
            expect(snapshotText(refreshed)).toBe("Count: 1");
          }),
        ),
      );
    } finally {
      await sockets.close();
    }
  });
});

function buttonIdFromSnapshot(
  message: Option.Option<ServerWireMessage>,
): number {
  if (Option.isNone(message) || message.value.type !== "snapshot") {
    throw new Error("Expected an initial snapshot");
  }

  const button = message.value.snapshot.root.children.find(
    (node) => node.kind === "element" && node.type === "button",
  );

  if (button?.kind !== "element") {
    throw new Error("The snapshot does not contain the counter button");
  }

  return button.id;
}

function snapshotText(message: Option.Option<ServerWireMessage>): string {
  if (Option.isNone(message) || message.value.type !== "snapshot") {
    throw new Error("Expected a refreshed snapshot");
  }

  const textFor = (nodes: HostSnapshot["root"]["children"]): string =>
    nodes
      .map((node) =>
        node.kind === "text" ? node.text : textFor(node.children),
      )
      .join("");

  return textFor(message.value.snapshot.root.children);
}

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
    `ws://127.0.0.1:${address.port}/live-session`,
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
