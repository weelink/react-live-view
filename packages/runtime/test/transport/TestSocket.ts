import { EventEmitter } from 'node:events';
import { Effect } from 'effect';
import * as Socket from 'effect/socket/Socket';

export interface TestTransport {
  readonly socket: Socket.Socket;
  readonly sent: string[];
  send(data: string): void;
  close(): void;
  readonly isClosed: () => boolean;
  readonly emitMessage: (data: string) => void;
  readonly emitError: (error: Error) => void;
  readonly listenerCount: () => {
    readonly message: number;
    readonly close: number;
    readonly error: number;
  };
}

type WebSocketEventHandler = (event: {
  readonly data?: unknown;
  readonly code?: number;
  readonly reason?: string;
  readonly error?: unknown;
}) => void;

class MockWebSocket extends EventEmitter {
  readyState = 1;
  binaryType = 'nodebuffer';
  readonly sent: string[] = [];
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

  send(data: string): void {
    if (this.readyState !== 1) {
      throw new Error('Cannot send through a closed test transport.');
    }
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.emit('close', { code: 1000, reason: '' });
  }

  pause(): void {}
  resume(): void {}

  dispatchMessage(data: string): void {
    if (this.readyState === 1) {
      this.emit('message', { data });
    }
  }

  dispatchError(error: Error): void {
    // Effect Socket deliberately keeps a no-op error listener after cleanup
    // to absorb late errors from an aborted WebSocket handshake.
    this.emit('error', { error });
  }

  listenerCountByType(): { readonly message: number; readonly close: number; readonly error: number } {
    return {
      message: this.eventListeners.get('message')?.size ?? 0,
      close: this.eventListeners.get('close')?.size ?? 0,
      error: this.eventListeners.get('error')?.size ?? 0,
    };
  }
}

/** Creates an Effect Socket backed by an in-memory WebSocket test double. */
export const createTestTransport = (): TestTransport => {
  const webSocket = new MockWebSocket();
  const socket = Effect.runSync(
    Socket.fromWebSocket(
      Effect.acquireRelease(Effect.succeed(webSocket as never), (accepted) => Effect.sync(() => accepted.close())),
      { disableReconnects: true }
    )
  );
  return Object.assign(webSocket, {
    socket,
    isClosed: () => webSocket.readyState === 3,
    emitMessage: (data: string) => webSocket.dispatchMessage(data),
    emitError: (error: Error) => webSocket.dispatchError(error),
    listenerCount: () => webSocket.listenerCountByType(),
  });
};
