import { once } from "node:events";
import { Effect, Fiber, Option, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { WebSocket as NodeWebSocket, WebSocketServer } from "ws";
import type { ClientWireMessage, ServerWireMessage } from "../src/index";
import {
  makeClientWebSocketTransport,
  makeServerWebSocketTransport,
  protocolVersion,
  TransportError,
} from "../src/index";

const clientEvent: ClientWireMessage = {
  type: "event",
  protocolVersion,
  generation: 1,
  eventId: "event-1",
  sequence: 1,
  nodeId: 1,
  event: "click",
};

const serverAck: ServerWireMessage = {
  type: "event-ack",
  protocolVersion,
  generation: 1,
  eventId: "event-1",
  handled: true,
};

describe("WebSocket transport", () => {
  it("exchanges validated messages in both directions over real sockets", async () => {
    const sockets = await openSocketPair();

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* makeServerWebSocketTransport(sockets.server);
            const client = yield* makeClientWebSocketTransport(sockets.client);

            yield* client.send(clientEvent);
            expect(yield* Stream.runHead(server.incoming)).toEqual(
              Option.some(clientEvent),
            );

            yield* server.send(serverAck);
            expect(yield* Stream.runHead(client.incoming)).toEqual(
              Option.some(serverAck),
            );
          }),
        ),
      );
    } finally {
      await sockets.close();
    }
  });

  it("rejects malformed frames and closes with a protocol error", async () => {
    const sockets = await openSocketPair();

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* makeServerWebSocketTransport(sockets.server);
            const received = yield* Effect.forkChild(
              Effect.flip(Stream.runHead(server.incoming)),
            );
            const closed = once(sockets.client, "close");

            sockets.client.send("{");
            const error = yield* Fiber.join(received);

            expect(error).toBeInstanceOf(TransportError);
            expect(error).toMatchObject({ operation: "decode" });
            const [code] = yield* Effect.promise(() => closed);
            expect(code).toBe(1002);
          }),
        ),
      );
    } finally {
      await sockets.close();
    }
  });

  it("fails on bounded incoming-queue overflow", async () => {
    const sockets = await openSocketPair();

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* makeServerWebSocketTransport(sockets.server, {
              incomingQueueCapacity: 1,
            });
            const closed = once(sockets.client, "close");

            sockets.client.send(JSON.stringify(clientEvent));
            sockets.client.send(
              JSON.stringify({
                ...clientEvent,
                eventId: "event-2",
                sequence: 2,
              }),
            );

            expect(yield* Stream.runHead(server.incoming)).toEqual(
              Option.some(clientEvent),
            );
            const error = yield* Effect.flip(Stream.runHead(server.incoming));
            expect(error).toBeInstanceOf(TransportError);
            expect(error).toMatchObject({ operation: "incoming-overflow" });
            const [code] = yield* Effect.promise(() => closed);
            expect(code).toBe(1008);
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
  const client = new NodeWebSocket(`ws://127.0.0.1:${address.port}/live`);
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
