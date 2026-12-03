import { Cause, Effect, Queue, Stream } from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";
import { encodeClientWireJsonSync } from "./protocol";
import type { SseByteStream } from "./sse";
import { decodeSseMessages, toSseByteStream } from "./sse";
import type { ConnectionTransport } from "./transport";
import { TransportError } from "./transport";

export interface SseResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly body: SseByteStream | null;
}

export type SseFetch = (
  url: string,
  init: {
    readonly method?: "GET" | "POST";
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<SseResponse>;

export interface FetchSseTransportOptions {
  readonly url: string;
  readonly fetch?: SseFetch;
  readonly headers?: Readonly<Record<string, string>>;
  readonly incomingQueueCapacity?: number;
  readonly onError?: (error: TransportError) => void;
}

const defaultQueueCapacity = 64;

/**
 * Creates a browser/client SSE transport using fetch streaming for downstream
 * events and independent HTTP POST requests for upstream messages.
 */
export const makeFetchSseTransport = Effect.fnUntraced(function* (
  options: FetchSseTransportOptions,
) {
  const incoming = yield* Queue.bounded<ServerWireMessage, TransportError>(
    options.incomingQueueCapacity ?? defaultQueueCapacity,
  );
  const fetch: SseFetch =
    options.fetch ??
    (async (url, init) => {
      const response = await globalThis.fetch(url, init);
      return {
        ok: response.ok,
        status: response.status,
        body: response.body === null ? null : toSseByteStream(response.body),
      };
    });
  const controller = new AbortController();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      controller.abort();
      Queue.shutdownUnsafe(incoming);
    }),
  );

  const receive = Effect.tryPromise({
    try: () =>
      fetch(options.url, {
        headers: {
          Accept: "text/event-stream",
          ...options.headers,
        },
        signal: controller.signal,
      }),
    catch: (cause) => new TransportError({ operation: "sse-connect", cause }),
  }).pipe(
    Effect.flatMap((response) => {
      if (!response.ok) {
        return Effect.fail(
          new TransportError({
            operation: "sse-connect",
            cause: new Error(
              `SSE request failed with status ${response.status}`,
            ),
          }),
        );
      }

      if (response.body === null) {
        return Effect.fail(
          new TransportError({
            operation: "sse-connect",
            cause: new Error("SSE response has no body"),
          }),
        );
      }

      return Stream.fromAsyncIterable(
        decodeSseMessages(response.body),
        (cause) => new TransportError({ operation: "sse-read", cause }),
      ).pipe(
        Stream.runForEach((message) =>
          Queue.offer(incoming, message).pipe(
            Effect.flatMap((accepted) =>
              accepted
                ? Effect.void
                : Effect.fail(
                    new TransportError({
                      operation: "sse-receive",
                      cause: new Error("The incoming SSE queue is closed"),
                    }),
                  ),
            ),
          ),
        ),
      );
    }),
    Effect.catch((cause) =>
      Effect.sync(() => {
        Queue.failCauseUnsafe(incoming, Cause.fail(cause));
        options.onError?.(cause);
      }),
    ),
  );

  yield* receive.pipe(Effect.forkScoped({ startImmediately: true }));

  return {
    incoming: Stream.fromQueue(incoming),

    send: (message: ClientWireMessage) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(options.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...options.headers,
            },
            body: encodeClientWireJsonSync(message),
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new Error(`Event POST failed with status ${response.status}`);
          }
        },
        catch: (cause) => new TransportError({ operation: "sse-post", cause }),
      }),
  } satisfies ConnectionTransport<ServerWireMessage, ClientWireMessage>;
});
