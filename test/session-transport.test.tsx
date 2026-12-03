import { Effect, Option, Stream } from "effect";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type {
  ClientWireMessage,
  HostSnapshot,
  ServerWireMessage,
} from "../src/index";
import {
  attachSessionTransport,
  makeInMemoryTransportPair,
  makeLiveSession,
  protocolVersion,
  TransportError,
} from "../src/index";

function NetworkCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

describe("session transport attachment", () => {
  it("sends snapshots and exchanges events, acknowledgements, and mutations", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<NetworkCounter />);
          const pair = yield* makeInMemoryTransportPair();
          const attachment = yield* attachSessionTransport(
            session,
            pair.server,
          );
          const initial = yield* nextMessage(pair.client.incoming);

          expect(initial).toMatchObject({
            type: "snapshot",
            generation: attachment.generation,
          });
          expect(snapshotText(initial)).toBe("Count: 0");

          yield* pair.client.send(
            eventMessage(attachment.generation, 1, initialButtonId(initial)),
          );
          const [first, second] = yield* nextTwoMessages(pair.client.incoming);

          expect([first.type, second.type].sort()).toEqual([
            "event-ack",
            "mutations",
          ]);

          yield* pair.client.send({
            type: "snapshot-request",
            protocolVersion,
            generation: attachment.generation,
          });
          const refreshed = yield* nextMessage(pair.client.incoming);
          expect(snapshotText(refreshed)).toBe("Count: 1");
        }),
      ),
    );
  });

  it("suppresses duplicate event execution and returns the cached ack", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<NetworkCounter />);
          const pair = yield* makeInMemoryTransportPair();
          const attachment = yield* attachSessionTransport(
            session,
            pair.server,
          );
          const initial = yield* nextMessage(pair.client.incoming);
          const event = eventMessage(
            attachment.generation,
            1,
            initialButtonId(initial),
          );

          yield* pair.client.send(event);
          yield* nextTwoMessages(pair.client.incoming);

          yield* pair.client.send(event);
          expect(yield* nextMessage(pair.client.incoming)).toMatchObject({
            type: "event-ack",
            eventId: event.eventId,
            handled: true,
          });

          yield* pair.client.send({
            type: "snapshot-request",
            protocolVersion,
            generation: attachment.generation,
          });
          expect(snapshotText(yield* nextMessage(pair.client.incoming))).toBe(
            "Count: 1",
          );
        }),
      ),
    );
  });

  it("rejects sequence gaps and stale generations without consuming events", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<NetworkCounter />);
          const pair = yield* makeInMemoryTransportPair();
          const attachment = yield* attachSessionTransport(
            session,
            pair.server,
          );
          const initial = yield* nextMessage(pair.client.incoming);
          const buttonId = initialButtonId(initial);

          yield* pair.client.send(
            eventMessage(attachment.generation, 2, buttonId),
          );
          expect(yield* nextMessage(pair.client.incoming)).toMatchObject({
            type: "error",
            code: "event-sequence",
            retryable: true,
          });

          yield* pair.client.send({
            ...eventMessage(attachment.generation, 1, buttonId),
            generation: attachment.generation + 1,
          });
          expect(yield* nextMessage(pair.client.incoming)).toMatchObject({
            type: "error",
            code: "stale-connection",
          });

          yield* pair.client.send(
            eventMessage(attachment.generation, 1, buttonId),
          );
          const [first, second] = yield* nextTwoMessages(pair.client.incoming);
          expect([first.type, second.type].sort()).toEqual([
            "event-ack",
            "mutations",
          ]);
        }),
      ),
    );
  });
});

function eventMessage(
  generation: number,
  sequence: number,
  nodeId: number,
): Extract<ClientWireMessage, { readonly type: "event" }> {
  return {
    type: "event",
    protocolVersion,
    generation,
    eventId: `event-${sequence}`,
    sequence,
    nodeId,
    event: "click",
  };
}

function nextMessage(
  incoming: Stream.Stream<ServerWireMessage, TransportError>,
): Effect.Effect<ServerWireMessage, TransportError> {
  return Stream.runHead(incoming).pipe(
    Effect.flatMap((message) => {
      if (Option.isNone(message)) {
        return Effect.fail(
          new TransportError({
            operation: "test-receive",
            cause: new Error("Expected another server message"),
          }),
        );
      }

      return Effect.succeed(message.value);
    }),
  );
}

function nextTwoMessages(
  incoming: Stream.Stream<ServerWireMessage, TransportError>,
): Effect.Effect<
  readonly [ServerWireMessage, ServerWireMessage],
  TransportError
> {
  return incoming.pipe(
    Stream.take(2),
    Stream.runCollect,
    Effect.flatMap((chunk) => {
      const [first, second] = chunk;

      if (first === undefined || second === undefined) {
        return Effect.fail(
          new TransportError({
            operation: "test-receive",
            cause: new Error("Expected two server messages"),
          }),
        );
      }

      return Effect.succeed([first, second] as const);
    }),
  );
}

function initialButtonId(message: ServerWireMessage): number {
  if (message.type !== "snapshot") {
    throw new Error(`Expected a snapshot, received ${message.type}`);
  }

  const button = message.snapshot.root.children.find(
    (node) => node.kind === "element" && node.type === "button",
  );

  if (button?.kind !== "element") {
    throw new Error("The snapshot does not contain the counter button");
  }

  return button.id;
}

function snapshotText(message: ServerWireMessage): string {
  if (message.type !== "snapshot") {
    throw new Error(`Expected a snapshot, received ${message.type}`);
  }

  return hostText(message.snapshot.root.children);
}

function hostText(nodes: HostSnapshot["root"]["children"]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text") {
        return node.text;
      }

      return hostText(node.children);
    })
    .join("");
}
