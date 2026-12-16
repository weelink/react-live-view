import { Effect } from 'effect';
import * as Socket from 'effect/socket/Socket';
import { WebSocket } from 'ws';

/**
 * Converts an accepted WebSocket into an Effect Socket.
 *
 * The WebSocket must be paused before this function is called so Effect can
 * attach its reader before any incoming frames are delivered. The resulting
 * Socket is consumed and scoped by the runtime Session connection.
 *
 * @param webSocket The accepted and paused WebSocket connection.
 * @returns An Effect Socket backed by the accepted WebSocket.
 */
export const createWebSocketSocket = (webSocket: WebSocket): Socket.Socket => {
  if (webSocket.readyState !== WebSocket.OPEN) {
    throw new Error('Cannot create a Socket for a WebSocket that is not open.');
  }

  return Effect.runSync(
    Socket.fromWebSocket(
      Effect.acquireRelease(Effect.succeed(webSocket), (acceptedSocket) => Effect.sync(() => acceptedSocket.close())),
      { disableReconnects: true }
    )
  );
};
