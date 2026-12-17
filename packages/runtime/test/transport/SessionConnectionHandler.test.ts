import { Deferred, Effect, Exit, Option, Scope } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import type { ClientEventMessage } from '../../src/protocol/MessageSchema.js';
import type { Session } from '../../src/session/Session.js';
import {
  makeSessionConnectionLease,
  type SessionConnection,
  type SessionConnectionLease,
} from '../../src/session/SessionConnection.js';
import type { SessionId } from '../../src/session/SessionId.js';
import { createSessionConnectionHandler } from '../../src/transport/SessionConnectionHandler.js';
import { createTestTransport } from './TestSocket.js';

interface FakeActiveConnection {
  readonly lease: SessionConnectionLease;
  readonly connection: SessionConnection;
}

interface FakeSession {
  readonly session: Session;
  readonly scope: Scope.Closeable;
  readonly getActiveConnection: () => FakeActiveConnection | undefined;
  readonly sendSnapshot: ReturnType<typeof vi.fn>;
  readonly dispatchEvent: ReturnType<typeof vi.fn>;
}

/**
 * Creates a minimal Session test double with an independently managed scope.
 *
 * Replacing a connection closes the previous transport after the new lease
 * has become active. Detaching an obsolete lease cannot detach the new one.
 *
 * @returns A Session test double and its inspection helpers.
 */
const createFakeSession = async (): Promise<FakeSession> => {
  const scope = await Effect.runPromise(Scope.make());

  let activeConnection: FakeActiveConnection | undefined;

  const sendSnapshot = vi.fn((_lease: SessionConnectionLease) => {});

  const dispatchEvent = vi.fn((_message: ClientEventMessage, _lease: SessionConnectionLease) => {});

  const fake: Session = {
    id: 'test-session' as SessionId,
    renderer: undefined as never,
    scope,

    attachConnection: (connection) => {
      const previous = activeConnection;
      const lease = makeSessionConnectionLease();

      activeConnection = {
        lease,
        connection,
      };

      if (previous !== undefined) {
        Effect.runFork(previous.connection.close());
      }

      return lease;
    },

    detachConnection: (lease) => {
      if (activeConnection?.lease === lease) {
        const connection = activeConnection.connection;
        activeConnection = undefined;
        Effect.runFork(connection.close());
      }
    },

    sendSnapshot,

    dispatchEvent: (message, lease) =>
      Effect.sync(() => {
        dispatchEvent(message, lease);
      }),
  };

  return {
    session: fake,
    scope,
    getActiveConnection: () => activeConnection,
    sendSnapshot,
    dispatchEvent,
  };
};

const sessionId = 'test-session' as SessionId;

