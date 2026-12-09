import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createWebSocketTransport } from '../src/WebSocketTransport.js';

class MockWebSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  readonly sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', 1000, Buffer.from(''));
  }

  receive(data: string, isBinary = false): void {
    this.emit('message', Buffer.from(data), isBinary);
  }
}

describe('createWebSocketTransport', () => {
  it('buffers messages until a message listener is registered', () => {
    const socket = new MockWebSocket();
    const transport = createWebSocketTransport(socket as unknown as WebSocket);

    socket.receive('first');
    socket.receive('second');

    const messages: string[] = [];

    transport.onMessage((message) => messages.push(message));

    expect(messages).toEqual(['first', 'second']);

    socket.receive('third');

    expect(messages).toEqual(['first', 'second', 'third']);
  });

  it('forwards outgoing messages to the WebSocket', () => {
    const socket = new MockWebSocket();
    const transport = createWebSocketTransport(socket as unknown as WebSocket);

    transport.send('hello');

    expect(socket.sent).toEqual(['hello']);
  });

  it('rejects outgoing messages when the WebSocket is not open', () => {
    const socket = new MockWebSocket();
    socket.readyState = WebSocket.CLOSED;

    const transport = createWebSocketTransport(socket as unknown as WebSocket);

    expect(() => transport.send('hello')).toThrow('not open');
  });

  it('notifies listeners when the WebSocket closes', () => {
    const socket = new MockWebSocket();
    const transport = createWebSocketTransport(socket as unknown as WebSocket);
    const onClose = vi.fn();

    transport.onClose(onClose);
    socket.close();

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('immediately notifies listeners registered after the WebSocket closed', () => {
    const socket = new MockWebSocket();
    const transport = createWebSocketTransport(socket as unknown as WebSocket);

    socket.close();

    const onClose = vi.fn();
    transport.onClose(onClose);

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('reports binary messages as transport errors', () => {
    const socket = new MockWebSocket();
    const transport = createWebSocketTransport(socket as unknown as WebSocket);
    const onError = vi.fn();

    transport.onError(onError);
    socket.receive('binary', true);

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0].message).toContain('binary');
  });
});
