import { Duration, Effect, Fiber } from "effect";
import { describe, expect, it } from "vitest";
import type { ServerWireMessage } from "../src/index";
import {
  makePollingServerTransport,
  protocolVersion,
  TransportError,
} from "../src/index";

const snapshot: ServerWireMessage = {
  type: "snapshot",
  protocolVersion,
  generation: 1,
  snapshot: {
    revision: 1,
    root: { kind: "root", id: 0, children: [] },
  },
};

const acknowledgement: ServerWireMessage = {
  type: "event-ack",
  protocolVersion,
  generation: 1,
  eventId: "event-1",
  handled: true,
};

describe("long-polling server transport", () => {
  it("batches queued messages and returns an empty batch on timeout", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const transport = yield* makePollingServerTransport();
          yield* transport.send(snapshot);
          yield* transport.send(acknowledgement);

          expect(yield* transport.poll(Duration.millis(5))).toEqual([
            snapshot,
            acknowledgement,
          ]);
          expect(yield* transport.poll(Duration.millis(1))).toEqual([]);
        }),
      ),
    );
  });

  it("rejects overlapping poll requests", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const transport = yield* makePollingServerTransport();
          const first = yield* Effect.forkChild(
            transport.poll(Duration.millis(50)),
          );
          yield* Effect.yieldNow;

          const error = yield* Effect.flip(transport.poll(Duration.millis(1)));
          expect(error).toBeInstanceOf(TransportError);
          expect(error).toMatchObject({ operation: "poll-conflict" });

          yield* transport.send(snapshot);
          expect(yield* Fiber.join(first)).toEqual([snapshot]);
        }),
      ),
    );
  });
});
