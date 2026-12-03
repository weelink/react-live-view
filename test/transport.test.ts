import { Effect, Option, Stream } from "effect";
import { describe, expect, it } from "vitest";
import type { ClientWireMessage, ServerWireMessage } from "../src/index";
import { makeInMemoryTransportPair, protocolVersion } from "../src/index";

describe("in-memory connection transport", () => {
  it("delivers typed messages in both directions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pair = yield* makeInMemoryTransportPair();
          const clientMessage: ClientWireMessage = {
            type: "event",
            protocolVersion,
            generation: 1,
            eventId: "event-1",
            sequence: 1,
            nodeId: 1,
            event: "click",
          };
          const serverMessage: ServerWireMessage = {
            type: "event-ack",
            protocolVersion,
            generation: 1,
            eventId: "event-1",
            handled: true,
          };

          yield* pair.server.send(serverMessage);
          yield* pair.client.send(clientMessage);

          expect(yield* Stream.runHead(pair.server.incoming)).toEqual(
            Option.some(clientMessage),
          );
          expect(yield* Stream.runHead(pair.client.incoming)).toEqual(
            Option.some(serverMessage),
          );
        }),
      ),
    );
  });
});
