// @vitest-environment happy-dom

import { createServer } from "node:http";
import { Duration, Effect } from "effect";
import { useState } from "react";
import { fetch as nodeFetch } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachSessionTransport,
  createNodePollingRequestListener,
  makeBrowserRuntime,
  makeBrowserTransportConnection,
  makeFetchPollingTransport,
  makeLiveSession,
  makePollingServerTransport,
} from "../src/index";

function PollingCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("browser long-polling runtime", () => {
  it("runs interactions and snapshot recovery over long polling and POST", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const transport = yield* makePollingServerTransport();
          const httpServer = createServer(
            createNodePollingRequestListener(transport, {
              pollTimeout: Duration.millis(50),
            }),
          );
          yield* Effect.promise(
            () =>
              new Promise<void>((resolve) => {
                httpServer.listen(0, "127.0.0.1", resolve);
              }),
          );
          const address = httpServer.address();

          if (address === null || typeof address === "string") {
            throw new Error("Expected an HTTP server address");
          }

          try {
            const session = yield* makeLiveSession(<PollingCounter />);
            yield* attachSessionTransport(session, transport);
            const client = yield* makeFetchPollingTransport({
              url: `http://127.0.0.1:${address.port}/live`,
              fetch: nodeFetch,
            });
            const connection = yield* makeBrowserTransportConnection(client);
            const runtime = yield* makeBrowserRuntime({ root, connection });
            const button = root.querySelector("button");

            if (button === null) {
              throw new Error("Expected the counter button");
            }

            button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            yield* Effect.promise(() =>
              vi.waitFor(() => {
                expect(button.textContent).toBe("Count: 1");
                expect(runtime.revision()).toBe(2);
              }),
            );

            yield* connection.requestSnapshot;
            yield* Effect.promise(() =>
              vi.waitFor(() => {
                expect(root.querySelector("button")?.textContent).toBe(
                  "Count: 1",
                );
              }),
            );
          } finally {
            httpServer.closeAllConnections();
            yield* Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  httpServer.close(() => resolve());
                }),
            );
          }
        }),
      ),
    );
  });
});
