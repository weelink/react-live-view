import type { Duration } from "effect";
import { Effect, Exit, Option, Queue, Stream } from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";
import { decodeClientWireJsonSync } from "./protocol";
import type { ConnectionTransport } from "./transport";
import { TransportError } from "./transport";

export interface PollingServerTransport extends ConnectionTransport {
  /** Validates and queues one upstream JSON HTTP POST body. */
  readonly acceptEvent: (body: string) => Effect.Effect<void, TransportError>;
  /** Waits for messages and returns the next batch, or an empty batch on timeout. */
  readonly poll: (
    timeout: Duration.Input,
  ) => Effect.Effect<readonly ServerWireMessage[], TransportError>;
}

export interface PollingServerTransportOptions {
  readonly incomingQueueCapacity?: number;
  readonly outgoingQueueCapacity?: number;
}

const defaultCapacity = 64;

const drainAvailable = Effect.fnUntraced(function* <A, E>(
  queue: Queue.Dequeue<A, E>,
) {
  const messages: A[] = [];

  while (true) {
    const result = Queue.takeUnsafe(queue);

    if (result === undefined) {
      return messages;
    }

    if (Exit.isFailure(result)) {
      return yield* Effect.failCause(result.cause);
    }

    messages.push(result.value);
  }
});

/**
 * Creates the server side of a long-polling + POST logical connection.
 * Messages are retained between polls within a bounded queue. Only one poll may
 * wait at a time; overlapping requests fail with a poll-conflict error.
 */
export const makePollingServerTransport = Effect.fnUntraced(function* (
  options: PollingServerTransportOptions = {},
) {
  const incoming = yield* Queue.bounded<ClientWireMessage, TransportError>(
    options.incomingQueueCapacity ?? defaultCapacity,
  );
  const outgoing = yield* Queue.bounded<ServerWireMessage, TransportError>(
    options.outgoingQueueCapacity ?? defaultCapacity,
  );
  let pollActive = false;

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      Queue.shutdownUnsafe(incoming);
      Queue.shutdownUnsafe(outgoing);
    }),
  );

  const closedError = (operation: string): TransportError =>
    new TransportError({
      operation,
      cause: new Error("The polling transport is closed"),
    });

  return {
    incoming: Stream.fromQueue(incoming),

    send: (message) =>
      Queue.offer(outgoing, message).pipe(
        Effect.flatMap((accepted) =>
          accepted ? Effect.void : Effect.fail(closedError("poll-send")),
        ),
      ),

    acceptEvent: (body) =>
      Effect.try({
        try: () => decodeClientWireJsonSync(body),
        catch: (cause) =>
          new TransportError({ operation: "poll-decode", cause }),
      }).pipe(
        Effect.flatMap((message) => Queue.offer(incoming, message)),
        Effect.flatMap((accepted) =>
          accepted ? Effect.void : Effect.fail(closedError("poll-accept")),
        ),
      ),

    poll: (timeout) =>
      Effect.scoped(
        Effect.gen(function* () {
          if (pollActive) {
            return yield* new TransportError({
              operation: "poll-conflict",
              cause: new Error("Another long poll is already active"),
            });
          }

          pollActive = true;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              pollActive = false;
            }),
          );

          const first = yield* Queue.take(outgoing).pipe(
            Effect.timeoutOption(timeout),
          );

          if (Option.isNone(first)) {
            return [];
          }

          const remaining = yield* drainAvailable(outgoing);
          return [first.value, ...remaining];
        }),
      ),
  } satisfies PollingServerTransport;
});
