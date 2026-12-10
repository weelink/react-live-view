import type { DuplexTransport } from '@react-live-view/runtime';

/**
 * A pair of connected in-memory transports.
 */
export interface InMemoryTransportPair {
  /** The transport representing the client side. */
  readonly client: DuplexTransport;

  /** The transport representing the server side. */
  readonly server: DuplexTransport;
}

/**
 * Creates two connected in-memory transports.
 *
 * Messages sent through one transport are delivered to the message listeners
 * of the other transport. Messages are buffered until a listener is registered.
 * Closing either transport closes both ends and notifies their close listeners.
 *
 * @returns A connected client/server transport pair.
 */
export const createInMemoryTransportPair = (): InMemoryTransportPair => {
  interface Endpoint {
    closed: boolean;
    pendingMessages: string[];
    messageListeners: Set<(data: string) => void>;
    closeListeners: Set<() => void>;
    errorListeners: Set<(error: Error) => void>;
  }

  const createEndpoint = (): Endpoint => ({
    closed: false,
    pendingMessages: [],
    messageListeners: new Set(),
    closeListeners: new Set(),
    errorListeners: new Set(),
  });

  const client = createEndpoint();
  const server = createEndpoint();

  const closePair = (): void => {
    if (client.closed && server.closed) {
      return;
    }

    client.closed = true;
    server.closed = true;

    const clientListeners = [...client.closeListeners];
    const serverListeners = [...server.closeListeners];

    client.pendingMessages = [];
    server.pendingMessages = [];

    client.messageListeners.clear();
    server.messageListeners.clear();
    client.closeListeners.clear();
    server.closeListeners.clear();
    client.errorListeners.clear();
    server.errorListeners.clear();

    for (const listener of clientListeners) {
      listener();
    }

    for (const listener of serverListeners) {
      listener();
    }
  };

  const createTransport = (local: Endpoint, remote: Endpoint): DuplexTransport => ({
    send: (data) => {
      if (local.closed || remote.closed) {
        throw new Error('Cannot send through a closed transport.');
      }

      if (remote.messageListeners.size === 0) {
        remote.pendingMessages.push(data);
        return;
      }

      for (const listener of [...remote.messageListeners]) {
        listener(data);
      }
    },

    close: closePair,

    onMessage: (handler) => {
      if (local.closed) {
        return () => {};
      }

      local.messageListeners.add(handler);

      if (local.pendingMessages.length > 0) {
        for (const message of local.pendingMessages.splice(0)) {
          handler(message);
        }
      }

      return () => local.messageListeners.delete(handler);
    },

    onClose: (handler) => {
      if (local.closed) {
        handler();
        return () => {};
      }

      local.closeListeners.add(handler);
      return () => local.closeListeners.delete(handler);
    },

    onError: (handler) => {
      if (local.closed) {
        return () => {};
      }

      local.errorListeners.add(handler);
      return () => local.errorListeners.delete(handler);
    },
  });

  return {
    client: createTransport(client, server),
    server: createTransport(server, client),
  };
};
