import { createContext } from 'react';
import type ReactReconciler from 'react-reconciler';
import { ConcurrentRoot, DefaultEventPriority } from 'react-reconciler/constants.js';
import type { HostChildInstance, HostContainer, HostElementInstance, HostTextInstance } from './HostInstance.js';
import {
  appendHostChild,
  insertHostChildBefore,
  makeHostElementInstance,
  makeHostTextInstance,
  removeHostChild,
  updateHostElementProps,
} from './HostInstance.js';
import { commitHostTree } from './HostTreeCommit.js';

type HostPropsInput = Record<string, unknown>;
type TimeoutHandle = ReturnType<typeof setTimeout>;
type NoTimeout = -1;
type TransitionStatus = null;
type HostContext = Readonly<Record<string, never>>;

const EMPTY_HOST_CONTEXT: HostContext = Object.freeze({});

type HostConfig = ReactReconciler.HostConfig<
  string,
  HostPropsInput,
  HostContainer,
  HostElementInstance,
  HostTextInstance,
  never,
  never,
  never,
  never,
  HostChildInstance,
  HostContext,
  never,
  TimeoutHandle,
  NoTimeout,
  TransitionStatus,
  never,
  never,
  never,
  never,
  never,
  never,
  never,
  never
>;

let currentUpdatePriority = DefaultEventPriority;

const hostTransitionContext = createContext<TransitionStatus>(null);

/**
 * Creates the React 19 Host Config used by the server renderer.
 *
 * React mutates Host Instances during commits. The committed Host Tree is
 * synchronized after each commit in resetAfterCommit.
 */
export const createReactHostConfig = (): HostConfig =>
  ({
    rendererVersion: '0.0.1',
    rendererPackageName: '@react-live-view/runtime',
    extraDevToolsConfig: null,
    bindToConsole: () => () => undefined,

    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    isPrimaryRenderer: true,

    noTimeout: -1,

    getRootHostContext: () => EMPTY_HOST_CONTEXT,
    getChildHostContext: (parentHostContext: HostContext) => parentHostContext,

    shouldSetTextContent: () => false,

    createInstance: (type: string, props: HostPropsInput) => makeHostElementInstance(type, props),

    createTextInstance: (text: string) => makeHostTextInstance(text),

    appendInitialChild: (parent: HostElementInstance, child: HostChildInstance) => {
      appendHostChild(parent, child);
    },

    finalizeInitialChildren: () => false,

    getPublicInstance: (instance: HostChildInstance) => instance,

    prepareForCommit: () => null,

    resetAfterCommit: (container: HostContainer) => {
      commitHostTree(container);
      container.onCommit?.(container.tree);
    },

    preparePortalMount: () => undefined,

    appendChild: (parent: HostElementInstance, child: HostChildInstance) => {
      appendHostChild(parent, child);
    },

    appendChildToContainer: (container: HostContainer, child: HostChildInstance) => {
      appendHostChild(container, child);
    },

    insertBefore: (parent: HostElementInstance, child: HostChildInstance, beforeChild: HostChildInstance) => {
      insertHostChildBefore(parent, child, beforeChild);
    },

    insertInContainerBefore: (container: HostContainer, child: HostChildInstance, beforeChild: HostChildInstance) => {
      insertHostChildBefore(container, child, beforeChild);
    },

    removeChild: (parent: HostElementInstance, child: HostChildInstance) => {
      removeHostChild(parent, child);
    },

    removeChildFromContainer: (container: HostContainer, child: HostChildInstance) => {
      removeHostChild(container, child);
    },

    commitUpdate: (
      instance: HostElementInstance,
      _type: string,
      _previousProps: HostPropsInput,
      nextProps: HostPropsInput
    ) => {
      updateHostElementProps(instance, nextProps);
    },

    commitTextUpdate: (instance: HostTextInstance, _previousText: string, nextText: string) => {
      instance.text = nextText;
    },

    clearContainer: (container: HostContainer) => {
      for (const child of [...container.children]) {
        removeHostChild(container, child);
      }
    },

    scheduleTimeout: (callback: (...args: unknown[]) => unknown, delay?: number) => setTimeout(callback, delay ?? 0),

    cancelTimeout: (handle: TimeoutHandle) => {
      clearTimeout(handle);
    },

    supportsMicrotasks: true,

    scheduleMicrotask: (callback: () => unknown) => {
      queueMicrotask(callback);
    },

    getCurrentUpdatePriority: () => currentUpdatePriority,

    setCurrentUpdatePriority: (priority: number) => {
      currentUpdatePriority = priority;
    },

    resolveUpdatePriority: () => currentUpdatePriority,

    NotPendingTransition: null,
    HostTransitionContext: hostTransitionContext,

    getInstanceFromNode: () => null,

    beforeActiveInstanceBlur: () => undefined,
    afterActiveInstanceBlur: () => undefined,

    prepareScopeUpdate: () => undefined,
    getInstanceFromScope: () => null,

    detachDeletedInstance: () => undefined,

    resetFormInstance: () => undefined,

    requestPostPaintCallback: (callback: (time: number) => void) => {
      queueMicrotask(() => callback(Date.now()));
    },

    shouldAttemptEagerTransition: () => false,

    trackSchedulerEvent: () => undefined,

    resolveEventType: () => null,
    resolveEventTimeStamp: () => Date.now(),

    maySuspendCommit: () => false,
    maySuspendCommitOnUpdate: () => false,
    maySuspendCommitInSyncRender: () => false,

    preloadInstance: () => true,
    startSuspendingCommit: () => null,
    suspendInstance: () => undefined,
    suspendOnActiveViewTransition: () => undefined,
    waitForCommitToBeReady: () => null,
    getSuspendedCommitReason: () => null,
  }) as unknown as HostConfig;

/**
 * The React reconciler root tag used by this renderer.
 */
export const reactRootTag = ConcurrentRoot;
