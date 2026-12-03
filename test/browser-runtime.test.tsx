// @vitest-environment happy-dom

import { Effect } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeBrowserRuntime, makeLiveSession } from "../src/index";

function BrowserCounter() {
  const [count, setCount] = useState(0);

  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

function AcceptingInput() {
  const [value, setValue] = useState("server");

  return (
    <input value={value} onChange={(event) => setValue(event.target.value)} />
  );
}

function RejectingInput() {
  const [value] = useState("server");

  return <input value={value} onChange={() => undefined} />;
}

function SearchForm() {
  const [status, setStatus] = useState("idle");

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setStatus("submitted");
        }}
      >
        <input name="query" />
        <button type="submit">Search</button>
      </form>
      <output>{status}</output>
    </>
  );
}

function KeyedBrowserList() {
  const [reversed, setReversed] = useState(false);
  const [selected, setSelected] = useState("none");
  const order = reversed ? ["c", "b", "a"] : ["a", "b", "c"];

  return (
    <>
      <button id="reverse" type="button" onClick={() => setReversed(true)}>
        Reverse
      </button>
      <ul>
        {order.map((value) => (
          <li key={value} data-value={value}>
            <button type="button" onClick={() => setSelected(value)}>
              {value}
            </button>
          </li>
        ))}
      </ul>
      <output>{selected}</output>
    </>
  );
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("browser runtime", () => {
  it("applies snapshots and turns native events into DOM mutations", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<BrowserCounter />);
          const connection = yield* session.connect();
          const runtime = yield* makeBrowserRuntime({ root, connection });
          const button = elementIn<HTMLButtonElement>(root, "button");

          expect(button.textContent).toBe("Count: 0");
          button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

          yield* waitFor(() => {
            expect(button.textContent).toBe("Count: 1");
            expect(runtime.revision()).toBe(2);
          });
        }),
      ),
    );
  });

  it("applies accepted controlled-input changes from the server", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<AcceptingInput />);
          const connection = yield* session.connect();
          const runtime = yield* makeBrowserRuntime({ root, connection });
          const input = elementIn<HTMLInputElement>(root, "input");

          input.value = "client";
          input.dispatchEvent(new Event("change", { bubbles: true }));

          yield* waitFor(() => {
            expect(runtime.revision()).toBe(2);
            expect(input.value).toBe("client");
          });
        }),
      ),
    );
  });

  it("restores a controlled input when the server rejects an edit", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<RejectingInput />);
          const connection = yield* session.connect();
          yield* makeBrowserRuntime({ root, connection });
          const input = elementIn<HTMLInputElement>(root, "input");

          input.value = "client";
          input.dispatchEvent(new Event("change", { bubbles: true }));

          yield* waitFor(() => {
            expect(input.value).toBe("server");
          });
        }),
      ),
    );
  });

  it("prevents submit defaults and supports React preventDefault handlers", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<SearchForm />);
          const connection = yield* session.connect();
          yield* makeBrowserRuntime({ root, connection });
          const form = elementIn<HTMLFormElement>(root, "form");
          const input = elementIn<HTMLInputElement>(root, "input");
          const output = elementIn<HTMLOutputElement>(root, "output");
          const submit = new Event("submit", {
            bubbles: true,
            cancelable: true,
          });

          input.value = "live";
          form.dispatchEvent(submit);

          expect(submit.defaultPrevented).toBe(true);
          yield* waitFor(() => {
            expect(output.textContent).toBe("submitted");
          });
        }),
      ),
    );
  });

  it("moves keyed DOM nodes without replacing their event listeners", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* makeLiveSession(<KeyedBrowserList />);
          const connection = yield* session.connect();
          yield* makeBrowserRuntime({ root, connection });
          const reverse = elementIn<HTMLButtonElement>(root, "#reverse");
          const originalA = elementIn<HTMLButtonElement>(
            root,
            "[data-value='a'] button",
          );

          reverse.dispatchEvent(new MouseEvent("click", { bubbles: true }));

          yield* waitFor(() => {
            expect(
              [...root.querySelectorAll("li")].map((item) =>
                item.getAttribute("data-value"),
              ),
            ).toEqual(["c", "b", "a"]);
          });

          const movedA = elementIn<HTMLButtonElement>(
            root,
            "[data-value='a'] button",
          );
          expect(movedA).toBe(originalA);

          movedA.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          yield* waitFor(() => {
            expect(
              elementIn<HTMLOutputElement>(root, "output").textContent,
            ).toBe("a");
          });
        }),
      ),
    );
  });
});

function elementIn<T extends Element>(root: Element, selector: string): T {
  const element = root.querySelector(selector);

  if (element === null) {
    throw new Error(`No element matches: ${selector}`);
  }

  return element as T;
}

function waitFor(assertion: () => void): Effect.Effect<void> {
  return Effect.promise(() => vi.waitFor(assertion));
}
