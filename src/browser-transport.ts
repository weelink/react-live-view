import {
  Cause,
  Deferred,
  Effect,
  Queue,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";
import { protocolVersion } from "./protocol";
import type { ClientEvent, LiveConnection, ServerMessage } from "./session";
import type { ConnectionTransport } from "./transport";

export class BrowserTransportError extends Schema.TaggedError<BrowserTransportError>()(
  "BrowserTransportError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {}

export interface BrowserTransportConnection
  extends LiveConnection<BrowserTransportError, BrowserTransportError> {
  /** Session identity supplied by a routed server, when available. */
  readonly sessionId?: string;
  /** Secret resume credential supplied by a routed server, when available. */
  readonly resumeToken?: string;
  /** Sends a snapshot request to the server for revision recovery. */
  readonly requestSnapshot: Effect.Effect<void, BrowserTransportError>;
}

export type BrowserConnectionTransport = ConnectionTransport<
  ServerWireMessage,
  ClientWireMessage
>;

const uiQueueCapacity = 64;

/**
 * Presents a client network transport as the LiveConnection consumed by the
 * browser runtime. One continuous worker demultiplexes the incoming stream;
 * acknowledgements complete per-event Deferreds, while snapshots and mutations
 * enter a bounded UI queue. No short-lived streams are created per message.
 */
export const makeBrowserTransportConnection = Effect.fnUntraced(function* (
  transport: BrowserConnectionTransport,
) {
  const messages = yield* Queue.bounded<ServerMessage, BrowserTransportError>(
    uiQueueCapacity,
  );
  const pending = new Map<
    string,
    Deferred.Deferred<boolean, BrowserTransportError>
  >();
  const closed = yield* Deferred.make<BrowserTransportError>();
  const sendSemaphore = yield* Semaphore.make(1);
  let currentGeneration: number | undefined;
  let nextSequence = 0;

  const closedFailure = Deferred.await(closed).pipe(
    Effect.flatMap((error) => Effect.fail(error)),
  );

  const closeWith = Effect.fnUntraced(function* (error: BrowserTransportError) {
    Queue.failCauseUnsafe(messages, Cause.fail(error));

    for (const deferred of pending.values()) {
      yield* Deferred.fail(deferred, error);
    }
    pending.clear();
    yield* Deferred.succeed(closed, error).pipe(Effect.asVoid);
  });

  const close = closeWith(
    new BrowserTransportError({
      operation: "close",
      cause: new Error("The browser transport connection is closed"),
    }),
  );
  yield* Effect.addFinalizer(() => close);

  const transportError = (
    operation: string,
    cause: unknown,
  ): BrowserTransportError => new BrowserTransportError({ operation, cause });

  const failConnection = (
    error: BrowserTransportError,
  ): Effect.Effect<never, BrowserTransportError> =>
    closeWith(error).pipe(Effect.andThen(Effect.fail(error)));

  const handleMessage = Effect.fnUntraced(function* (wire: ServerWireMessage) {
    switch (wire.type) {
      case "event-ack": {
        const deferred = pending.get(wire.eventId);

        if (deferred !== undefined) {
          pending.delete(wire.eventId);
          yield* Deferred.succeed(deferred, wire.handled);
        }

        return;
      }

      case "error": {
        const error = transportError("server", {
          code: wire.code,
          message: wire.message,
          retryable: wire.retryable,
        });

        if (wire.eventId !== undefined) {
          const deferred = pending.get(wire.eventId);

          if (deferred !== undefined) {
            pending.delete(wire.eventId);
            yield* Deferred.fail(deferred, error);
            return;
          }

          return;
        }

        return yield* failConnection(error);
      }

      case "snapshot":
      case "mutations": {
        if (
          currentGeneration !== undefined &&
          wire.generation !== currentGeneration
        ) {
          return yield* failConnection(
            transportError(
              "generation",
              new Error(
                `Expected generation ${currentGeneration}, received ${wire.generation}`,
              ),
            ),
          );
        }

        currentGeneration = wire.generation;
        const accepted = yield* Queue.offer(messages, wire);

        if (!accepted) {
          return yield* failConnection(
            transportError(
              "ui-queue",
              new Error("The browser UI message queue is closed"),
            ),
          );
        }

        return;
      }
    }
  });

  yield* transport.incoming.pipe(
    Stream.runForEach(handleMessage),
    Effect.catch((cause) =>
      closeWith(transportError("receive", cause)).pipe(Effect.asVoid),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

  const first = yield* Queue.take(messages);

  if (first.type !== "snapshot") {
    return yield* transportError(
      "open",
      new Error("The first server message must be a snapshot"),
    );
  }

  const generation = first.generation;
  currentGeneration = generation;

  const requestSnapshot = sendSemaphore.withPermit(
    Effect.suspend(() => {
      if (Deferred.isDoneUnsafe(closed)) {
        return closedFailure;
      }

      return Effect.raceFirst(
        transport.send({
          type: "snapshot-request",
          protocolVersion,
          generation,
        }),
        closedFailure,
      ).pipe(
        Effect.mapError((cause) => transportError("snapshot-request", cause)),
      );
    }),
  );

  const dispatchEvent = (event: ClientEvent) =>
    sendSemaphore.withPermit(
      Effect.suspend(() => {
        if (Deferred.isDoneUnsafe(closed)) {
          return closedFailure;
        }

        const sequence = ++nextSequence;
        const eventId = `${generation}:${sequence}`;

        return Deferred.make<boolean, BrowserTransportError>().pipe(
          Effect.flatMap((deferred) => {
            pending.set(eventId, deferred);
            const send = transport
              .send({
                type: "event",
                protocolVersion,
                generation,
                eventId,
                sequence,
                nodeId: event.nodeId,
                event: event.event,
                ...(event.data === undefined ? {} : { data: event.data }),
              })
              .pipe(Effect.mapError((cause) => transportError("send", cause)));

            return Effect.raceFirst(send, closedFailure).pipe(
              Effect.andThen(
                Effect.raceFirst(Deferred.await(deferred), closedFailure),
              ),
              Effect.ensuring(Effect.sync(() => pending.delete(eventId))),
            );
          }),
        );
      }),
    );

  return {
    generation,
    snapshot: first.snapshot,
    ...(first.sessionId === undefined ? {} : { sessionId: first.sessionId }),
    ...(first.resumeToken === undefined
      ? {}
      : { resumeToken: first.resumeToken }),
    receive: Queue.take(messages),
    dispatchEvent,
    requestSnapshot,
    close,
  } satisfies BrowserTransportConnection;
});
