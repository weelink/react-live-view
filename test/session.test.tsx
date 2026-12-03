import { Effect } from "effect";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type {
  HostElementSnapshot,
  HostNodeSnapshot,
  HostRootSnapshot,
  HostSnapshot,
} from "../src/index";
import {
  ConnectionClosedError,
  ConnectionOverflowError,
  ConnectionReplacedError,
  makeLiveSession,
  RendererEventError,
} from "../src/index";

function SessionCounter() {
  const [count, setCount] = useState(0);

  return (
    <button
      id="session-counter"
      type="button"
      onClick={() => setCount((value) => value + 1)}
    >
      Count: {count}
    </button>
  );
}

let advanceExternalCounter: (() => void) | undefined;

function ExternalCounter() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    advanceExternalCounter = () => setCount((value) => value + 1);

    return () => {
      advanceExternalCounter = undefined;
    };
  }, []);

  return <output>Count: {count}</output>;
}

function BrokenSessionEvent() {
  return (
    <button
      id="broken-session-event"
      type="button"
      onClick={() => {
        throw new Error("Session event failed");
      }}
    >
      Fail
    </button>
  );
}

afterEach(() => {
  advanceExternalCounter = undefined;
});

describe("Effect-native live session", () => {
  it("processes client events and publishes mutation commits", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<SessionCounter />);
          const connection = yield* session.connect();
          const button = elementByDomId(connection.snapshot, "session-counter");

          expect(textContent(button)).toBe("Count: 0");
          expect(
            yield* connection.dispatchEvent({
              nodeId: button.id,
              event: "click",
            }),
          ).toBe(true);

          const message = yield* connection.receive;
          if (message.type !== "mutations") {
            throw new Error("Expected a mutation commit");
          }
          expect(message.type).toBe("mutations");
          expect(message.generation).toBe(connection.generation);
          expect(message.commit.mutations).toContainEqual({
            type: "update-text",
            nodeId: expect.any(Number),
            text: "1",
          });
          expect(
            textContent(
              elementByDomId(yield* session.snapshot(), "session-counter"),
            ),
          ).toBe("Count: 1");
        }),
      ),
    );
  });

  it("serializes concurrently submitted events through the session queue", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<SessionCounter />);
          const connection = yield* session.connect();
          const button = elementByDomId(connection.snapshot, "session-counter");
          const event = { nodeId: button.id, event: "click" };

          const results = yield* Effect.all(
            [connection.dispatchEvent(event), connection.dispatchEvent(event)],
            { concurrency: "unbounded" },
          );
          const firstCommit = yield* connection.receive;
          const secondCommit = yield* connection.receive;

          if (
            firstCommit.type !== "mutations" ||
            secondCommit.type !== "mutations"
          ) {
            throw new Error("Expected two mutation commits");
          }

          expect(results).toEqual([true, true]);
          expect(secondCommit.commit.baseRevision).toBe(
            firstCommit.commit.revision,
          );
          expect(
            textContent(
              elementByDomId(yield* session.snapshot(), "session-counter"),
            ),
          ).toBe("Count: 2");
        }),
      ),
    );
  });

  it("preserves React state across disconnect and reconnect", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<SessionCounter />);
          const first = yield* session.connect();
          const button = elementByDomId(first.snapshot, "session-counter");
          yield* connectionEvent(first, button);
          yield* first.receive;
          yield* first.close;

          const closedError = yield* Effect.flip(first.receive);
          expect(closedError).toBeInstanceOf(ConnectionClosedError);

          const second = yield* session.connect();
          expect(second.generation).toBeGreaterThan(first.generation);
          expect(
            textContent(elementByDomId(second.snapshot, "session-counter")),
          ).toBe("Count: 1");
          expect(yield* connectionEvent(first, button)).toBe(false);
        }),
      ),
    );
  });

  it("replaces an older connection without disturbing the new one", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<SessionCounter />);
          const first = yield* session.connect();
          const second = yield* session.connect();

          const replacementError = yield* Effect.flip(first.receive);
          expect(replacementError).toBeInstanceOf(ConnectionReplacedError);

          const button = elementByDomId(second.snapshot, "session-counter");
          expect(yield* connectionEvent(first, button)).toBe(false);
          expect(yield* connectionEvent(second, button)).toBe(true);
          expect(yield* second.receive).toMatchObject({
            type: "mutations",
            generation: second.generation,
          });
        }),
      ),
    );
  });

  it("routes external commits and uses fresh snapshots after disconnect", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<ExternalCounter />);
          const first = yield* session.connect();
          expect(snapshotText(first.snapshot)).toBe("Count: 0");

          yield* Effect.sync(() => advanceExternalCounter?.());
          yield* Effect.yieldNow;
          expect(yield* first.receive).toMatchObject({
            type: "mutations",
            generation: first.generation,
          });
          yield* first.close;

          yield* Effect.sync(() => advanceExternalCounter?.());
          yield* Effect.yieldNow;

          const second = yield* session.connect();
          expect(snapshotText(second.snapshot)).toBe("Count: 2");
        }),
      ),
    );

    expect(advanceExternalCounter).toBeUndefined();
  });

  it("keeps component state independent between sessions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const firstSession = yield* makeLiveSession(<SessionCounter />);
          const secondSession = yield* makeLiveSession(<SessionCounter />);
          const first = yield* firstSession.connect();
          const second = yield* secondSession.connect();

          yield* connectionEvent(
            first,
            elementByDomId(first.snapshot, "session-counter"),
          );
          yield* first.receive;

          expect(
            textContent(
              elementByDomId(yield* firstSession.snapshot(), "session-counter"),
            ),
          ).toBe("Count: 1");
          expect(
            textContent(elementByDomId(second.snapshot, "session-counter")),
          ).toBe("Count: 0");
        }),
      ),
    );
  });

  it("fails a slow connection on outbound overflow and recovers by snapshot", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<ExternalCounter />, {
            outboundQueueCapacity: 1,
          });
          const connection = yield* session.connect();

          yield* Effect.sync(() => advanceExternalCounter?.());
          yield* Effect.yieldNow;
          yield* Effect.sync(() => advanceExternalCounter?.());
          yield* Effect.yieldNow;

          expect(yield* connection.receive).toMatchObject({
            type: "mutations",
          });
          const overflowError = yield* Effect.flip(connection.receive);
          expect(overflowError).toBeInstanceOf(ConnectionOverflowError);

          const reconnected = yield* session.connect();
          expect(snapshotText(reconnected.snapshot)).toBe("Count: 2");
        }),
      ),
    );
  });

  it("reports event failures without terminating the session worker", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<BrokenSessionEvent />);
          const connection = yield* session.connect();
          const button = elementByDomId(
            connection.snapshot,
            "broken-session-event",
          );

          const eventError = yield* Effect.flip(
            connectionEvent(connection, button),
          );
          expect(eventError).toBeInstanceOf(RendererEventError);
          expect(yield* session.snapshot()).toMatchObject({ revision: 1 });
        }),
      ),
    );
  });
});

function connectionEvent(
  connection: {
    readonly dispatchEvent: (event: {
      readonly nodeId: number;
      readonly event: string;
    }) => Effect.Effect<boolean, unknown>;
  },
  element: HostElementSnapshot,
) {
  return connection.dispatchEvent({
    nodeId: element.id,
    event: "click",
  });
}

function elementByDomId(
  snapshot: HostSnapshot,
  id: string,
): HostElementSnapshot {
  const element = elementsIn(snapshot.root).find(
    (candidate) => candidate.props.id === id,
  );

  if (element === undefined) {
    throw new Error(`No element with DOM id: ${id}`);
  }

  return element;
}

function snapshotText(snapshot: HostSnapshot): string {
  return textContent(snapshot.root);
}

function textContent(node: HostRootSnapshot | HostNodeSnapshot): string {
  if (node.kind === "text") {
    return node.text;
  }

  return node.children.map(textContent).join("");
}

function elementsIn(root: HostRootSnapshot): HostElementSnapshot[] {
  const elements: HostElementSnapshot[] = [];

  const visit = (node: HostNodeSnapshot): void => {
    if (node.kind === "text") {
      return;
    }

    elements.push(node);
    node.children.forEach(visit);
  };

  root.children.forEach(visit);
  return elements;
}
