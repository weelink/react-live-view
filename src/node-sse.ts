import type { IncomingMessage, ServerResponse } from "node:http";
import { Duration, Effect, Stream } from "effect";
import { encodeSseMessage } from "./sse";
import type { SseServerTransport } from "./sse-transport";
import { TransportError } from "./transport";

export interface NodeSseOptions {
  readonly path?: string;
  readonly maxEventBodyBytes?: number;
  readonly heartbeatInterval?: Duration.Duration;
}

const defaultPath = "/live";
const defaultMaxEventBodyBytes = 64 * 1024;

interface ResolvedNodeSseOptions {
  readonly path: string;
  readonly maxBodyBytes: number;
  readonly heartbeatInterval: Duration.Duration;
}

/**
 * Creates a Node HTTP listener for one SSE + POST logical connection.
 * Each request has an Effect-scoped lifetime; no independent worker is forked
 * per incoming event. GET streams SSE frames and POST queues upstream events.
 */
export function createNodeSseRequestListener(
  transport: SseServerTransport,
  options: NodeSseOptions = {},
): (request: IncomingMessage, response: ServerResponse) => void {
  const path = options.path ?? defaultPath;
  const maxBodyBytes = options.maxEventBodyBytes ?? defaultMaxEventBodyBytes;

  return (request, response) => {
    void Effect.runPromise(
      handleNodeSseRequest(transport, request, response, {
        path,
        maxBodyBytes,
        heartbeatInterval: options.heartbeatInterval ?? Duration.seconds(15),
      }),
    ).catch(() => {
      if (!response.headersSent) {
        response.writeHead(500, { "Content-Type": "text/plain" });
      }

      response.end();
    });
  };
}

function handleNodeSseRequest(
  transport: SseServerTransport,
  request: IncomingMessage,
  response: ServerResponse,
  options: ResolvedNodeSseOptions,
): Effect.Effect<void, TransportError> {
  const path = request.url?.split("?", 1)[0];

  if (path !== options.path) {
    return Effect.sync(() => {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end();
    });
  }

  if (request.method === "GET") {
    return handleSseGet(
      transport,
      request,
      response,
      options.heartbeatInterval,
    );
  }

  if (request.method === "POST") {
    return handleSsePost(transport, request, response, options.maxBodyBytes);
  }

  return Effect.sync(() => {
    response.writeHead(405, {
      Allow: "GET, POST",
      "Content-Type": "text/plain",
    });
    response.end();
  });
}

function handleSseGet(
  transport: SseServerTransport,
  request: IncomingMessage,
  response: ServerResponse,
  heartbeatInterval: Duration.Duration,
): Effect.Effect<void, TransportError> {
  return Effect.scoped(
    Effect.gen(function* () {
      const downstream = yield* transport.downstream.pipe(
        Effect.mapError((cause) => {
          response.writeHead(409, { "Content-Type": "text/plain" });
          response.end();
          return cause;
        }),
      );

      response.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      yield* writeResponse(response, ": connected\n\n");

      const requestClosed = Effect.callback<void>((resume) => {
        const onClose = () => resume(Effect.void);
        request.once("close", onClose);
        return Effect.sync(() => {
          request.removeListener("close", onClose);
        });
      });

      const messages = downstream.pipe(
        Stream.runForEach((message) =>
          writeResponse(response, encodeSseMessage(message)),
        ),
      );

      const heartbeat = Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep(heartbeatInterval);
          yield* writeResponse(response, ": heartbeat\n\n");
        }
      });
      yield* heartbeat.pipe(Effect.forkScoped);

      yield* Effect.raceFirst(messages, requestClosed).pipe(
        Effect.ensuring(Effect.sync(() => response.end())),
      );
    }),
  );
}

function handleSsePost(
  transport: SseServerTransport,
  request: IncomingMessage,
  response: ServerResponse,
  maxBodyBytes: number,
): Effect.Effect<void, TransportError> {
  return readRequestText(request, maxBodyBytes).pipe(
    Effect.flatMap(transport.acceptEvent),
    Effect.as(true),
    Effect.catch((cause) =>
      Effect.sync(() => {
        const status =
          cause instanceof HttpBodyError
            ? cause.statusCode
            : cause instanceof TransportError &&
                cause.operation === "sse-decode"
              ? 400
              : 500;
        response.writeHead(status, { "Content-Type": "text/plain" });
        response.end();
        return false;
      }),
    ),
    Effect.map((accepted) => {
      if (accepted) {
        response.writeHead(202, { "Content-Type": "application/json" });
        response.end();
      }

      return undefined;
    }),
  );
}

function writeResponse(
  response: ServerResponse,
  text: string,
): Effect.Effect<void, TransportError> {
  if (response.write(text)) {
    return Effect.void;
  }

  return Effect.callback<void, TransportError>((resume) => {
    const onDrain = () => resume(Effect.void);
    const onError = (cause: unknown) =>
      resume(
        Effect.fail(new TransportError({ operation: "http-write", cause })),
      );
    response.once("drain", onDrain);
    response.once("error", onError);

    return Effect.sync(() => {
      response.removeListener("drain", onDrain);
      response.removeListener("error", onError);
    });
  });
}

class HttpBodyError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function readRequestText(
  request: IncomingMessage,
  maxBodyBytes: number,
): Effect.Effect<string, HttpBodyError> {
  return Effect.tryPromise({
    try: async () => {
      const chunks: Buffer[] = [];
      let size = 0;

      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;

        if (size > maxBodyBytes) {
          throw new HttpBodyError(413, "Event request body is too large");
        }

        chunks.push(buffer);
      }

      return Buffer.concat(chunks).toString("utf8");
    },
    catch: (cause) =>
      cause instanceof HttpBodyError
        ? cause
        : new HttpBodyError(400, "Could not read the event request body"),
  });
}
