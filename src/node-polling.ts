import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duration } from "effect";
import { Effect } from "effect";
import type { PollingServerTransport } from "./polling-transport";
import { encodeServerWireBatchJsonSync } from "./protocol";
import { TransportError } from "./transport";

export interface NodePollingOptions {
  readonly path?: string;
  readonly maxEventBodyBytes?: number;
  readonly pollTimeout?: Duration.Input;
}

interface ResolvedNodePollingOptions {
  readonly path: string;
  readonly maxBodyBytes: number;
  readonly pollTimeout: Duration.Input;
}

const defaultPath = "/live";
const defaultMaxEventBodyBytes = 64 * 1024;
const defaultPollTimeout = 25_000;

/** Creates a Node HTTP listener for one long-polling + POST logical connection. */
export function createNodePollingRequestListener(
  transport: PollingServerTransport,
  options: NodePollingOptions = {},
): (request: IncomingMessage, response: ServerResponse) => void {
  const resolved: ResolvedNodePollingOptions = {
    path: options.path ?? defaultPath,
    maxBodyBytes: options.maxEventBodyBytes ?? defaultMaxEventBodyBytes,
    pollTimeout: options.pollTimeout ?? defaultPollTimeout,
  };

  return (request, response) => {
    void Effect.runPromise(
      handleNodePollingRequest(transport, request, response, resolved),
    ).catch(() => {
      if (!response.headersSent) {
        response.writeHead(500, { "Content-Type": "text/plain" });
      }

      response.end();
    });
  };
}

function handleNodePollingRequest(
  transport: PollingServerTransport,
  request: IncomingMessage,
  response: ServerResponse,
  options: ResolvedNodePollingOptions,
): Effect.Effect<void, TransportError> {
  const path = request.url?.split("?", 1)[0];

  if (path !== options.path) {
    return Effect.sync(() => {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end();
    });
  }

  if (request.method === "GET") {
    return handlePollGet(transport, request, response, options.pollTimeout);
  }

  if (request.method === "POST") {
    return handlePollPost(transport, request, response, options.maxBodyBytes);
  }

  return Effect.sync(() => {
    response.writeHead(405, {
      Allow: "GET, POST",
      "Content-Type": "text/plain",
    });
    response.end();
  });
}

function handlePollGet(
  transport: PollingServerTransport,
  request: IncomingMessage,
  response: ServerResponse,
  timeout: Duration.Input,
): Effect.Effect<void, TransportError> {
  const requestClosed = Effect.callback<void>((resume) => {
    const onClose = () => resume(Effect.void);
    request.once("close", onClose);
    return Effect.sync(() => {
      request.removeListener("close", onClose);
    });
  });

  return Effect.raceFirst(transport.poll(timeout), requestClosed).pipe(
    Effect.flatMap((messages) => {
      if (messages === undefined) {
        return Effect.void;
      }

      return Effect.try({
        try: () => {
          response.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          response.end(encodeServerWireBatchJsonSync(messages));
        },
        catch: (cause) =>
          new TransportError({ operation: "poll-response", cause }),
      });
    }),
    Effect.catch((cause) =>
      Effect.sync(() => {
        response.writeHead(
          cause instanceof TransportError && cause.operation === "poll-conflict"
            ? 409
            : 500,
          { "Content-Type": "text/plain" },
        );
        response.end();
      }),
    ),
  );
}

function handlePollPost(
  transport: PollingServerTransport,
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
                cause.operation === "poll-decode"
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
