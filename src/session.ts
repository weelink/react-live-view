import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Queue,
  Schema,
  Scope,
  Stream,
} from "effect";
import type { ReactNode } from "react";
import type { HostCommit, HostNodeId, HostSnapshot } from "./host-tree";
import type { JsonValue } from "./json";
import type { LiveRenderer } from "./renderer";
import { createLiveRenderer } from "./renderer";
import { createServerEvent } from "./server-events";

/** Raised when an operation requires a session whose scope has already closed. */
export class SessionClosedError extends Schema.TaggedError<SessionClosedError>()(
  "SessionClosedError",
  {},
) {}

/** Indicates that the caller explicitly closed this connection generation. */
export class ConnectionClosedError extends Schema.TaggedError<ConnectionClosedError>()(
  "ConnectionClosedError",
  { generation: Schema.Number },
) {}

/** Indicates that a newer connection became active for the same session. */
export class ConnectionReplacedError extends Schema.TaggedError<ConnectionReplacedError>()(
  "ConnectionReplacedError",
  { generation: Schema.Number },
) {}

/** Indicates that a slow consumer exceeded its bounded outbound queue. */
export class ConnectionOverflowError extends Schema.TaggedError<ConnectionOverflowError>()(
  "ConnectionOverflowError",
  { generation: Schema.Number },
) {}

/** Wraps an exception thrown by application code in a React event handler. */
export class RendererEventError extends Schema.TaggedError<RendererEventError>()(
  "RendererEventError",
  { cause: Schema.Defect() },
) {}

/** A normalized user interaction addressed to a host node in the session. */
export interface ClientEvent {
  readonly nodeId: HostNodeId;
  readonly event: string;
  readonly data?: JsonValue;
}

/** One atomic React commit delivered to a specific connection generation. */
export interface ServerMutations {
  readonly type: "mutations";
  readonly generation: number;
  readonly commit: HostCommit;
}

/** A complete recovery snapshot delivered to a specific connection generation. */
export interface ServerSnapshot {
  readonly type: "snapshot";
  readonly generation: number;
  readonly sessionId?: string;
  readonly resumeToken?: string;
  readonly snapshot: HostSnapshot;
}

export type ServerMessage = ServerMutations | ServerSnapshot;
export type ConnectionReceiveError =
  | SessionClosedError
  | ConnectionClosedError
  | ConnectionReplacedError
  | ConnectionOverflowError;
export type DispatchEventError = SessionClosedError | RendererEventError;

/** A temporary attachment to a persistent session and its React tree. */
export interface LiveConnection<
  ReceiveError = ConnectionReceiveError,
  DispatchError = DispatchEventError,
> {
  /** Monotonically increasing identity used to reject stale connections. */
  readonly generation: number;
  /** The complete tree captured atomically when this connection attached. */
  readonly snapshot: HostSnapshot;
  /** Takes the next server message, or fails when the connection ends. */
  readonly receive: Effect.Effect<ServerMessage, ReceiveError>;
  /** Queues an event; false means this connection is no longer active. */
  readonly dispatchEvent: (
    event: ClientEvent,
  ) => Effect.Effect<boolean, DispatchError>;
  /** Closes this child scope without unmounting the session's React tree. */
  readonly close: Effect.Effect<void>;
}

/** A scoped owner of one persistent React renderer. */
export interface LiveSession {
  readonly connect: () => Effect.Effect<LiveConnection, SessionClosedError>;
  readonly snapshot: () => Effect.Effect<HostSnapshot, SessionClosedError>;
}

/** Backpressure limits for session commands and each connection's outbound queue. */
export interface LiveSessionOptions {
  readonly commandQueueCapacity?: number;
  readonly outboundQueueCapacity?: number;
}

interface ActiveConnection {
  readonly generation: number;
  readonly scope: Scope.Closeable;
  readonly outbound: Queue.Queue<ServerMessage, ConnectionReceiveError>;
}

interface ConnectionStart {
  readonly connection: ActiveConnection;
  readonly snapshot: HostSnapshot;
}

