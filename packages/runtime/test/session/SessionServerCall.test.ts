import { Effect } from 'effect';
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createClientComponentReference } from '../../src/internal/ClientComponentReference.js';
import type { ClientCallMessage, ClientCallResultMessage } from '../../src/protocol/MessageSchema.js';
import { PROTOCOL_VERSION } from '../../src/protocol/MessageSchema.js';
import { getRootChildren } from '../../src/renderer/HostTree.js';
import { SessionFactory } from '../../src/session/SessionFactory.js';
import type { SessionId } from '../../src/session/SessionId.js';
import type { SessionServerMessage } from '../../src/session/SessionConnection.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ClientReference = createClientComponentReference('rlv-client:ClientComposer.tsx#default');

const makeCall = (nodeId: string, callId = 'call-1'): ClientCallMessage => ({
  protocolVersion: PROTOCOL_VERSION,
  type: 'client-call',
  callId,
  nodeId,
  method: 'submit',
  args: ['hello'],
});

const waitForResult = async (
  messages: readonly SessionServerMessage[],
  callId: string
): Promise<ClientCallResultMessage> => {
  let result: ClientCallResultMessage | undefined;

  await vi.waitFor(
    () => {
      result = messages.find(
        (message): message is ClientCallResultMessage =>
          message.type === 'client-call-result' && message.callId === callId
      );
      expect(result).toBeDefined();
    },
    { timeout: 5_000 }
  );

  return result!;
};

const makeConnection = (messages: SessionServerMessage[]) => ({
  send: (message: SessionServerMessage) =>
    Effect.sync(() => {
      messages.push(message);
    }),
  close: () => Effect.void,
});

describe('Session.dispatchServerCall', () => {
  it('awaits async capability work and returns its serializable result', async () => {
    const messages: SessionServerMessage[] = [];

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection(makeConnection(messages));

      act(() => {
        session.renderer.render(
          createElement(ClientReference, {
            server: {
              submit: async (draft: string) => {
                await Promise.resolve();
                return { id: `saved:${draft}` };
              },
            },
          })
        );
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());
      expect(nodeId).toBeDefined();

      yield* session.dispatchServerCall(makeCall(nodeId!), lease);

      const result = yield* Effect.tryPromise({
        try: () => waitForResult(messages, 'call-1'),
        catch: (error) => error,
      });

      expect(result).toMatchObject({
        type: 'client-call-result',
        callId: 'call-1',
        result: { id: 'saved:hello' },
      });
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });

  it('does not invoke a call from an obsolete connection lease', async () => {
    const submit = vi.fn(() => 'saved');

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const oldLease = session.attachConnection(makeConnection([]));
      const currentLease = session.attachConnection(makeConnection([]));

      act(() => {
        session.renderer.render(
          createElement(ClientReference, {
            server: { submit },
          })
        );
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());
      expect(nodeId).toBeDefined();

      yield* session.dispatchServerCall(makeCall(nodeId!), oldLease);

      expect(submit).not.toHaveBeenCalled();

      yield* session.dispatchServerCall(makeCall(nodeId!, 'call-2'), currentLease);

      expect(submit).toHaveBeenCalledOnce();
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });

  it('does not return a result after the originating capability is removed', async () => {
    const messages: SessionServerMessage[] = [];
    let completeCall: ((value: { readonly id: string }) => void) | undefined;

    const pendingResult = new Promise<{ readonly id: string }>((resolve) => {
      completeCall = resolve;
    });

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection(makeConnection(messages));

      act(() => {
        session.renderer.render(
          createElement(ClientReference, {
            server: {
              submit: () => pendingResult,
            },
          })
        );
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());
      expect(nodeId).toBeDefined();

      yield* session.dispatchServerCall(makeCall(nodeId!, 'call-3'), lease);

      act(() => {
        session.renderer.render(null);
      });

      completeCall?.({ id: 'too-late' });

      const result = yield* Effect.tryPromise({
        try: () => waitForResult(messages, 'call-3'),
        catch: (error) => error,
      });

      expect(result).toMatchObject({
        type: 'client-call-result',
        callId: 'call-3',
        error: { message: 'Server capability call failed.' },
      });
      expect('result' in result).toBe(false);
    });

    await act(async () => {
      await Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));
    });
  });
  it('returns a sanitized error when the capability result exceeds the protocol size limit', async () => {
    const messages: SessionServerMessage[] = [];
    const reportedErrors: unknown[] = [];

    const program = Effect.gen(function* () {
      const factory = yield* SessionFactory;
      const session = yield* factory.make('session-test' as SessionId);
      const lease = session.attachConnection(makeConnection(messages));

      act(() => {
        session.renderer.render(
          createElement(ClientReference, {
            server: {
              submit: () => 'x'.repeat(1_048_576),
            },
          })
        );
      });

      const [nodeId] = getRootChildren(session.renderer.getHostTree());
      expect(nodeId).toBeDefined();

      yield* session.dispatchServerCall(makeCall(nodeId!, 'call-large'), lease);

      const result = yield* Effect.tryPromise({
        try: () => waitForResult(messages, 'call-large'),
        catch: (error) => error,
      });

      expect(result).toMatchObject({
        type: 'client-call-result',
        callId: 'call-large',
        error: { message: 'Server capability call failed.' },
      });
      expect(reportedErrors).toHaveLength(1);
    });

    await act(async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.provide(
            program,
            SessionFactory.layerWithErrorReporter((_message, error) => {
              reportedErrors.push(error);
            })
          )
        )
      );
    });
  });

});