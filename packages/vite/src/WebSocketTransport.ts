import type { DuplexTransport } from '@react-live-view/runtime';
import { WebSocket } from 'ws';
import { serverError, serverInfo, serverWarn } from './ServerLogger.js';

/**
 * Adapts a `ws` WebSocket connection to the runtime's transport interface.
 *
 * Incoming messages are buffered until the runtime registers its message
 * listener. This prevents messages from being lost while a Session is
 * being looked up and attached.
 *
 * @param socket The accepted WebSocket connection.
 * @returns A transport independent of the WebSocket implementation.
 */
export const createWebSocketTransport = (socket: WebSocket): DuplexTransport => {
  const messageHandlers = new Set<(data: string) => void>();
  const closeHandlers = new Set<() => void>();
  const errorHandlers = new Set<(error: Error) => void>();
  const pendingMessages: string[] = [];

  let closed = socket.readyState === WebSocket.CLOSED;

  const notifyError = (error: Error): void => {
    for (const handler of errorHandlers) {
      handler(error);
    }
  };

  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      notifyError(new Error('The Live View WebSocket received a binary message.'));
      return;
    }

    const message = data.toString();

    if (messageHandlers.size === 0) {
      pendingMessages.push(message);
      return;
    }

    for (const handler of messageHandlers) {
      handler(message);
    }
  });

  socket.on('close', (code, reason) => {
    closed = true;

    const details = {
      code,
      reason: reason?.toString() ?? '',
    };

    if (code === 1000 || code === 1001) {
      serverInfo('WebSocket connection closed normally.', details);
    } else {
      serverWarn('WebSocket connection closed.', details);
    }

    for (const handler of closeHandlers) {
      handler();
    }

    closeHandlers.clear();
    messageHandlers.clear();
    errorHandlers.clear();
  });

  socket.on('error', (error) => {
    serverError('WebSocket transport error.', error);
    notifyError(error);
  });

  return {
    send: (data) => {
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error('Cannot send on a WebSocket that is not open.');
      }

      socket.send(data);
    },

    close: () => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },

    onMessage: (handler) => {
      if (closed) {
        return () => undefined;
      }

      messageHandlers.add(handler);

      if (pendingMessages.length > 0) {
        for (const message of pendingMessages.splice(0)) {
          handler(message);
        }
      }

      return () => {
        messageHandlers.delete(handler);
      };
    },

    onClose: (handler) => {
      if (closed) {
        handler();
        return () => undefined;
      }

      closeHandlers.add(handler);

      return () => {
        closeHandlers.delete(handler);
      };
    },

    onError: (handler) => {
      if (closed) {
        return () => undefined;
      }

      errorHandlers.add(handler);

      return () => {
        errorHandlers.delete(handler);
      };
    },
  };
};