const createClickMessage = (): ClientEventMessage => ({
  protocolVersion: 1,
  type: 'client-event',
  bindingId: 'node-1:onClick',
  event: {
    type: 'click',
    target: {
      nodeId: 'node-1',
      tagName: 'BUTTON',
    },
    currentTarget: {
      nodeId: 'node-1',
      tagName: 'BUTTON',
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

const closeSessionScope = (scope: Scope.Closeable) => Effect.runPromise(Scope.close(scope, Exit.void));

describe('SessionConnectionHandler', () => {
  it('attaches a transport to the matching Session', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      expect(fakeSession.getActiveConnection()).toBeDefined();
      expect(transport.isClosed()).toBe(false);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('reports and closes the transport when initial snapshot delivery fails', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();
    const error = new Error('Initial snapshot delivery failed.');

    vi.spyOn(transport, 'send').mockImplementation(() => {
      throw error;
    });

    const attachConnection = fakeSession.session.attachConnection;

    vi.spyOn(fakeSession.session, 'attachConnection').mockImplementation((connection) => {
      const lease = attachConnection(connection);

      Effect.runFork(
        connection
          .send({
            protocolVersion: 1,
            type: 'host-tree-snapshot',
            hostRevision: 0,
            snapshot: { root: [] },
          })
          .pipe(
            Effect.catch((sendError) =>
              Effect.sync(() => {
                onError(sendError);
                fakeSession.session.detachConnection(lease);
              })
            )
          )
      );

      return lease;
    });

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        // Effect Socket removes its active handlers but retains one no-op
        // error listener to safely absorb late WebSocket errors.
        expect(transport.listenerCount()).toEqual({
          message: 0,
          close: 0,
          error: 1,
        });
        expect(fakeSession.getActiveConnection()).toBeUndefined();
      });

      expect(onError).toHaveBeenCalledWith(error);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('closes the transport when the Session does not exist', async () => {
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.none()),
      onError,
    });

    await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

    expect(transport.isClosed()).toBe(true);
    expect(transport.sent).toHaveLength(1);
    expect(JSON.parse(transport.sent[0]!)).toEqual({
      protocolVersion: 1,
      type: 'session-expired',
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('sends a snapshot when the client requests one', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      transport.emitMessage(
        JSON.stringify({
          protocolVersion: 1,
          type: 'request-host-tree-snapshot',
        })
      );

      await vi.waitFor(() => {
        const active = fakeSession.getActiveConnection();

        expect(active).toBeDefined();
        expect(fakeSession.sendSnapshot).toHaveBeenCalledWith(active?.lease);
      });
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('reports a snapshot delivery failure and closes the transport', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();
    const error = new Error('Transport send failed.');

    vi.spyOn(transport, 'send').mockImplementation(() => {
      throw error;
    });

    fakeSession.sendSnapshot.mockImplementation((lease) => {
      const active = fakeSession.getActiveConnection();

      if (!active) {
        return;
      }

      if (active.lease === lease) {
        Effect.runFork(
          active.connection
            .send({
              protocolVersion: 1,
              type: 'host-tree-snapshot',
              hostRevision: 0,
              snapshot: { root: [] },
            })
            .pipe(
              Effect.catch((sendError) =>
                Effect.sync(() => {
                  onError(sendError);
                  fakeSession.session.detachConnection(lease);
                })
              )
            )
        );
      }
    });

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      transport.emitMessage(
        JSON.stringify({
          protocolVersion: 1,
          type: 'request-host-tree-snapshot',
        })
      );

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        expect(fakeSession.getActiveConnection()).toBeUndefined();
      });

      expect(onError).toHaveBeenCalledWith(error);
      expect(fakeSession.sendSnapshot).toHaveBeenCalledTimes(1);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('dispatches a validated client event with the active connection lease', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      const message = createClickMessage();

      transport.emitMessage(JSON.stringify(message));

      await vi.waitFor(() => {
        expect(fakeSession.dispatchEvent).toHaveBeenCalledTimes(1);
      });

      const active = fakeSession.getActiveConnection();

      expect(fakeSession.dispatchEvent).toHaveBeenCalledWith(message, active?.lease);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('preserves ordered client events while a bounded inbound queue is under pressure', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const dispatched: string[] = [];
    const gate = await Effect.runPromise(Deferred.make<void>());
    const dispatchSpy = vi.spyOn(fakeSession.session, 'dispatchEvent').mockImplementation((message) =>
      Effect.gen(function* () {
        if (dispatched.length === 0) {
          yield* Deferred.await(gate);
        }
        dispatched.push(message.bindingId);
      })
    );

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      for (let index = 0; index < 100; index += 1) {
        transport.emitMessage(
          JSON.stringify({
            ...createClickMessage(),
            bindingId: `node-${index}:onClick`,
          })
        );
      }

      await vi.waitFor(() => {
        expect(dispatchSpy).toHaveBeenCalledTimes(1);
      });

      await Effect.runPromise(Deferred.succeed(gate, undefined));

      await vi.waitFor(() => {
        expect(dispatchSpy).toHaveBeenCalledTimes(100);
      });

      expect(dispatched).toEqual(Array.from({ length: 100 }, (_, index) => `node-${index}:onClick`));
    } finally {
      await Effect.runPromise(Deferred.succeed(gate, undefined));
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('closes the transport when the incoming JSON is invalid', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      transport.emitMessage('{invalid-json');

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        expect(fakeSession.getActiveConnection()).toBeUndefined();
      });

      expect(onError).toHaveBeenCalledTimes(1);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('closes the transport when the client sends a server-to-client message', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      transport.emitMessage(
        JSON.stringify({
          protocolVersion: 1,
          type: 'host-tree-commit',
          commitId: 'commit-1',
          hostRevision: 1,
          mutations: [],
        })
      );

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        expect(fakeSession.getActiveConnection()).toBeUndefined();
      });

      expect(onError).toHaveBeenCalledTimes(1);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('closes the transport and detaches its lease when a transport error occurs', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();
    const error = new Error('Transport failed.');

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      transport.emitError(error);

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        expect(fakeSession.getActiveConnection()).toBeUndefined();
      });

      expect(onError).toHaveBeenCalledWith(error);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('does not let an old connection detach its replacement', async () => {
    const fakeSession = await createFakeSession();
    const firstTransport = createTestTransport();
    const secondTransport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, firstTransport.socket));
      const firstLease = fakeSession.getActiveConnection()?.lease;

      await Effect.runPromise(handler.connectSocket(sessionId, secondTransport.socket));
      const secondLease = fakeSession.getActiveConnection()?.lease;

      expect(firstLease).toBeDefined();
      expect(secondLease).toBeDefined();
      expect(secondLease).not.toBe(firstLease);
      await vi.waitFor(() => expect(firstTransport.isClosed()).toBe(true));
      expect(secondTransport.isClosed()).toBe(false);
      expect(fakeSession.getActiveConnection()?.lease).toBe(secondLease);

      const message = createClickMessage();

      secondTransport.emitMessage(JSON.stringify(message));

      await vi.waitFor(() => {
        expect(fakeSession.dispatchEvent).toHaveBeenCalledTimes(1);
      });

      expect(fakeSession.dispatchEvent).toHaveBeenCalledWith(message, secondLease);
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('does not attach a connection attempt after it has been superseded', async () => {
    const fakeSession = await createFakeSession();
    const firstTransport = createTestTransport();
    const secondTransport = createTestTransport();
    const acquisitionStarted = await Effect.runPromise(Deferred.make<void>());
    const acquisitionGate = await Effect.runPromise(Deferred.make<void>());

    let currentToken: object | undefined;

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onConnect: (_id, token) =>
        Effect.sync(() => {
          currentToken = token;
          return true;
        }),
      isCurrentConnection: (_id, token) => Effect.sync(() => currentToken === token),
    });

    // Hold the first connection during Socket reader acquisition. The second
    // connection can then become active before the first one is ready to attach.
    const delayedSocket = new Proxy(firstTransport.socket, {
      get(target, property, receiver) {
        if (property === 'reader') {
          return Effect.gen(function* () {
            yield* Deferred.succeed(acquisitionStarted, undefined);
            yield* Deferred.await(acquisitionGate);
            return yield* target.reader;
          });
        }

        return Reflect.get(target, property, receiver);
      },
    }) as typeof firstTransport.socket;

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, delayedSocket));
      await Effect.runPromise(Deferred.await(acquisitionStarted));

      await Effect.runPromise(handler.connectSocket(sessionId, secondTransport.socket));
      const secondLease = fakeSession.getActiveConnection()?.lease;

      expect(secondLease).toBeDefined();
      expect(secondTransport.isClosed()).toBe(false);

      await Effect.runPromise(Deferred.succeed(acquisitionGate, undefined));

      await vi.waitFor(() => {
        expect(firstTransport.isClosed()).toBe(true);
      });

      expect(secondTransport.isClosed()).toBe(false);
      expect(fakeSession.getActiveConnection()?.lease).toBe(secondLease);
    } finally {
      await Effect.runPromise(Deferred.succeed(acquisitionGate, undefined));
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('encodes outgoing Session messages as protocol JSON', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

      const active = fakeSession.getActiveConnection();

      if (active) {
        await Effect.runPromise(
          active.connection.send({
            protocolVersion: 1,
            type: 'host-tree-commit',
            commitId: 'commit-1',
            hostRevision: 1,
            mutations: [],
          })
        );
      }

      expect(transport.sent).toHaveLength(1);
      expect(JSON.parse(transport.sent[0])).toEqual({
        protocolVersion: 1,
        type: 'host-tree-commit',
        commitId: 'commit-1',
        hostRevision: 1,
        mutations: [],
      });
    } finally {
      await closeSessionScope(fakeSession.scope);
    }
  });

  it('closes and detaches the connection when the Session scope closes', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

    expect(fakeSession.getActiveConnection()).toBeDefined();
    expect(transport.isClosed()).toBe(false);

    await closeSessionScope(fakeSession.scope);

    expect(transport.isClosed()).toBe(true);
    expect(fakeSession.getActiveConnection()).toBeUndefined();
  });

  it('unsubscribes transport listeners when the Session scope closes', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    await Effect.runPromise(handler.connectSocket(sessionId, transport.socket));

    expect(transport.listenerCount().message).toBeGreaterThan(0);

    await closeSessionScope(fakeSession.scope);

    // Events emitted after cleanup must no longer reach the connection Fiber.
    transport.emitMessage(
      JSON.stringify({
        protocolVersion: 1,
        type: 'request-host-tree-snapshot',
      })
    );

    expect(fakeSession.sendSnapshot).not.toHaveBeenCalled();
    expect(transport.listenerCount()).toEqual({ message: 0, close: 0, error: 1 });
    // A late error after scope cleanup is absorbed by Effect Socket's sentinel.
    expect(() => transport.emitError(new Error('Late WebSocket error.'))).not.toThrow();
  });
});
