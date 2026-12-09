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
  };

  return transport;
};

interface FakeActiveConnection {
  readonly lease: SessionConnectionLease;
  readonly connection: SessionConnection;
}

interface FakeSession {
  readonly session: Session;
  readonly getActiveConnection: () => FakeActiveConnection | undefined;
  readonly sendSnapshot: ReturnType<typeof vi.fn>;
}

/**
 * Creates a minimal Session test double.
 *
 * Replacing a connection closes the previous transport after the new lease
 * has become active. Detaching an obsolete lease cannot detach the new one.
 *
 * @returns A Session test double and its inspection helpers.
 */
const createFakeSession = (): FakeSession => {
  let activeConnection: FakeActiveConnection | undefined;

  const sendSnapshot = vi.fn((lease: SessionConnectionLease) => {
    if (activeConnection?.lease !== lease) {
      return;
    }
  });

  const fake: Session = {
    id: 'test-session' as SessionId,
    renderer: undefined as never,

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
        activeConnection = undefined;
      }
    },

    sendSnapshot,

    dispatchEvent: () => {
      throw new Error('The fake Session dispatchEvent should not be called directly.');
    },
  };

  return {
    session: fake,
    getActiveConnection: () => activeConnection,
    sendSnapshot,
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

describe('SessionConnectionHandler', () => {
  it('attaches a transport to the matching Session', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
    });

    await handler.connect(sessionId, transport);

    expect(fakeSession.getActiveConnection()).toBeDefined();
    expect(transport.isClosed()).toBe(false);
  });

  it('closes the transport when the Session does not exist', async () => {
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: async () => undefined,
      dispatchEvent: async () => undefined,
      onError,
    });

    await handler.connect(sessionId, transport);

    expect(transport.isClosed()).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('closes the transport when Session lookup fails', async () => {
    const transport = createTestTransport();
    const error = new Error('Session lookup failed.');
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: async () => {
        throw error;
      },
      dispatchEvent: async () => undefined,
      onError,
    });

    await handler.connect(sessionId, transport);

    expect(transport.isClosed()).toBe(true);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('sends a snapshot when the client requests one', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
    });

    await handler.connect(sessionId, transport);

    transport.emitMessage(
      JSON.stringify({
        protocolVersion: 1,
        type: 'request-host-tree-snapshot',
      })
    );

    const active = fakeSession.getActiveConnection();

    expect(active).toBeDefined();
    expect(fakeSession.sendSnapshot).toHaveBeenCalledWith(active?.lease);
  });

  it('dispatches a validated client event with the active connection lease', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();
    const dispatchEvent = vi.fn(async () => undefined);

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent,
    });

    await handler.connect(sessionId, transport);

    const message = createClickMessage();

    transport.emitMessage(JSON.stringify(message));

    await vi.waitFor(() => {
      expect(dispatchEvent).toHaveBeenCalledTimes(1);
    });

    const active = fakeSession.getActiveConnection();

    expect(dispatchEvent).toHaveBeenCalledWith(fakeSession.session, message, active?.lease);
  });

  it('closes the transport when the incoming JSON is invalid', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
      onError,
    });

    await handler.connect(sessionId, transport);

    transport.emitMessage('{invalid-json');

    expect(transport.isClosed()).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(fakeSession.getActiveConnection()).toBeUndefined();
  });

  it('closes the transport when the client sends a server-to-client message', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
      onError,
    });

    await handler.connect(sessionId, transport);

    transport.emitMessage(
      JSON.stringify({
        protocolVersion: 1,
        type: 'host-tree-commit',
        commitId: 'commit-1',
        hostRevision: 1,
        mutations: [],
      })
    );

    expect(transport.isClosed()).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('closes the transport and detaches its lease when a transport error occurs', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();
    const onError = vi.fn();
    const error = new Error('Transport failed.');

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
      onError,
    });

    await handler.connect(sessionId, transport);

    transport.emitError(error);

    expect(transport.isClosed()).toBe(true);
    expect(onError).toHaveBeenCalledWith(error);
    expect(fakeSession.getActiveConnection()).toBeUndefined();
  });

  it('does not let an old connection detach its replacement', async () => {
    const fakeSession = createFakeSession();
    const firstTransport = createTestTransport();
    const secondTransport = createTestTransport();
    const dispatchEvent = vi.fn(async () => undefined);

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent,
    });

    await handler.connect(sessionId, firstTransport);
    const firstLease = fakeSession.getActiveConnection()?.lease;

    await handler.connect(sessionId, secondTransport);
    const secondLease = fakeSession.getActiveConnection()?.lease;

    expect(firstLease).toBeDefined();
    expect(secondLease).toBeDefined();
    expect(secondLease).not.toBe(firstLease);
    expect(firstTransport.isClosed()).toBe(true);
    expect(secondTransport.isClosed()).toBe(false);
    expect(fakeSession.getActiveConnection()?.lease).toBe(secondLease);

    secondTransport.emitMessage(JSON.stringify(createClickMessage()));

    await vi.waitFor(() => {
      expect(dispatchEvent).toHaveBeenCalledTimes(1);
    });

    expect(dispatchEvent).toHaveBeenCalledWith(fakeSession.session, createClickMessage(), secondLease);
  });

  it('encodes outgoing Session messages as protocol JSON', async () => {
    const fakeSession = createFakeSession();
    const transport = createTestTransport();

    const handler = createSessionConnectionHandler({
      getSession: async () => fakeSession.session,
      dispatchEvent: async () => undefined,
    });

    await handler.connect(sessionId, transport);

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
  });
});
