import { Cause, Effect, Queue, Stream } from "effect";
import {
  decodeClientWireJsonSync,
  decodeServerWireJsonSync,
  encodeClientWireJsonSync,
  encodeServerWireJsonSync,
} from "./protocol";
import type { ConnectionTransport } from "./transport";
import { TransportError } from "./transport";

export interface WebSocketMessageEvent {
  readonly data: unknown;
}

/** Browser-compatible socket surface shared by native WebSocket and Node ws. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: "message",
    listener: (event: WebSocketMessageEvent) => void,
  ): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  removeEventListener(
    type: "message",
    listener: (event: WebSocketMessageEvent) => void,
  ): void;
  removeEventListener(type: "close", listener: () => void): void;
  removeEventListener(type: "error", listener: (event: unknown) => void): void;
}

export interface WebSocketAdapterOptions {
  readonly incomingQueueCapacity?: number;
}

export interface WebSocketTransportOptions<Incoming, Outgoing>
  extends WebSocketAdapterOptions {
  readonly socket: WebSocketLike;
  readonly decode: (frame: string) => Incoming;
  readonly encode: (message: Outgoing) => string;
}

const openState = 1;
const closingState = 2;
const defaultQueueCapacity = 64;
const textDecoder = new TextDecoder();

/**
 * Bridges an open WebSocket to a scoped logical transport.
 * Incoming frames are decoded synchronously before entering a bounded Effect
 * queue. Outgoing messages are encoded and sent as JSON text frames.
 */
export const makeWebSocketTransport = Effect.fnUntraced(function* <
  Incoming,
  Outgoing,
>(options: WebSocketTransportOptions<Incoming, Outgoing>) {
  const socket = options.socket;

  if (socket.readyState !== openState) {
    return yield* new TransportError({
      operation: "open",
      cause: new Error("The WebSocket must already be open"),
    });
  }

  const incoming = yield* Queue.bounded<Incoming, TransportError | Cause.Done>(
    options.incomingQueueCapacity ?? defaultQueueCapacity,
  );

  const closeSocket = (code: number, reason: string): void => {
    if (socket.readyState === openState || socket.readyState === 0) {
      socket.close(code, reason);
    }
  };

  const fail = (operation: string, cause: unknown): void => {
    Queue.failCauseUnsafe(
      incoming,
      Cause.fail(new TransportError({ operation, cause })),
    );
  };

  const onMessage = (event: WebSocketMessageEvent): void => {
    try {
      const decoded = options.decode(decodeFrameText(event.data));

      if (
        !Queue.offerUnsafe(incoming, decoded) &&
        incoming.state._tag === "Open"
      ) {
        fail(
          "incoming-overflow",
          new Error("The incoming WebSocket queue is full"),
        );
        closeSocket(1008, "Incoming queue overflow");
      }
    } catch (cause) {
      fail("decode", cause);
      closeSocket(1002, "Invalid protocol message");
    }
  };

  const onClose = (): void => {
    Queue.endUnsafe(incoming);
  };

  const onError = (cause: unknown): void => {
    fail("socket", cause);
    if (socket.readyState < closingState) {
      closeSocket(1011, "WebSocket error");
    }
  };

  socket.addEventListener("message", onMessage);
  socket.addEventListener("close", onClose);
  socket.addEventListener("error", onError);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onClose);
      socket.removeEventListener("error", onError);
      Queue.endUnsafe(incoming);
      closeSocket(1000, "Transport scope closed");
    }),
  );

  const send = (message: Outgoing): Effect.Effect<void, TransportError> => {
    if (socket.readyState !== openState) {
      return Effect.fail(
        new TransportError({
          operation: "send",
          cause: new Error("The WebSocket is not open"),
        }),
      );
    }

    return Effect.try({
      try: () => socket.send(options.encode(message)),
      catch: (cause) => new TransportError({ operation: "send", cause }),
    });
  };

  return {
    incoming: Stream.fromQueue(incoming),
    send,
  } satisfies ConnectionTransport<Incoming, Outgoing>;
});

/** Creates the server side of a versioned WebSocket protocol connection. */
export function makeServerWebSocketTransport(
  socket: WebSocketLike,
  options: WebSocketAdapterOptions = {},
) {
  return makeWebSocketTransport({
    socket,
    ...options,
    decode: decodeClientWireJsonSync,
    encode: encodeServerWireJsonSync,
  });
}

/** Creates the browser/client side of a versioned WebSocket protocol connection. */
export function makeClientWebSocketTransport(
  socket: WebSocketLike,
  options: WebSocketAdapterOptions = {},
) {
  return makeWebSocketTransport({
    socket,
    ...options,
    decode: decodeServerWireJsonSync,
    encode: encodeClientWireJsonSync,
  });
}

function decodeFrameText(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }

  if (data instanceof ArrayBuffer) {
    return textDecoder.decode(data);
  }

  if (ArrayBuffer.isView(data)) {
    return textDecoder.decode(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    );
  }

  throw new TypeError("Only JSON text WebSocket frames are supported");
}
