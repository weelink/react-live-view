import { Effect, Exit, Schema, Scope, Stream } from "effect";
import type { ClientWireMessage } from "./protocol";
import { protocolVersion } from "./protocol";
import type { LiveSession } from "./session";
import { RendererEventError, SessionClosedError } from "./session";
import type { ConnectionTransport } from "./transport";

export class SessionTransportError extends Schema.TaggedError<SessionTransportError>()(
  "SessionTransportError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {}

export interface SessionTransportOptions {
  readonly onError?: (error: SessionTransportError) => void;
}

export interface SessionTransportAttachment {
  readonly generation: number;
  readonly close: Effect.Effect<void>;
}

interface EventAcknowledgement {
  readonly sequence: number;
  readonly handled: boolean;
}

const acknowledgementHistoryLimit = 1024;

/**
 * Attaches a logical network transport to a live session.
 *
 * The attachment sends an initial snapshot, forwards commits, dispatches valid
 * client events, acknowledges them, and answers snapshot requests. Repeated
 * event IDs are acknowledged without executing application handlers again.
 *
 * Each attachment owns a child scope. Its external supervisor closes that scope
 * when either side ends, stopping workers before releasing the in-memory
 * connection and preventing teardown deadlocks.
 */
export const attachSessionTransport = Effect.fnUntraced(function* (
  session: LiveSession,
  transport: ConnectionTransport,
  options: SessionTransportOptions = {},
) {
  const attachmentScope = yield* Scope.fork(yield* Effect.scope);
  const connection = yield* Scope.provide(attachmentScope)(
    Effect.acquireRelease(session.connect(), (resource) => resource.close),
  );
  const generation = connection.generation;
  const acknowledgements = new Map<string, EventAcknowledgement>();
  let lastSequence = 0;

  const sendSnapshot = (snapshot: typeof connection.snapshot) =>
    transport.send({
      type: "snapshot",
      protocolVersion,
      generation,
      snapshot,
    });

  const sendError = (
    code: string,
    message: string,
    retryable: boolean,
    eventId?: string,
  ) =>
    transport.send({
      type: "error",
      protocolVersion,
      generation,
      code,
      message,
      retryable,
      ...(eventId === undefined ? {} : { eventId }),
    });

  const sendAcknowledgement = (eventId: string, handled: boolean) =>
    transport.send({
      type: "event-ack",
      protocolVersion,
      generation,
      eventId,
      handled,
    });

  const rememberAcknowledgement = (
    eventId: string,
    acknowledgement: EventAcknowledgement,
  ): void => {
    if (acknowledgements.size >= acknowledgementHistoryLimit) {
      const oldest = acknowledgements.keys().next().value;

      if (typeof oldest === "string") {
        acknowledgements.delete(oldest);
      }
    }

    acknowledgements.set(eventId, acknowledgement);
  };

  const handleEvent = Effect.fnUntraced(function* (
    message: Extract<ClientWireMessage, { readonly type: "event" }>,
  ) {
    if (message.generation !== generation) {
      yield* sendError(
        "stale-connection",
        "The event belongs to a different connection generation",
        true,
        message.eventId,
      );
      return;
    }

    const previous = acknowledgements.get(message.eventId);

    if (previous !== undefined) {
      if (previous.sequence !== message.sequence) {
        yield* sendError(
          "event-id-conflict",
          "The event ID was already used with a different sequence",
          false,
          message.eventId,
        );
        return;
      }

      yield* sendAcknowledgement(message.eventId, previous.handled);
      return;
    }

    if (message.sequence !== lastSequence + 1) {
      yield* sendError(
        "event-sequence",
        `Expected sequence ${lastSequence + 1}, received ${message.sequence}`,
        true,
        message.eventId,
      );
      return;
    }

    const outcome = yield* connection
      .dispatchEvent({
        nodeId: message.nodeId,
        event: message.event,
        ...(message.data === undefined ? {} : { data: message.data }),
      })
      .pipe(
        Effect.map((handled) => ({ type: "handled", handled }) as const),
        Effect.catch((cause) =>
          sendError(
            cause instanceof RendererEventError
              ? "event-handler"
              : "session-closed",
            cause instanceof RendererEventError
              ? "The React event handler failed"
              : "The live session is closed",
            false,
            message.eventId,
          ).pipe(Effect.as({ type: "error" } as const)),
        ),
      );

    lastSequence = message.sequence;

    if (outcome.type === "error") {
      return;
    }

    rememberAcknowledgement(message.eventId, {
      sequence: message.sequence,
      handled: outcome.handled,
    });
    yield* sendAcknowledgement(message.eventId, outcome.handled);
  });

  const incoming = transport.incoming.pipe(
    Stream.runForEach((message) => {
      switch (message.type) {
        case "event":
          return handleEvent(message);
        case "snapshot-request": {
          if (message.generation !== generation) {
            return sendError(
              "stale-connection",
              "The snapshot request belongs to a different connection generation",
              true,
            );
          }

          return session.snapshot().pipe(Effect.flatMap(sendSnapshot));
        }
      }
    }),
  );

  const outgoing = Stream.fromEffect(connection.receive).pipe(
    Stream.forever,
    Stream.runForEach((message) => {
      if (message.type !== "mutations") {
        return Effect.void;
      }

      return transport.send({
        type: "mutations",
        protocolVersion,
        generation,
        commit: message.commit,
      });
    }),
  );

  yield* sendSnapshot(connection.snapshot);

  yield* Scope.provide(attachmentScope)(
    Effect.raceFirst(incoming, outgoing),
  ).pipe(
    Effect.onError((cause) =>
      Effect.sync(() => {
        if (!(cause instanceof SessionClosedError)) {
          options.onError?.(
            new SessionTransportError({ operation: "worker", cause }),
          );
        }
      }),
    ),
    Effect.ensuring(Scope.close(attachmentScope, Exit.void)),
    Effect.forkScoped({ startImmediately: true }),
  );

  return {
    generation,
    close: Scope.close(attachmentScope, Exit.void),
  } satisfies SessionTransportAttachment;
});
