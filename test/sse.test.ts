import { Effect, Stream } from "effect";
import { describe, expect, it } from "vitest";
import type { ServerWireMessage } from "../src/index";
import {
  decodeSseMessages,
  encodeSseMessage,
  protocolVersion,
  toSseByteStream,
} from "../src/index";

describe("SSE framing", () => {
  it("decodes messages across split chunks and ignores heartbeat comments", async () => {
    const messages: ServerWireMessage[] = [
      {
        type: "event-ack",
        protocolVersion,
        generation: 1,
        eventId: "event-1",
        handled: true,
      },
      {
        type: "mutations",
        protocolVersion,
        generation: 1,
        commit: {
          baseRevision: 1,
          revision: 2,
          mutations: [{ type: "update-text", nodeId: 2, text: "one" }],
        },
      },
    ];
    const wire = `: connected\n\n${messages.map(encodeSseMessage).join(": heartbeat\n\n")}`;
    const bytes = new TextEncoder().encode(wire.replace(/\n/g, "\r\n"));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 7) {
          controller.enqueue(bytes.slice(index, index + 7));
        }
        controller.close();
      },
    });

    const decoded = await Effect.runPromise(
      Stream.fromAsyncIterable(
        decodeSseMessages(toSseByteStream(stream)),
        (cause) => cause,
      ).pipe(Stream.runCollect),
    );

    expect(decoded).toEqual(messages);
    const mutation = messages[1];
    if (mutation === undefined) {
      throw new Error("Expected the mutation fixture");
    }
    expect(encodeSseMessage(mutation)).toContain("id: 1:mutations:2");
  });

  it("rejects invalid JSON payloads", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode("event: mutations\ndata: {\n\n"),
        );
        controller.close();
      },
    });

    const error = await Effect.runPromise(
      Effect.flip(
        Stream.fromAsyncIterable(
          decodeSseMessages(toSseByteStream(stream)),
          (cause) => cause,
        ).pipe(Stream.runCollect),
      ),
    );
    expect(error).toBeDefined();
  });
});
