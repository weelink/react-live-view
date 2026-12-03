import type { ReactNode } from "react";
import { createContext } from "react";
import ReactReconciler from "react-reconciler";
import {
  ConcurrentRoot,
  DiscreteEventPriority,
  NoEventPriority,
} from "react-reconciler/constants.js";
import type {
  HostCommit,
  HostContainer,
  HostElementInstance,
  HostInstance,
  HostNodeId,
  HostSnapshot,
  HostTextInstance,
} from "./host-tree";
import { HostTree } from "./host-tree";
import type { ReactHostProps } from "./props";
import { normalizeHostProps } from "./props";

/** Error and commit hooks connecting the synchronous renderer to its owner. */
export interface LiveRendererOptions {
  readonly onCommit?: (commit: HostCommit) => void;
  readonly onUncaughtError?: (error: unknown) => void;
  readonly onCaughtError?: (error: unknown) => void;
  readonly onRecoverableError?: (error: unknown) => void;
}

/**
 * A persistent, synchronous React renderer intended to be owned by one session.
 * Call unmount before releasing the session so React effect cleanup completes.
 */
export interface LiveRenderer {
  /** Mounts the initial element. Mounting twice without unmounting is an error. */
  mount(element: ReactNode): void;
  /** Replaces the root element while React preserves compatible component state. */
  render(element: ReactNode): void;
  /** Invokes a current host handler and flushes its synchronous React updates. */
  dispatchEvent(
    nodeId: HostNodeId,
    browserEvent: string,
    eventData?: unknown,
  ): boolean;
  /** Returns the complete current Host Tree and revision. */
  snapshot(): HostSnapshot;
  /** Takes retained commits, leaving an empty delivery queue. */
  drainCommits(): HostCommit[];
  /** Flushes synchronous React work and passive effects. */
  flush(): void;
  /** Unmounts React and completes layout and passive effect cleanup. */
  unmount(): void;
}

interface LiveHostContext {
  readonly namespace: "html";
}

const htmlHostContext: LiveHostContext = { namespace: "html" };

type LiveHostConfig = ReactReconciler.HostConfig<
  string,
  ReactHostProps,
  HostContainer,
  HostElementInstance,
  HostTextInstance,
  never,
  never,
  never,
  never,
  HostInstance,
  LiveHostContext,
  never,
  ReturnType<typeof setTimeout>,
  null,
  null,
  null,
  null,
  never,
  never,
  never
>;

const HostTransitionContext = createContext<null>(null);

/**
 * Creates an isolated React root and its Host Tree.
 *
 * Version-sensitive react-reconciler calls are contained in this module so the
 * rest of the framework does not depend on reconciler implementation details.
 */
