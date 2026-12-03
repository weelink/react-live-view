import { Effect, Queue, type Scope, Stream } from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";
import { decodeClientWireJsonSync } from "./protocol";
import type { ConnectionTransport } from "./transport";
import { TransportError } from "./transport";

export interface SseServerTransport extends ConnectionTransport {
  /** Validates and queues one upstream JSON HTTP POST body. */
  readonly acceptEvent: (body: string) => Effect.Effect<void, TransportError>;
  /** Acquires the single active downstream for this logical connection. */
  readonly downstream: Effect.Effect<
    Stream.Stream<ServerWireMessage, TransportError>,
    TransportError,
    Scope.Scope
  >;
}

export interface SseServerTransportOptions {
  readonly incomingQueueCapacity?: number;
  readonly outgoingQueueCapacity?: number;
}

const defaultCapacity = 64;

/**
 * Creates the server side of an SSE + POST logical connection.
 * Mutations are dropped while no downstream is attached; snapshots are retained
 * so a reconnect can recover current state. One downstream is allowed at a time.
 */
export const makeSseServerTransport = Effect.fnUntraced(function* (
  options: SseServerTransportOptions = {},
) {
  const incoming = yield* Queue.bounded<ClientWireMessage, TransportError>(
    options.incomingQueueCapacity ?? defaultCapacity,
  );
  const outgoing = yield* Queue.bounded<ServerWireMessage, TransportError>(
    options.outgoingQueueCapacity ?? defaultCapacity,
  );
  let downstreamAttached = false;

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      Queue.shutdownUnsafe(incoming);
      Queue.shutdownUnsafe(outgoing);
    }),
  );

  const closedError = (operation: string): TransportError =>
    new TransportError({
      operation,
      cause: new Error("The SSE transport is closed"),
    });

  return {
    incoming: Stream.fromQueue(incoming),

    send: (message) => {
      if (!downstreamAttached && message.type === "mutations") {
        return Effect.void;
      }

      return Queue.offer(outgoing, message).pipe(
        Effect.flatMap((accepted) =>
          accepted ? Effect.void : Effect.fail(closedError("sse-send")),
        ),
      );
    },

    acceptEvent: (body) =>
      Effect.try({
        try: () => decodeClientWireJsonSync(body),
        catch: (cause) =>
          new TransportError({ operation: "sse-decode", cause }),
      }).pipe(
        Effect.flatMap((message) => Queue.offer(incoming, message)),
        Effect.flatMap((accepted) =>
          accepted ? Effect.void : Effect.fail(closedError("sse-accept")),
        ),
      ),

    downstream: Effect.gen(function* () {
      if (downstreamAttached) {
        return yield* new TransportError({
          operation: "sse-downstream-conflict",
          cause: new Error("This SSE connection already has a downstream"),
        });
      }

      downstreamAttached = true;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          downstreamAttached = false;
        }),
      );

      return Stream.fromQueue(outgoing);
    }),
  } satisfies SseServerTransport;
});
