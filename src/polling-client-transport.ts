import { Cause, Effect, Queue, Stream } from "effect";
import type { ClientWireMessage, ServerWireMessage } from "./protocol";
import {
  decodeServerWireBatchJsonSync,
  encodeClientWireJsonSync,
} from "./protocol";
import type { ConnectionTransport } from "./transport";
import { TransportError } from "./transport";

export interface PollingResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type PollingFetch = (
  url: string,
  init: {
    readonly method?: "GET" | "POST";
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<PollingResponse>;

export interface FetchPollingTransportOptions {
  readonly url: string;
  readonly fetch?: PollingFetch;
  readonly headers?: Readonly<Record<string, string>>;
  readonly incomingQueueCapacity?: number;
  readonly onError?: (error: TransportError) => void;
}

const defaultCapacity = 64;

/**
 * Creates a client long-polling transport. One sequential worker owns GET polls
 * and places each validated batch into a bounded queue; upstream events use POST.
 */
export const makeFetchPollingTransport = Effect.fnUntraced(function* (
  options: FetchPollingTransportOptions,
) {
  const incoming = yield* Queue.bounded<ServerWireMessage, TransportError>(
    options.incomingQueueCapacity ?? defaultCapacity,
  );
  const fetch: PollingFetch = options.fetch ?? globalThis.fetch;
  const controller = new AbortController();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      controller.abort();
      Queue.shutdownUnsafe(incoming);
    }),
  );

  const poll = Effect.gen(function* () {
    while (true) {
      const messages = yield* Effect.tryPromise({
        try: async () => {
          const response = await fetch(options.url, {
            headers: {
              Accept: "application/json",
              "Cache-Control": "no-store",
              ...options.headers,
            },
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new Error(`Poll failed with status ${response.status}`);
          }

          return decodeServerWireBatchJsonSync(await response.text());
        },
        catch: (cause) => new TransportError({ operation: "poll-read", cause }),
      });

      for (const message of messages) {
        const accepted = yield* Queue.offer(incoming, message);

        if (!accepted) {
          return yield* new TransportError({
            operation: "poll-receive",
            cause: new Error("The incoming polling queue is closed"),
          });
        }
      }
    }
  }).pipe(
    Effect.catch((cause) =>
      Effect.sync(() => {
        if (!controller.signal.aborted) {
          Queue.failCauseUnsafe(incoming, Cause.fail(cause));
          options.onError?.(cause);
        }
      }),
    ),
  );

  yield* poll.pipe(Effect.forkScoped({ startImmediately: true }));

  return {
    incoming: Stream.fromQueue(incoming),

    send: (message) =>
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
        catch: (cause) => new TransportError({ operation: "poll-post", cause }),
      }),
  } satisfies ConnectionTransport<ServerWireMessage, ClientWireMessage>;
});
