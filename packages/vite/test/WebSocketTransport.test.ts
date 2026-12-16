import { EventEmitter, once } from 'node:events';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createWebSocketSocket } from '../src/WebSocketTransport.js';

type WebSocketEventHandler = (event: {
  readonly data?: unknown;
  readonly code?: number;
  readonly reason?: string;
  readonly error?: unknown;
}) => void;

class MockWebSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  binaryType = 'nodebuffer';
  readonly sent: string[] = [];
  private paused = false;
  private readonly pendingMessages: unknown[] = [];
  private readonly eventListeners = new Map<string, Map<WebSocketEventHandler, (...args: unknown[]) => void>>();

  addEventListener(type: string, listener: WebSocketEventHandler, options?: { readonly once?: boolean }): void {
    const wrapped = (event: unknown): void => listener(event as Parameters<WebSocketEventHandler>[0]);
    const listeners = this.eventListeners.get(type) ?? new Map();
    listeners.set(listener, wrapped);
    this.eventListeners.set(type, listeners);
    if (options?.once === true) {
      this.once(type, wrapped);
    } else {
      this.on(type, wrapped);
    }
  }

  removeEventListener(type: string, listener: WebSocketEventHandler): void {
    const listeners = this.eventListeners.get(type);
    const wrapped = listeners?.get(listener);
    if (wrapped !== undefined) {
      this.off(type, wrapped);
      listeners?.delete(listener);
    }
  }

  override emit(eventName: string | symbol, ...args: unknown[]): boolean {
    if (eventName === 'message' && this.paused) {
      this.pendingMessages.push(...args);
      return true;
    }
    return super.emit(eventName, ...args);
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    for (const message of this.pendingMessages.splice(0)) {
      this.emit('message', message);
    }
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', { code: 1000, reason: '' });
  }
}

describe('createWebSocketSocket', () => {
  it('creates an Effect Socket from an accepted WebSocket', () => {
    const webSocket = new MockWebSocket();
    const socket = createWebSocketSocket(webSocket as unknown as WebSocket);
    expect(socket).toBeDefined();
  });

  it('writes through the Effect Socket writer', async () => {
    const webSocket = new MockWebSocket();
    const socket = createWebSocketSocket(webSocket as unknown as WebSocket);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          // Acquiring the reader opens the accepted WebSocket in Effect Socket.
          yield* socket.reader;
          const writer = yield* socket.writer;
          yield* writer.write('hello');
        })
      )
    );

    expect(webSocket.sent).toEqual(['hello']);
  });

  it('receives messages buffered while the accepted WebSocket is paused', async () => {
    const webSocket = new MockWebSocket();
    webSocket.pause();
    const socket = createWebSocketSocket(webSocket as unknown as WebSocket);

    const received = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const reader = yield* socket.reader;
          webSocket.emit('message', { data: 'buffered-before-reader' });
          webSocket.resume();
          return yield* reader.pull;
        })
      )
    );

    expect(received).toEqual(['buffered-before-reader']);
  });

  it('receives messages from a real ws server after resuming a paused socket', async () => {
    const server = new WebSocketServer({ port: 0 });
    await once(server, 'listening');

    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Expected the WebSocket server to listen on a TCP port.');
    }

    const acceptedSocket = new Promise<WebSocket>((resolve) => {
      server.once('connection', (webSocket) => {
        webSocket.pause();
        resolve(webSocket);
      });
    });

    const client = new WebSocket(`ws://127.0.0.1:${address.port}`);

    try {
      await once(client, 'open');
      const webSocket = await acceptedSocket;
      const socket = createWebSocketSocket(webSocket);

      const received = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const reader = yield* socket.reader;
            webSocket.resume();
            client.send('real-ws-message');
            return yield* reader.pull;
          })
        )
      );

      expect(received).toEqual(['real-ws-message']);
    } finally {
      client.close();
      for (const webSocket of server.clients) {
        webSocket.terminate();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      });
    }
  });

  it('rejects a WebSocket that is already closed', () => {
    const webSocket = new MockWebSocket();
    webSocket.close();
    expect(() => createWebSocketSocket(webSocket as unknown as WebSocket)).toThrow('not open');
  });
});
