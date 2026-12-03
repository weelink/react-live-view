import type { ReactNode } from "react";
import {
  Component,
  useEffect,
  useLayoutEffect,
  useReducer,
  useState,
} from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HostCommit,
  HostElementSnapshot,
  HostNodeSnapshot,
  HostRootSnapshot,
  HostSnapshot,
  LiveRenderer,
  LiveRendererOptions,
} from "../src/index";
import { createLiveRenderer } from "../src/index";

const renderers: LiveRenderer[] = [];

function makeRenderer(options?: LiveRendererOptions): LiveRenderer {
  const renderer = createLiveRenderer(options);
  renderers.push(renderer);
  return renderer;
}

function elementByDomId(
  snapshot: HostSnapshot,
  id: string,
): HostElementSnapshot {
  const element = allSnapshotElements(snapshot.root).find(
    (candidate) => candidate.props.id === id,
  );

  if (element === undefined) {
    throw new Error(`No host element with DOM id: ${id}`);
  }

  return element;
}

function elementsByType(
  snapshot: HostSnapshot,
  type: string,
): HostElementSnapshot[] {
  return allSnapshotElements(snapshot.root).filter(
    (element) => element.type === type,
  );
}

function textContent(node: HostRootSnapshot | HostNodeSnapshot): string {
  if (node.kind === "text") {
    return node.text;
  }

  return node.children.map(textContent).join("");
}

function allSnapshotElements(root: HostRootSnapshot): HostElementSnapshot[] {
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

function StateCounter() {
  const [count, setCount] = useState(0);

  return (
    <button
      id="counter"
      type="button"
      onClick={() => setCount((value) => value + 1)}
    >
      Count: {count}
    </button>
  );
}

function ReducerCounter() {
  const [count, dispatch] = useReducer(
    (state: number, amount: number) => state + amount,
    0,
  );

  return (
    <button id="reducer" type="button" onClick={() => dispatch(2)}>
      {count}
    </button>
  );
}

interface KeyedListProps {
  readonly order: readonly string[];
  readonly onSelect: (value: string) => void;
}

function KeyedList({ order, onSelect }: KeyedListProps) {
  return (
    <ul>
      {order.map((value) => (
        <li key={value} data-value={value}>
          <button type="button" onClick={() => onSelect(value)}>
            {value}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface TickerProps {
  readonly onEffectCleanup: () => void;
  readonly onLayoutCleanup: () => void;
}

function Ticker({ onEffectCleanup, onLayoutCleanup }: TickerProps) {
  const [ticks, setTicks] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setTicks((value) => value + 1);
    }, 1000);

    return () => {
      clearInterval(timer);
      onEffectCleanup();
    };
  }, [onEffectCleanup]);

  useLayoutEffect(() => {
    return () => onLayoutCleanup();
  }, [onLayoutCleanup]);

  return <output id="ticker">{ticks}</output>;
}

function CallbackHandler({
  onSelect,
}: {
  readonly onSelect: (value: string) => void;
}) {
  return (
    <button id="handler" type="button" onClick={() => onSelect("selected")}>
      Select
    </button>
  );
}

class TestErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <p id="error-fallback">Recovered</p>
    ) : (
      this.props.children
    );
  }
}

function BrokenRender(): ReactNode {
  throw new Error("Render failed");
}

function BrokenEvent() {
  return (
    <button
      id="broken-event"
      type="button"
      onClick={() => {
        throw new Error("Event failed");
      }}
    >
      Fail
    </button>
  );
}

afterEach(() => {
  for (const renderer of renderers.splice(0)) {
    renderer.unmount();
  }

  vi.useRealTimers();
});

