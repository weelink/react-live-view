import { Cause, Effect, Queue, Schema, Stream } from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";

/** Failure produced by a transport adapter rather than by application React code. */
export class TransportError extends Schema.TaggedError<TransportError>()(
  "TransportError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/**
 * Logical full-duplex connection used by session infrastructure.
 *
 * WebSocket implements this directly. SSE and long polling compose it from a
 * downstream stream and independent upstream HTTP requests. Acquisition is
 * scoped; closing that scope releases sockets, requests, and workers.
 */
export interface ConnectionTransport<
  Incoming = ClientWireMessage,
  Outgoing = ServerWireMessage,
> {
  readonly incoming: Stream.Stream<Incoming, TransportError>;
  readonly send: (message: Outgoing) => Effect.Effect<void, TransportError>;
}

export interface InMemoryTransportPair {
  readonly client: ConnectionTransport<ServerWireMessage, ClientWireMessage>;
  readonly server: ConnectionTransport<ClientWireMessage, ServerWireMessage>;
}

export interface InMemoryTransportOptions {
  readonly capacity?: number;
}

const defaultCapacity = 64;

/**
 * Creates two typed-message endpoints connected by bounded Effect queues.
 * It tests transport semantics without sockets, timers, or a browser.
 */
export const makeInMemoryTransportPair = Effect.fnUntraced(function* (
  options: InMemoryTransportOptions = {},
) {
  const capacity = options.capacity ?? defaultCapacity;
  const clientToServer = yield* Queue.bounded<
    ClientWireMessage,
    TransportError
  >(capacity);
  const serverToClient = yield* Queue.bounded<
    ServerWireMessage,
    TransportError
  >(capacity);

  const close = Effect.sync(() => {
    const error = new TransportError({
      operation: "close",
      cause: new Error("The in-memory transport scope is closed"),
    });
    Queue.failCauseUnsafe(clientToServer, Cause.fail(error));
    Queue.failCauseUnsafe(serverToClient, Cause.fail(error));
  });
  yield* Effect.addFinalizer(() => close);

  const send = <A, E>(
    queue: Queue.Queue<A, E>,
    message: A,
    error: E,
  ): Effect.Effect<void, E> =>
    Queue.offer(queue, message).pipe(
      Effect.flatMap((accepted) =>
        accepted ? Effect.void : Effect.fail(error),
      ),
    );

  const closedError = (operation: string): TransportError =>
    new TransportError({
      operation,
      cause: new Error("The in-memory transport is closed"),
    });

  return {
    client: {
      incoming: Stream.fromQueue(serverToClient),
      send: (message) =>
        send(clientToServer, message, closedError("client-send")),
    },
    server: {
      incoming: Stream.fromQueue(clientToServer),
      send: (message) =>
        send(serverToClient, message, closedError("server-send")),
    },
  } satisfies InMemoryTransportPair;
});
