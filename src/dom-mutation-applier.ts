import { normalizeBrowserEvent } from "./browser-events";
import type {
  HostCommit,
  HostMutation,
  HostNodeId,
  HostNodeSnapshot,
  HostSnapshot,
} from "./host-tree";
import type { JsonValue } from "./json";
import type { HostProps } from "./props";

/** A JSON-safe native browser event queued for its owning session. */
export interface DomClientEvent {
  readonly nodeId: HostNodeId;
  readonly event: string;
  readonly data: JsonValue;
}

interface DomMutationApplierOptions {
  readonly root: Element;
  readonly onEvent: (event: DomClientEvent) => void;
}

/** Signals that mutation continuity was lost and a snapshot is required. */
export class RevisionMismatchError extends Error {
  constructor(
    readonly expectedBaseRevision: number,
    readonly receivedBaseRevision: number,
    readonly receivedRevision: number,
  ) {
    super(
      `Cannot apply revision ${receivedRevision} on base ${receivedBaseRevision}; current revision is ${expectedBaseRevision}`,
    );
  }
}

/**
 * Applies server snapshots and revisioned mutations to one browser DOM root.
 *
 * Like HostTree, this is a class because each instance owns tightly coupled
 * mutable state: node identity, listener registrations, controlled props, and
 * the current revision. Exposing mutations through methods keeps those maps
 * consistent and avoids module-level state. No React or React DOM tree exists
 * on this side of the server-rendered boundary.
 */
export class DomMutationApplier {
  private readonly root: Element;
  private readonly onEvent: (event: DomClientEvent) => void;
  private readonly nodes = new Map<HostNodeId, Node>();
  private readonly listeners = new Map<
    HostNodeId,
    Map<string, EventListener>
  >();
  private readonly elementProps = new Map<HostNodeId, HostProps>();
  private currentRevision = 0;

  constructor(options: DomMutationApplierOptions) {
    this.root = options.root;
    this.onEvent = options.onEvent;
    this.nodes.set(0, options.root);
  }

  get revision(): number {
    return this.currentRevision;
  }

  /** Replaces all server-owned DOM with a complete snapshot. */
  applySnapshot(snapshot: HostSnapshot): void {
    this.clear();
    this.currentRevision = snapshot.revision;

    for (const child of snapshot.root.children) {
      this.root.appendChild(this.createNode(child));
    }
  }

  /**
   * Applies a batch if its base matches the current revision.
   * Duplicate batches are ignored; mismatches require snapshot recovery.
   */
  applyCommit(commit: HostCommit): void {
    if (commit.revision <= this.currentRevision) {
      return;
    }

    if (commit.baseRevision !== this.currentRevision) {
      throw new RevisionMismatchError(
        this.currentRevision,
        commit.baseRevision,
        commit.revision,
      );
    }

    for (const mutation of commit.mutations) {
      this.applyMutation(mutation);
    }

    this.currentRevision = commit.revision;
  }

  /**
   * Restores controlled value/checked props after an input or change event.
   * This covers server handlers that intentionally leave the value unchanged.
   */
  restoreControlledState(nodeId: HostNodeId): void {
    const node = this.nodes.get(nodeId);
    const props = this.elementProps.get(nodeId);

    if (!(node instanceof Element) || props === undefined) {
      return;
    }

    if (Object.hasOwn(props, "value")) {
      setDomProp(node, "value", props.value);
    }

    if (Object.hasOwn(props, "checked")) {
      setDomProp(node, "checked", props.checked);
    }
  }

  /** Removes listeners and all server-owned nodes from the root. */
  dispose(): void {
    this.clear();
    this.currentRevision = 0;
  }

  private clear(): void {
    for (const [nodeId, listeners] of this.listeners) {
      const node = this.nodes.get(nodeId);

      if (node instanceof Element) {
        for (const [eventName, listener] of listeners) {
          node.removeEventListener(eventName, listener);
        }
      }
    }

    this.root.replaceChildren();
    this.nodes.clear();
    this.nodes.set(0, this.root);
    this.listeners.clear();
    this.elementProps.clear();
  }

  private applyMutation(mutation: HostMutation): void {
    switch (mutation.type) {
      case "insert": {
        const parent = this.requireElement(mutation.parentId);
        const existing = this.nodes.get(mutation.node.id);
        const child = existing ?? this.createNode(mutation.node);

        if (existing !== undefined) {
          assertMatchingNode(existing, mutation.node);
          existing.parentNode?.removeChild(existing);
        }

        parent.insertBefore(child, parent.childNodes.item(mutation.index));
        return;
      }

      case "remove": {
        const parent = this.requireElement(mutation.parentId);
        const child = this.requireNode(mutation.nodeId);
        parent.removeChild(child);
        this.unregisterSubtree(child);
        return;
      }

      case "update-props": {
        const element = this.requireElement(mutation.nodeId);
        const current = this.elementProps.get(mutation.nodeId) ?? {};
        const next: Record<string, JsonValue> = { ...current };

        for (const [name, value] of Object.entries(mutation.set)) {
          setDomProp(element, name, value);
          next[name] = value;
        }

        for (const name of mutation.remove) {
          removeDomProp(element, name);
          delete next[name];
        }

        this.elementProps.set(mutation.nodeId, next);
        return;
      }

      case "update-text": {
        const node = this.requireNode(mutation.nodeId);

        if (!(node instanceof Text)) {
          throw new TypeError(`Node ${mutation.nodeId} is not a text node`);
        }

        node.textContent = mutation.text;
        return;
      }

      case "update-events": {
        const element = this.requireElement(mutation.nodeId);
        this.replaceEvents(element, mutation.nodeId, mutation.events);
        return;
      }
    }
  }