describe("live React renderer", () => {
  it("renders a function component and handles useState events", () => {
    const renderer = makeRenderer();
    renderer.mount(<StateCounter />);
    renderer.drainCommits();

    const initialButton = elementByDomId(renderer.snapshot(), "counter");
    expect(textContent(initialButton)).toBe("Count: 0");
    expect(initialButton.events).toEqual(["click"]);
    expect(initialButton.props).not.toHaveProperty("onClick");

    expect(renderer.dispatchEvent(initialButton.id, "click")).toBe(true);

    const updatedButton = elementByDomId(renderer.snapshot(), "counter");
    const commits = renderer.drainCommits();
    expect(updatedButton.id).toBe(initialButton.id);
    expect(textContent(updatedButton)).toBe("Count: 1");
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ baseRevision: 1, revision: 2 });
    expect(commits[0]?.mutations).toContainEqual({
      type: "update-text",
      nodeId: expect.any(Number),
      text: "1",
    });
  });

  it("supports useReducer without renderer-specific state APIs", () => {
    const renderer = makeRenderer();
    renderer.mount(<ReducerCounter />);
    renderer.drainCommits();

    const button = elementByDomId(renderer.snapshot(), "reducer");
    renderer.dispatchEvent(button.id, "click");

    expect(textContent(elementByDomId(renderer.snapshot(), "reducer"))).toBe(
      "2",
    );
  });

  it("keeps IDs and handlers stable across keyed moves and cleans removals", () => {
    const onSelect = vi.fn();
    const renderer = makeRenderer();
    renderer.mount(<KeyedList order={["a", "b", "c"]} onSelect={onSelect} />);
    renderer.drainCommits();

    const initialItems = elementsByType(renderer.snapshot(), "li");
    const idsByValue = new Map(
      initialItems.map((item) => [item.props["data-value"], item.id]),
    );
    const initialAButton = initialItems[0]?.children[0];

    expect(initialAButton?.kind).toBe("element");

    renderer.render(<KeyedList order={["c", "b", "a"]} onSelect={onSelect} />);

    const movedItems = elementsByType(renderer.snapshot(), "li");
    expect(
      movedItems.map((item) => [
        item.props["data-value"],
        idsByValue.get(item.props["data-value"]),
      ]),
    ).toEqual([
      ["c", movedItems[0]?.id],
      ["b", movedItems[1]?.id],
      ["a", movedItems[2]?.id],
    ]);

    const moveMutations = renderer
      .drainCommits()
      .flatMap((commit) => commit.mutations);
    expect(moveMutations.some((mutation) => mutation.type === "insert")).toBe(
      true,
    );
    expect(moveMutations.some((mutation) => mutation.type === "remove")).toBe(
      false,
    );

    const movedA = movedItems[2]?.children[0];
    if (movedA?.kind === "element") {
      renderer.dispatchEvent(movedA.id, "click");
    }
    expect(onSelect).toHaveBeenLastCalledWith("a");

    renderer.render(<KeyedList order={["c", "b"]} onSelect={onSelect} />);

    if (initialAButton?.kind === "element") {
      expect(renderer.dispatchEvent(initialAButton.id, "click")).toBe(false);
    }
  });

  it("publishes effect-driven commits and completes effect cleanup", async () => {
    vi.useFakeTimers();
    const effectCleanup = vi.fn();
    const layoutCleanup = vi.fn();
    const publishedCommits: HostCommit[] = [];

    const renderer = makeRenderer({
      onCommit: (commit) => publishedCommits.push(commit),
    });
    renderer.mount(
      <Ticker
        onEffectCleanup={effectCleanup}
        onLayoutCleanup={layoutCleanup}
      />,
    );
    renderer.drainCommits();
    publishedCommits.length = 0;

    await vi.advanceTimersByTimeAsync(1000);

    expect(textContent(elementByDomId(renderer.snapshot(), "ticker"))).toBe(
      "1",
    );
    expect(publishedCommits.length).toBeGreaterThan(0);

    renderer.unmount();
    expect(effectCleanup).toHaveBeenCalledTimes(1);
    expect(layoutCleanup).toHaveBeenCalledTimes(1);
  });

  it("does not emit prop or event mutations when only a callback changes", () => {
    const onSelect = vi.fn();
    const renderer = makeRenderer();
    renderer.mount(<CallbackHandler onSelect={onSelect} />);
    renderer.drainCommits();

    renderer.render(<CallbackHandler onSelect={onSelect} />);

    expect(renderer.drainCommits()).toEqual([]);
  });

  it("renders error boundary fallbacks and reports caught errors", () => {
    const onCaughtError = vi.fn();
    const renderer = makeRenderer({ onCaughtError });

    renderer.mount(
      <TestErrorBoundary>
        <BrokenRender />
      </TestErrorBoundary>,
    );

    expect(
      textContent(elementByDomId(renderer.snapshot(), "error-fallback")),
    ).toBe("Recovered");
    expect(onCaughtError).toHaveBeenCalledWith(expect.any(Error));
  });

  it("propagates event handler failures to the session boundary", () => {
    const renderer = makeRenderer();
    renderer.mount(<BrokenEvent />);
    renderer.drainCommits();
    const button = elementByDomId(renderer.snapshot(), "broken-event");

    expect(() => renderer.dispatchEvent(button.id, "click")).toThrow(
      "Event failed",
    );
  });

  it("mounts and unmounts without React host context errors", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const renderer = makeRenderer();

    renderer.mount(
      <main>
        <span>Hello</span>
      </main>,
    );
    renderer.unmount();

    expect(consoleError).not.toHaveBeenCalled();
  });

  it("patches props and unregisters removed events", () => {
    const renderer = makeRenderer();
    renderer.mount(
      <button
        id="props"
        type="button"
        className="initial"
        onClick={() => undefined}
      >
        Save
      </button>,
    );
    renderer.drainCommits();

    renderer.render(
      <button id="props" type="button" data-status="ready">
        Save
      </button>,
    );

    const button = elementByDomId(renderer.snapshot(), "props");
    const mutations = renderer
      .drainCommits()
      .flatMap((commit) => commit.mutations);

    expect(button.props).toEqual({
      id: "props",
      type: "button",
      "data-status": "ready",
    });
    expect(button.events).toEqual([]);
    expect(mutations).toContainEqual({
      type: "update-props",
      nodeId: button.id,
      set: { "data-status": "ready" },
      remove: ["className"],
    });
    expect(mutations).toContainEqual({
      type: "update-events",
      nodeId: button.id,
      events: [],
    });
    expect(renderer.dispatchEvent(button.id, "click")).toBe(false);
  });
});