export function createLiveRenderer(
  options: LiveRendererOptions = {},
): LiveRenderer {
  const tree = new HostTree(
    options.onCommit === undefined ? {} : { onCommit: options.onCommit },
  );
  let currentUpdatePriority: number = NoEventPriority;

  const hostConfig: LiveHostConfig = {
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: true,
    supportsTestSelectors: false,
    rendererVersion: "0.1.0-alpha.0",
    rendererPackageName: "react-live-view",
    extraDevToolsConfig: null,
    isPrimaryRenderer: false,
    warnsIfNotActing: false,
    NotPendingTransition: null,
    HostTransitionContext,
    noTimeout: null,

    createInstance(type, props) {
      const normalized = normalizeHostProps(props);
      return tree.createElement(type, normalized.props, normalized.handlers);
    },

    createTextInstance(text) {
      return tree.createText(text);
    },

    appendInitialChild(parent, child) {
      tree.appendInitialChild(parent, child);
    },

    appendChild(parent, child) {
      tree.appendChild(parent, child);
    },

    appendChildToContainer(container, child) {
      tree.appendChild(container.root, child);
    },

    insertBefore(parent, child, beforeChild) {
      tree.insertBefore(parent, child, beforeChild);
    },

    insertInContainerBefore(container, child, beforeChild) {
      tree.insertBefore(container.root, child, beforeChild);
    },

    removeChild(parent, child) {
      tree.removeChild(parent, child);
    },

    removeChildFromContainer(container, child) {
      tree.removeChild(container.root, child);
    },

    clearContainer() {
      tree.clearContainer();
    },

    commitTextUpdate(textInstance, _oldText, newText) {
      tree.updateText(textInstance, newText);
    },

    commitUpdate(instance, _type, _previousProps, nextProps) {
      const normalized = normalizeHostProps(nextProps);
      tree.updateProps(instance, normalized.props, normalized.handlers);
    },

    resetTextContent() {
      // shouldSetTextContent always returns false.
    },

    finalizeInitialChildren() {
      return false;
    },

    shouldSetTextContent() {
      return false;
    },

    getRootHostContext() {
      return htmlHostContext;
    },

    getChildHostContext(parentHostContext) {
      return parentHostContext;
    },

    getPublicInstance(instance) {
      return instance;
    },

    prepareForCommit() {
      return null;
    },

    resetAfterCommit() {
      tree.completeCommit();
    },

    preparePortalMount() {
      // Portals are outside the initial compatibility contract.
    },

    scheduleTimeout(fn, delay) {
      return setTimeout(fn, delay);
    },

    cancelTimeout(id) {
      clearTimeout(id);
    },

    scheduleMicrotask(fn) {
      queueMicrotask(fn);
    },

    getInstanceFromNode() {
      return null;
    },

    beforeActiveInstanceBlur() {},
    afterActiveInstanceBlur() {},
    prepareScopeUpdate() {},

    getInstanceFromScope() {
      return null;
    },

    detachDeletedInstance() {
      // Removed subtrees are unregistered by HostTree.removeChild.
    },

    setCurrentUpdatePriority(newPriority) {
      currentUpdatePriority = newPriority;
    },

    getCurrentUpdatePriority() {
      return currentUpdatePriority;
    },

    resolveUpdatePriority() {
      return currentUpdatePriority === NoEventPriority
        ? DiscreteEventPriority
        : currentUpdatePriority;
    },

    resetFormInstance() {
      // Form actions are outside the initial compatibility contract.
    },

    requestPostPaintCallback(callback) {
      setTimeout(() => callback(Date.now()), 0);
    },

    shouldAttemptEagerTransition() {
      return false;
    },

    trackSchedulerEvent() {
      // Scheduler instrumentation is optional for this renderer.
    },

    resolveEventType() {
      return null;
    },

    resolveEventTimeStamp() {
      return Date.now();
    },

    maySuspendCommit() {
      return false;
    },

    maySuspendCommitOnUpdate() {
      return false;
    },

    maySuspendCommitInSyncRender() {
      return false;
    },

    preloadInstance() {
      return false;
    },

    startSuspendingCommit() {
      return null;
    },

    suspendInstance() {},

    suspendOnActiveViewTransition() {},

    waitForCommitToBeReady() {
      return null;
    },

    getSuspendedCommitReason() {
      return null;
    },

    bindToConsole(methodName, args) {
      const method =
        methodName === "error"
          ? console.error
          : methodName === "warn"
            ? console.warn
            : console.log;

      return () => method(...args);
    },
  };

  const reconciler = ReactReconciler(hostConfig);
  let root: ReactReconciler.OpaqueRoot | null = null;

  const flush = (): void => {
    reconciler.flushSyncWork();
    reconciler.flushPassiveEffects();
    reconciler.flushSyncWork();
  };

  const render = (element: ReactNode): void => {
    if (root === null) {
      root = reconciler.createContainer(
        { root: tree.root },
        ConcurrentRoot,
        null,
        false,
        false,
        "live-",
        (error) => {
          if (options.onUncaughtError !== undefined) {
            options.onUncaughtError(error);
            return;
          }

          throw error;
        },
        (error) => options.onCaughtError?.(error),
        (error) => options.onRecoverableError?.(error),
        () => undefined,
        null,
      );
    }

    reconciler.updateContainerSync(element, root, null, null);
    flush();
  };

  return {
    mount(element) {
      if (root !== null) {
        throw new Error("The live renderer is already mounted");
      }

      render(element);
    },

    render,

    dispatchEvent(nodeId, browserEvent, eventData) {
      const handler = tree.getEventHandler(nodeId, browserEvent);

      if (handler === undefined || root === null) {
        return false;
      }

      reconciler.flushSyncFromReconciler(() => {
        handler(eventData);
      });
      flush();
      return true;
    },

    snapshot() {
      return tree.snapshot();
    },

    drainCommits() {
      return tree.drainCommits();
    },

    flush,

    unmount() {
      if (root === null) {
        return;
      }

      reconciler.updateContainerSync(null, root, null, null);
      flush();
      root = null;
    },
  };
}