  private createNode(snapshot: HostNodeSnapshot): Node {
    if (snapshot.kind === "text") {
      const text = this.root.ownerDocument.createTextNode(snapshot.text);
      this.nodes.set(snapshot.id, text);
      return text;
    }

    const element = this.root.ownerDocument.createElement(snapshot.type);
    this.nodes.set(snapshot.id, element);
    this.elementProps.set(snapshot.id, snapshot.props);

    for (const [name, value] of Object.entries(snapshot.props)) {
      setDomProp(element, name, value);
    }

    this.replaceEvents(element, snapshot.id, snapshot.events);

    for (const child of snapshot.children) {
      element.appendChild(this.createNode(child));
    }

    return element;
  }

  private replaceEvents(
    element: Element,
    nodeId: HostNodeId,
    eventNames: readonly string[],
  ): void {
    const current = this.listeners.get(nodeId) ?? new Map();
    const next = new Set(eventNames);

    for (const [eventName, listener] of current) {
      if (!next.has(eventName)) {
        element.removeEventListener(eventName, listener);
        current.delete(eventName);
      }
    }

    for (const eventName of next) {
      if (current.has(eventName)) {
        continue;
      }

      const listener: EventListener = (event) => {
        if (event.type === "submit") {
          event.preventDefault();
        }

        this.onEvent({
          nodeId,
          event: event.type,
          data: normalizeBrowserEvent(event),
        });
      };
      element.addEventListener(eventName, listener);
      current.set(eventName, listener);
    }

    this.listeners.set(nodeId, current);
  }

  private unregisterSubtree(root: Node): void {
    for (const [nodeId, node] of this.nodes) {
      if (node !== root && !root.contains(node)) {
        continue;
      }

      const listeners = this.listeners.get(nodeId);

      if (node instanceof Element && listeners !== undefined) {
        for (const [eventName, listener] of listeners) {
          node.removeEventListener(eventName, listener);
        }
      }

      this.listeners.delete(nodeId);
      this.elementProps.delete(nodeId);
      this.nodes.delete(nodeId);
    }
  }

  private requireElement(nodeId: HostNodeId): Element {
    const node = this.requireNode(nodeId);

    if (!(node instanceof Element)) {
      throw new TypeError(`Node ${nodeId} is not an element`);
    }

    return node;
  }

  private requireNode(nodeId: HostNodeId): Node {
    const node = this.nodes.get(nodeId);

    if (node === undefined) {
      throw new Error(`Unknown host node: ${nodeId}`);
    }

    return node;
  }
}

function assertMatchingNode(existing: Node, snapshot: HostNodeSnapshot): void {
  if (snapshot.kind === "text") {
    if (!(existing instanceof Text)) {
      throw new TypeError(`Node ${snapshot.id} changed host kind`);
    }

    return;
  }

  if (
    !(existing instanceof Element) ||
    existing.tagName.toLowerCase() !== snapshot.type.toLowerCase()
  ) {
    throw new TypeError(`Node ${snapshot.id} changed element type`);
  }
}

function setDomProp(
  element: Element,
  name: string,
  value: JsonValue | undefined,
): void {
  if (name === "dangerouslySetInnerHTML") {
    throw new Error("dangerouslySetInnerHTML is not supported");
  }

  if (value === undefined || value === null) {
    removeDomProp(element, name);
    return;
  }

  if (name === "style") {
    setStyle(element, value);
    return;
  }

  if (name === "value" && "value" in element) {
    element.value = String(value);
    element.setAttribute("value", String(value));
    return;
  }

  if (name === "checked" && "checked" in element) {
    element.checked = Boolean(value);
    element.toggleAttribute("checked", Boolean(value));
    return;
  }

  const attributeName = domAttributeName(name);

  if (typeof value === "boolean") {
    element.toggleAttribute(attributeName, value);
    return;
  }

  if (typeof value === "object") {
    throw new TypeError(`Unsupported object value for DOM prop: ${name}`);
  }

  element.setAttribute(attributeName, String(value));
}

function removeDomProp(element: Element, name: string): void {
  if (name === "value" && "value" in element) {
    element.value = "";
  }

  if (name === "checked" && "checked" in element) {
    element.checked = false;
  }

  element.removeAttribute(domAttributeName(name));
}

function setStyle(element: Element, value: JsonValue): void {
  if (
    !("style" in element) ||
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new TypeError("style must be an object");
  }

  const style = element.style as CSSStyleDeclaration;
  style.cssText = "";

  for (const [name, entry] of Object.entries(value)) {
    if (entry === null || typeof entry === "object") {
      throw new TypeError(`Unsupported style value for: ${name}`);
    }

    style.setProperty(cssPropertyName(name), String(entry));
  }
}

function domAttributeName(name: string): string {
  switch (name) {
    case "className":
      return "class";
    case "htmlFor":
      return "for";
    case "readOnly":
      return "readonly";
    case "tabIndex":
      return "tabindex";
    default:
      return name;
  }
}

function cssPropertyName(name: string): string {
  if (name.startsWith("--")) {
    return name;
  }

  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
