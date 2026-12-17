import { describe, expect, it, vi } from 'vitest';
import { WebSocket, type WebSocket as WebSocketClient, type WebSocketServer } from 'ws';
import { closeWebSocketServer } from '../src/WebSocketServerLifecycle.js';

interface FakeWebSocketServer {
  readonly clients: Set<WebSocketClient>;
  close(callback: (error?: Error) => void): void;
}

const createFakeServer = (gracefullyClose: boolean) => {
  const clients = new Set<WebSocketClient>();
  let closeCallback: ((error?: Error) => void) | undefined;
  let closeRequested = false;

  const completeClose = (): void => {
    if (closeRequested && clients.size === 0) {
      queueMicrotask(() => closeCallback?.());
    }
  };

  const client = {
    readyState: WebSocket.OPEN,
    close: vi.fn(() => {
      if (gracefullyClose) {
        clients.delete(client as unknown as WebSocketClient);
        completeClose();
      }
    }),
    terminate: vi.fn(() => {
      clients.delete(client as unknown as WebSocketClient);
      completeClose();
    }),
  };

  clients.add(client as unknown as WebSocketClient);

  const server: FakeWebSocketServer = {
    clients,
    close: vi.fn((callback: (error?: Error) => void) => {
      closeRequested = true;
      closeCallback = callback;
      completeClose();
    }),
  };

  return {
    server: server as unknown as WebSocketServer,
    client,
  };
};

describe('closeWebSocketServer', () => {
  it('waits for clients to complete a graceful close before resolving', async () => {
    const { server, client } = createFakeServer(true);

    await closeWebSocketServer(server, {
      gracefulTimeoutMs: 100,
      forcedTimeoutMs: 100,
    });

    expect(server.close).toHaveBeenCalledTimes(1);
    expect(client.close).toHaveBeenCalledWith(1001, 'Server shutting down.');
    expect(client.terminate).not.toHaveBeenCalled();
    expect(server.clients.size).toBe(0);
  });

  it('terminates clients that do not complete the close handshake in time', async () => {
    const { server, client } = createFakeServer(false);

    await closeWebSocketServer(server, {
      gracefulTimeoutMs: 5,
      forcedTimeoutMs: 100,
    });

    expect(client.close).toHaveBeenCalledTimes(1);
    expect(client.terminate).toHaveBeenCalledTimes(1);
    expect(server.clients.size).toBe(0);
  });

  it('reports when the server does not close even after remaining clients are terminated', async () => {
    const { server, client } = createFakeServer(false);
    client.terminate.mockImplementation(() => {});

    const onError = vi.fn();

    await closeWebSocketServer(server, {
      gracefulTimeoutMs: 5,
      forcedTimeoutMs: 5,
      onError,
    });

    expect(client.terminate).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('did not close within 5ms'),
    }));
  });

  it('validates shutdown timeouts', async () => {
    const { server } = createFakeServer(true);

    await expect(closeWebSocketServer(server, { gracefulTimeoutMs: -1 })).rejects.toThrow(
      'graceful WebSocket shutdown timeout'
    );
    expect(server.close).not.toHaveBeenCalled();
  });
});
