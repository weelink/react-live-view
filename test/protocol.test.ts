import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type {
  ClientWireMessage,
  HostCommit,
  HostElementSnapshot,
  HostSnapshot,
  ServerWireMessage,
} from "../src/index";
import {
  decodeClientWireJson,
  decodeClientWireMessage,
  decodeServerWireJson,
  encodeClientWireJson,
  encodeServerWireJson,
  protocolVersion,
} from "../src/index";

const buttonNode: HostElementSnapshot = {
  kind: "element",
  id: 1,
  type: "button",
  props: { id: "save", disabled: false },
  events: ["click"],
  children: [{ kind: "text", id: 2, text: "Save" }],
};

const snapshot: HostSnapshot = {
  revision: 1,
  root: {
    kind: "root",
    id: 0,
    children: [buttonNode],
  },
};

const commit: HostCommit = {
  baseRevision: 0,
  revision: 1,
  mutations: [
    {
      type: "insert",
      parentId: 0,
      index: 0,
      node: buttonNode,
    },
  ],
};

const clientEvent: ClientWireMessage = {
  type: "event",
  protocolVersion,
  generation: 3,
  eventId: "event-1",
  sequence: 1,
  nodeId: 1,
  event: "change",
  data: { target: { value: "live" } },
};

describe("wire protocol", () => {
  it("round-trips a typed client event as JSON", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const encoded = yield* encodeClientWireJson(clientEvent);
        const decoded = yield* decodeClientWireJson(encoded);

        expect(JSON.parse(encoded)).toMatchObject({
          type: "event",
          eventId: "event-1",
        });
        expect(decoded).toEqual(clientEvent);
      }),
    );
  });

  it("round-trips nested snapshots and mutation batches", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshotMessage: ServerWireMessage = {
          type: "snapshot",
          protocolVersion,
          generation: 1,
          snapshot,
        };
        const mutationMessage: ServerWireMessage = {
          type: "mutations",
          protocolVersion,
          generation: 1,
          commit,
        };

        const encodedSnapshot = yield* encodeServerWireJson(snapshotMessage);
        const encodedMutations = yield* encodeServerWireJson(mutationMessage);

        expect(yield* decodeServerWireJson(encodedSnapshot)).toEqual(
          snapshotMessage,
        );
        expect(yield* decodeServerWireJson(encodedMutations)).toEqual(
          mutationMessage,
        );
      }),
    );
  });

  it("rejects malformed JSON and incompatible protocol versions", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const malformed = yield* Effect.flip(decodeClientWireJson("{"));
        const incompatible = yield* Effect.flip(
          decodeClientWireJson(
            JSON.stringify({ ...clientEvent, protocolVersion: 999 }),
          ),
        );

        expect(malformed).toBeDefined();
        expect(incompatible).toBeDefined();
      }),
    );
  });

  it("rejects invalid nested data instead of passing it to a renderer", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const invalidEvent = yield* Effect.flip(
          decodeClientWireMessage({
            ...clientEvent,
            data: Number.NaN,
          }),
        );
        const invalidSnapshot = yield* Effect.flip(
          decodeServerWireJson(
            JSON.stringify({
              type: "snapshot",
              protocolVersion,
              generation: 1,
              snapshot: {
                revision: 1,
                root: { kind: "root", id: 0, children: "invalid" },
              },
            }),
          ),
        );

        expect(invalidEvent).toBeDefined();
        expect(invalidSnapshot).toBeDefined();
      }),
    );
  });
});
