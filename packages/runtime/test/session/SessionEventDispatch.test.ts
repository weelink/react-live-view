import { Effect } from 'effect';
import { act, createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClientEventMessage } from '../../src/protocol/MessageSchema.js';
import { PROTOCOL_VERSION } from '../../src/protocol/MessageSchema.js';
import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { SessionFactory } from '../../src/session/SessionFactory.js';
import type { SessionId } from '../../src/session/SessionId.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Counter() {
  const [count, setCount] = useState(0);

  return createElement(
    'button',
    {
      onClick: () => setCount((current) => current + 1),
      type: 'button',
    },
    String(count)
  );
}

const makeClickMessage = (nodeId: string): ClientEventMessage => ({
  protocolVersion: PROTOCOL_VERSION,
  type: 'client-event',
  bindingId: `${nodeId}:onClick`,
  event: {
    type: 'click',
    target: {
      nodeId,
      tagName: 'button',
    },
    currentTarget: {
      nodeId,
      tagName: 'button',
    },
    button: 0,
    buttons: 1,
    clientX: 10,
    clientY: 20,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Session.dispatchEvent', () => {
  it('dispatches an event to the persistent server React tree', async () => {
    const onClick = vi.fn();

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection({
        send: () => undefined,
        close: () => Effect.void,
      });

      act(() => {
        session.renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());

      expect(nodeId).toBeDefined();

      yield* session.dispatchEvent(makeClickMessage(nodeId!), lease);

      expect(onClick).toHaveBeenCalledOnce();
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });

  it('allows a dispatched handler to update React state', async () => {
    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection({
        send: () => undefined,
        close: () => Effect.void,
      });

      act(() => {
        session.renderer.render(createElement(Counter));
      });

      const [buttonId] = getRootChildren(session.renderer.getHostTree());

      expect(buttonId).toBeDefined();

      const button = getNode(session.renderer.getHostTree(), buttonId!);

      if (button?.kind !== 'element') {
        throw new Error('Expected a button element.');
      }

      const [textId] = button.children;

      expect(textId).toBeDefined();

      act(() => {
        Effect.runSync(session.dispatchEvent(makeClickMessage(buttonId!), lease));
      });

      expect(getNode(session.renderer.getHostTree(), textId!)).toMatchObject({
        kind: 'text',
        text: '1',
      });
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });

  it('does not wait for an asynchronous event handler to complete', async () => {
    let completeHandler: (() => void) | undefined;
    const handlerPromise = new Promise<void>((resolve) => {
      completeHandler = resolve;
    });
    const onClick = vi.fn(() => handlerPromise);

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection({
        send: () => undefined,
        close: () => Effect.void,
      });

      act(() => {
        session.renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());

      expect(nodeId).toBeDefined();

      yield* session.dispatchEvent(makeClickMessage(nodeId!), lease);

      expect(onClick).toHaveBeenCalledOnce();
      expect(completeHandler).toBeDefined();
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });

    completeHandler?.();
    await handlerPromise;
  });

  it('reports a synchronous handler error without terminating the Session', async () => {
    const handlerError = new Error('Handler failed');
    const onClick = vi.fn(() => {
      throw handlerError;
    });
    const reportError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection({
        send: () => undefined,
        close: () => Effect.void,
      });

      act(() => {
        session.renderer.render(createElement('button', { onClick, type: 'button' }, 'Click'));
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());

      expect(nodeId).toBeDefined();

      yield* session.dispatchEvent(makeClickMessage(nodeId!), lease);

      expect(onClick).toHaveBeenCalledOnce();
      expect(reportError).toHaveBeenCalledWith('Unhandled error in a server-side React event handler.', handlerError);

      expect(session.renderer.getHostTree()).toBeDefined();
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });
});
