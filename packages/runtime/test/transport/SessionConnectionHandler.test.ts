import { Effect, Exit, Option, Scope } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import type { ClientEventMessage } from '../../src/protocol/MessageSchema.js';
import type { Session } from '../../src/session/Session.js';
import {
  makeSessionConnectionLease,
  type SessionConnection,
  type SessionConnectionLease,
} from '../../src/session/SessionConnection.js';
import type { SessionId } from '../../src/session/SessionId.js';
import type { DuplexTransport } from '../../src/transport/DuplexTransport.js';
import { createSessionConnectionHandler } from '../../src/transport/SessionConnectionHandler.js';

interface TransportHandlers {
  readonly message: Set<(data: string) => void>;
  readonly close: Set<() => void>;
  readonly error: Set<(error: Error) => void>;
}

interface TestTransport extends DuplexTransport {
  readonly sent: string[];
  readonly isClosed: () => boolean;
  readonly emitMessage: (data: string) => void;
  readonly emitError: (error: Error) => void;
  readonly listenerCount: () => {
    readonly message: number;
    readonly close: number;
    readonly error: number;
  };
}

/**
 * Creates an in-memory transport for connection-handler tests.
 *
 * @returns A transport with helpers for simulating incoming messages and
 * inspecting outgoing messages.
 */
const createTestTransport = (): TestTransport => {
  const handlers: TransportHandlers = {
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };

  const sent: string[] = [];
  let closed = false;

  const transport: TestTransport = {
    sent,

    send: (data) => {
      if (closed) {
        throw new Error('Cannot send through a closed test transport.');
      }

      sent.push(data);
    },

    close: () => {
      if (closed) {
        return;
      }

      closed = true;

      for (const handler of [...handlers.close]) {
        handler();
      }
    },

    onMessage: (handler) => {
      handlers.message.add(handler);
      return () => handlers.message.delete(handler);
    },

    onClose: (handler) => {
      handlers.close.add(handler);
      return () => handlers.close.delete(handler);
    },

    onError: (handler) => {
      handlers.error.add(handler);
      return () => handlers.error.delete(handler);
    },

    isClosed: () => closed,

    emitMessage: (data) => {
      if (closed) {
        return;
      }

      for (const handler of [...handlers.message]) {
        handler(data);
      }
    },

    emitError: (error) => {
      if (closed) {
        return;
      }

      for (const handler of [...handlers.error]) {
        handler(error);
      }
    },

    listenerCount: () => ({
      message: handlers.message.size,
      close: handlers.close.size,
      error: handlers.error.size,
    }),
  };

  return transport;
};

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

      previous?.connection.close();

      return lease;
    },

    detachConnection: (lease) => {
      if (activeConnection?.lease === lease) {
        const connection = activeConnection.connection;
        activeConnection = undefined;
        connection.close();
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
      await Effect.runPromise(handler.connect(sessionId, transport));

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

      try {
        connection.send({
          protocolVersion: 1,
          type: 'host-tree-snapshot',
          hostRevision: 0,
          snapshot: { root: [] },
        });
      } catch (error) {
        fakeSession.session.detachConnection(lease);
        throw error;
      }

      return lease;
    });

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connect(sessionId, transport));

      await vi.waitFor(() => {
        expect(transport.isClosed()).toBe(true);
        expect(transport.listenerCount()).toEqual({
          message: 0,
          close: 0,
          error: 0,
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

    await Effect.runPromise(handler.connect(sessionId, transport));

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
      await Effect.runPromise(handler.connect(sessionId, transport));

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
        active.connection.send({
          protocolVersion: 1,
          type: 'host-tree-snapshot',
          hostRevision: 0,
          snapshot: { root: [] },
        });
      }
    });

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connect(sessionId, transport));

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
      await Effect.runPromise(handler.connect(sessionId, transport));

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

  it('closes the transport when the incoming JSON is invalid', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
      onError,
    });

    try {
      await Effect.runPromise(handler.connect(sessionId, transport));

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
      await Effect.runPromise(handler.connect(sessionId, transport));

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
      await Effect.runPromise(handler.connect(sessionId, transport));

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
      await Effect.runPromise(handler.connect(sessionId, firstTransport));
      const firstLease = fakeSession.getActiveConnection()?.lease;

      await Effect.runPromise(handler.connect(sessionId, secondTransport));
      const secondLease = fakeSession.getActiveConnection()?.lease;

      expect(firstLease).toBeDefined();
      expect(secondLease).toBeDefined();
      expect(secondLease).not.toBe(firstLease);
      expect(firstTransport.isClosed()).toBe(true);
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

  it('encodes outgoing Session messages as protocol JSON', async () => {
    const fakeSession = await createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: () => Effect.succeed(Option.some(fakeSession.session)),
    });

    try {
      await Effect.runPromise(handler.connect(sessionId, transport));

      const active = fakeSession.getActiveConnection();

      active?.connection.send({
        protocolVersion: 1,
        type: 'host-tree-commit',
        commitId: 'commit-1',
        hostRevision: 1,
        mutations: [],
      });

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

    await Effect.runPromise(handler.connect(sessionId, transport));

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

    await Effect.runPromise(handler.connect(sessionId, transport));

    expect(transport.onMessage).toBeDefined();

    await closeSessionScope(fakeSession.scope);

    // Events emitted after cleanup must no longer reach the connection Fiber.
    transport.emitMessage(
      JSON.stringify({
        protocolVersion: 1,
        type: 'request-host-tree-snapshot',
      })
    );

    expect(fakeSession.sendSnapshot).not.toHaveBeenCalled();
  });
});
