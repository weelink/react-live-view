import { Duration, Effect } from "effect";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { HostSnapshot } from "../src/index";
import {
  LiveSessionStore,
  SessionExpiredError,
  SessionLimitError,
  SessionNotFoundError,
} from "../src/index";

function StoreCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

function StoreEffect({ onCleanup }: { readonly onCleanup: () => void }) {
  useEffect(() => {
    return () => onCleanup();
  }, [onCleanup]);

  return <div>Store effect</div>;
}

describe("LiveSessionStore", () => {
  it("resumes the same session and preserves React state", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* LiveSessionStore;
          const managed = yield* store.create(<StoreCounter />);
          const first = yield* managed.session.connect();
          const button = first.snapshot.root.children[0];

          if (button?.kind !== "element") {
            throw new Error("Expected the counter button");
          }

          yield* first.dispatchEvent({ nodeId: button.id, event: "click" });
          yield* first.receive;
          yield* first.close;

          const resumed = yield* store.resume(managed.resumeToken);
          expect(resumed.id).toBe(managed.id);
          expect(resumed.resumeToken).toBe(managed.resumeToken);

          const second = yield* resumed.session.connect();
          expect(second.generation).toBeGreaterThan(first.generation);
          expect(snapshotText(second.snapshot)).toBe("Count: 1");
        }).pipe(Effect.provide(LiveSessionStore.layer)),
      ),
    );
  });

  it("expires disconnected sessions and rejects their resume tokens", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* LiveSessionStore;
          const managed = yield* store.create(<StoreCounter />);
          const connection = yield* managed.session.connect();
          yield* connection.close;
          yield* Effect.sleep(Duration.millis(30));

          const error = yield* Effect.flip(store.resume(managed.resumeToken));
          expect(error).toBeInstanceOf(SessionExpiredError);
          expect(yield* store.expireDisconnected()).toBe(0);
          const missing = yield* Effect.flip(store.resume(managed.resumeToken));
          expect(missing).toBeInstanceOf(SessionNotFoundError);
        }).pipe(
          Effect.provide(
            LiveSessionStore.layerWith({
              disconnectedTtl: Duration.millis(20),
            }),
          ),
        ),
      ),
    );
  });

  it("does not expire active sessions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* LiveSessionStore;
          const managed = yield* store.create(<StoreCounter />);
          const connection = yield* managed.session.connect();
          yield* Effect.sleep(Duration.millis(30));

          expect(yield* store.expireDisconnected()).toBe(0);
          yield* connection.close;
          yield* Effect.sleep(Duration.millis(30));
          expect(yield* store.expireDisconnected()).toBe(1);
        }).pipe(
          Effect.provide(
            LiveSessionStore.layerWith({
              disconnectedTtl: Duration.millis(20),
            }),
          ),
        ),
      ),
    );
  });

  it("enforces capacity and allows creation after destruction", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* LiveSessionStore;
          const first = yield* store.create(<StoreCounter />);
          const limitError = yield* Effect.flip(store.create(<StoreCounter />));

          expect(limitError).toBeInstanceOf(SessionLimitError);
          expect(yield* store.count()).toBe(1);
          expect(yield* store.destroy(first.id)).toBe(true);
          expect(yield* store.count()).toBe(0);

          yield* store.create(<StoreCounter />);
          expect(yield* store.count()).toBe(1);
        }).pipe(Effect.provide(LiveSessionStore.layerWith({ maxSessions: 1 }))),
      ),
    );
  });

  it("unmounts session React effects when the store scope closes", async () => {
    const cleanup = vi.fn();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* LiveSessionStore;
          yield* store.create(<StoreEffect onCleanup={cleanup} />);
        }).pipe(Effect.provide(LiveSessionStore.layer)),
      ),
    );

    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

function snapshotText(snapshot: HostSnapshot): string {
  const textFor = (nodes: HostSnapshot["root"]["children"]): string =>
    nodes
      .map((node) =>
        node.kind === "text" ? node.text : textFor(node.children),
      )
      .join("");

  return textFor(snapshot.root.children);
}