type SessionCommand =
  | {
      readonly type: "connect";
      readonly scope: Scope.Closeable;
      readonly outbound: Queue.Queue<ServerMessage, ConnectionReceiveError>;
      readonly reply: Deferred.Deferred<ConnectionStart>;
    }
  | {
      readonly type: "disconnect";
      readonly connection: ActiveConnection;
      readonly reply: Deferred.Deferred<void>;
    }
  | {
      readonly type: "dispatch";
      readonly connection: ActiveConnection;
      readonly event: ClientEvent;
      readonly reply: Deferred.Deferred<boolean, RendererEventError>;
    }
  | {
      readonly type: "snapshot";
      readonly reply: Deferred.Deferred<HostSnapshot>;
    };

const defaultCommandQueueCapacity = 64;
const defaultOutboundQueueCapacity = 64;

/**
 * Mounts a React root as an Effect-scoped session.
 *
 * Connect, disconnect, snapshot, and event commands share one ordered worker.
 * Connecting replaces the previous connection and returns a fresh snapshot;
 * closing a connection preserves component state. Closing the surrounding
 * Effect Scope interrupts workers, closes child connections, and unmounts React.
 */
export const makeLiveSession = Effect.fnUntraced(function* (
  element: ReactNode,
  options: LiveSessionOptions = {},
) {
  const sessionScope = yield* Effect.scope;
  const commands = yield* Queue.bounded<SessionCommand>(
    options.commandQueueCapacity ?? defaultCommandQueueCapacity,
  );
  const sessionStopped = yield* Deferred.make<void>();
  yield* Effect.addFinalizer(() =>
    Queue.shutdown(commands).pipe(Effect.asVoid),
  );

  let activeConnection: ActiveConnection | null = null;
  let nextGeneration = 1;
  let renderer: LiveRenderer | undefined;

  /**
   * Bridges a synchronous React commit to the active Effect queue.
   * offerUnsafe is required here because React cannot wait for a suspended
   * queue offer; a full queue becomes a typed connection-overflow failure.
   */
  const onCommit = (commit: HostCommit): void => {
    const connection = activeConnection;

    if (connection === null) {
      renderer?.drainCommits();
      return;
    }

    const accepted = Queue.offerUnsafe(connection.outbound, {
      type: "mutations",
      generation: connection.generation,
      commit,
    });

    if (!accepted) {
      activeConnection = null;
      Queue.failCauseUnsafe(
        connection.outbound,
        Cause.fail(
          new ConnectionOverflowError({
            generation: connection.generation,
          }),
        ),
      );
    }

    renderer?.drainCommits();
  };

  renderer = yield* Effect.acquireRelease(
    Effect.sync(() => createLiveRenderer({ onCommit })),
    (resource) =>
      Effect.gen(function* () {
        const connection = activeConnection;
        activeConnection = null;

        if (connection !== null) {
          Queue.failCauseUnsafe(
            connection.outbound,
            Cause.fail(new SessionClosedError({})),
          );
        }

        yield* Deferred.succeed(sessionStopped, undefined).pipe(Effect.asVoid);
        resource.unmount();
      }),
  );

  yield* Effect.sync(() => {
    renderer.mount(element);
    renderer.drainCommits();
  });

  const closeConnection = Effect.fnUntraced(function* (
    connection: ActiveConnection,
  ) {
    if (Deferred.isDoneUnsafe(sessionStopped)) {
      yield* Scope.close(connection.scope, Exit.void);
      return;
    }

    const reply = yield* Deferred.make<void>();
    const accepted = yield* Queue.offer(commands, {
      type: "disconnect",
      connection,
      reply,
    });

    if (!accepted) {
      yield* Scope.close(connection.scope, Exit.void);
      return;
    }

    yield* Effect.raceFirst(
      Deferred.await(reply),
      Deferred.await(sessionStopped).pipe(
        Effect.andThen(Scope.close(connection.scope, Exit.void)),
      ),
    );
  });

  const dispatchEvent = Effect.fnUntraced(function* (
    connection: ActiveConnection,
    event: ClientEvent,
  ) {
    const reply = yield* Deferred.make<boolean, RendererEventError>();
    const accepted = yield* Queue.offer(commands, {
      type: "dispatch",
      connection,
      event,
      reply,
    });

    if (!accepted) {
      return yield* new SessionClosedError({});
    }

    return yield* Deferred.await(reply);
  });

  const connect = Effect.fnUntraced(function* () {
    const connectionScope = yield* Scope.fork(sessionScope);
    const outbound = yield* Queue.bounded<
      ServerMessage,
      ConnectionReceiveError
    >(options.outboundQueueCapacity ?? defaultOutboundQueueCapacity);
    yield* Scope.addFinalizer(
      connectionScope,
      Effect.sync(() => Queue.shutdownUnsafe(outbound)),
    );

    const reply = yield* Deferred.make<ConnectionStart>();
    const accepted = yield* Queue.offer(commands, {
      type: "connect",
      scope: connectionScope,
      outbound,
      reply,
    });

    if (!accepted) {
      yield* Scope.close(
        connectionScope,
        Exit.fail(new SessionClosedError({})),
      );
      return yield* new SessionClosedError({});
    }

    const start = yield* Deferred.await(reply);
    const connection = start.connection;

    return {
      generation: connection.generation,
      snapshot: start.snapshot,
      receive: Queue.take(outbound),
      dispatchEvent: (event: ClientEvent) => dispatchEvent(connection, event),
      close: closeConnection(connection),
    } satisfies LiveConnection;
  });

  const snapshot = Effect.fnUntraced(function* () {
    const reply = yield* Deferred.make<HostSnapshot>();
    const accepted = yield* Queue.offer(commands, {
      type: "snapshot",
      reply,
    });

    if (!accepted) {
      return yield* new SessionClosedError({});
    }

    return yield* Deferred.await(reply);
  });

  const handleCommand = Effect.fnUntraced(function* (command: SessionCommand) {
    switch (command.type) {
      case "connect": {
        const previous = activeConnection;

        if (previous !== null) {
          activeConnection = null;
          Queue.failCauseUnsafe(
            previous.outbound,
            Cause.fail(
              new ConnectionReplacedError({
                generation: previous.generation,
              }),
            ),
          );
          yield* Scope.close(previous.scope, Exit.void);
        }

        const connection: ActiveConnection = {
          generation: nextGeneration++,
          scope: command.scope,
          outbound: command.outbound,
        };
        activeConnection = connection;
        const currentSnapshot = renderer.snapshot();
        renderer.drainCommits();
        yield* Deferred.succeed(command.reply, {
          connection,
          snapshot: currentSnapshot,
        });
        return;
      }

      case "disconnect": {
        if (activeConnection === command.connection) {
          activeConnection = null;
          Queue.failCauseUnsafe(
            command.connection.outbound,
            Cause.fail(
              new ConnectionClosedError({
                generation: command.connection.generation,
              }),
            ),
          );
        }

        yield* Scope.close(command.connection.scope, Exit.void);
        yield* Deferred.succeed(command.reply, undefined);
        return;
      }

      case "dispatch": {
        if (activeConnection !== command.connection) {
          yield* Deferred.succeed(command.reply, false);
          return;
        }

        yield* Deferred.complete(
          command.reply,
          Effect.try({
            try: () =>
              renderer.dispatchEvent(
                command.event.nodeId,
                command.event.event,
                createServerEvent(command.event.data),
              ),
            catch: (cause) => new RendererEventError({ cause }),
          }),
        );
        return;
      }

      case "snapshot": {
        yield* Deferred.succeed(command.reply, renderer.snapshot());
        return;
      }
    }
  });

  yield* Stream.fromQueue(commands).pipe(
    Stream.runForEach(handleCommand),
    Effect.forkScoped({ startImmediately: true }),
  );

  return {
    connect,
    snapshot,
  } satisfies LiveSession;
});
