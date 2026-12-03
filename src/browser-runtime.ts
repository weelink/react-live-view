import { Effect, Queue, Schema, Stream } from "effect";
import type { DomClientEvent } from "./dom-mutation-applier";
import { DomMutationApplier } from "./dom-mutation-applier";
import type { LiveConnection } from "./session";

/** Reports snapshot, mutation, receive, dispatch, or event-queue failures. */
export class BrowserRuntimeError extends Schema.TaggedError<BrowserRuntimeError>()(
  "BrowserRuntimeError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/** DOM root, in-memory connection, and error reporting for one browser runtime. */
export interface BrowserRuntimeOptions {
  readonly root: Element;
  readonly connection: LiveConnection<unknown, unknown>;
  readonly eventQueueCapacity?: number;
  readonly onError?: (error: BrowserRuntimeError) => void;
}

/** Read-only runtime state exposed to its scoped owner. */
export interface BrowserRuntime {
  readonly revision: () => number;
}

const defaultEventQueueCapacity = 64;

/**
 * Attaches a server connection to a DOM root without using React DOM.
 *
 * The returned resource installs the initial snapshot and starts two scoped
 * workers: one applies server mutations and one serializes native events. When
 * the surrounding Effect Scope closes, workers are interrupted, listeners are
 * removed, and server-owned DOM nodes are removed from the root.
 */
export const makeBrowserRuntime = Effect.fnUntraced(function* (
  options: BrowserRuntimeOptions,
) {
  const events = yield* Queue.bounded<DomClientEvent>(
    options.eventQueueCapacity ?? defaultEventQueueCapacity,
  );
  yield* Effect.addFinalizer(() => Queue.shutdown(events).pipe(Effect.asVoid));

  const report = (error: BrowserRuntimeError): void => {
    options.onError?.(error);
  };

  const applier = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new DomMutationApplier({
          root: options.root,
          onEvent: (event) => {
            const accepted = Queue.offerUnsafe(events, event);

            if (!accepted) {
              report(
                new BrowserRuntimeError({
                  operation: "event-queue",
                  cause: new Error("The browser event queue is full"),
                }),
              );
            }
          },
        }),
    ),
    (resource) => Effect.sync(() => resource.dispose()),
  );

  yield* Effect.try({
    try: () => applier.applySnapshot(options.connection.snapshot),
    catch: (cause) => new BrowserRuntimeError({ operation: "snapshot", cause }),
  });

  const eventWorker = Stream.fromQueue(events).pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        yield* options.connection
          .dispatchEvent(event)
          .pipe(
            Effect.mapError(
              (cause) =>
                new BrowserRuntimeError({ operation: "dispatch", cause }),
            ),
          );

        if (event.event === "input" || event.event === "change") {
          yield* Effect.try({
            try: () => applier.restoreControlledState(event.nodeId),
            catch: (cause) =>
              new BrowserRuntimeError({
                operation: "controlled-input",
                cause,
              }),
          });
        }
      }),
    ),
    Effect.catch((error) => Effect.sync(() => report(error))),
  );

  const receiveWorker = Stream.fromEffect(options.connection.receive).pipe(
    Stream.forever,
    Stream.runForEach((message) =>
      Effect.try({
        try: () => {
          if (message.type === "snapshot") {
            applier.applySnapshot(message.snapshot);
            return;
          }

          applier.applyCommit(message.commit);
        },
        catch: (cause) =>
          new BrowserRuntimeError({
            operation: message.type === "snapshot" ? "snapshot" : "mutation",
            cause,
          }),
      }),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        if (error instanceof BrowserRuntimeError) {
          report(error);
          return;
        }

        report(new BrowserRuntimeError({ operation: "receive", cause: error }));
      }),
    ),
  );

  yield* eventWorker.pipe(Effect.forkScoped({ startImmediately: true }));
  yield* receiveWorker.pipe(Effect.forkScoped({ startImmediately: true }));

  return {
    revision: () => applier.revision,
  } satisfies BrowserRuntime;
});
