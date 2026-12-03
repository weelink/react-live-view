import { randomBytes, randomUUID } from "node:crypto";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Ref,
  Schema,
  Scope,
  Semaphore,
} from "effect";
import type { ReactNode } from "react";
import type { LiveConnection, LiveSession } from "./session";
import { makeLiveSession, type SessionClosedError } from "./session";

export class SessionStoreClosedError extends Schema.TaggedError<SessionStoreClosedError>()(
  "SessionStoreClosedError",
  {},
) {}

export class SessionNotFoundError extends Schema.TaggedError<SessionNotFoundError>()(
  "SessionNotFoundError",
  {},
) {}

export class SessionExpiredError extends Schema.TaggedError<SessionExpiredError>()(
  "SessionExpiredError",
  { sessionId: Schema.String },
) {}

export class SessionLimitError extends Schema.TaggedError<SessionLimitError>()(
  "SessionLimitError",
  { limit: Schema.Number },
) {}

export interface ManagedLiveSession {
  readonly id: string;
  /** Secret credential used to resume a session. Treat it like a bearer token. */
  readonly resumeToken: string;
  /** A LiveSession whose connections update the store's connection state. */
  readonly session: LiveSession;
}

export interface LiveSessionStoreOptions {
  readonly disconnectedTtl?: Duration.Duration;
  readonly maxSessions?: number;
}

interface SessionRecord {
  readonly id: string;
  readonly resumeToken: string;
  readonly scope: Scope.Closeable;
  readonly renderer: LiveSession;
  session: LiveSession;
  connectionState: "connected" | "disconnected";
  activeGeneration: number | undefined;
  lastDisconnected: number;
}

const defaultDisconnectedTtl = Duration.minutes(5);
const defaultMaxSessions = 1000;

/** Effect service owning independent persistent LiveView sessions. */
export class LiveSessionStore extends Context.Service<
  LiveSessionStore,
  {
    create: (
      element: ReactNode,
    ) => Effect.Effect<
      ManagedLiveSession,
      SessionStoreClosedError | SessionLimitError
    >;
    resume: (
      resumeToken: string,
    ) => Effect.Effect<
      ManagedLiveSession,
      SessionStoreClosedError | SessionNotFoundError | SessionExpiredError
    >;
    destroy: (sessionId: string) => Effect.Effect<boolean>;
    expireDisconnected: () => Effect.Effect<number>;
    count: () => Effect.Effect<number>;
  }
>()("react-live-view/session-store/LiveSessionStore") {
  static readonly layer = LiveSessionStore.layerWith();

  static layerWith(
    options: LiveSessionStoreOptions = {},
  ): Layer.Layer<LiveSessionStore> {
    const ttl = options.disconnectedTtl ?? defaultDisconnectedTtl;
    const maxSessions = options.maxSessions ?? defaultMaxSessions;

    return Layer.effect(
      LiveSessionStore,
      Effect.gen(function* () {
        const storeScope = yield* Effect.scope;
        const records = yield* Ref.make(new Map<string, SessionRecord>());
        const idsByToken = yield* Ref.make(new Map<string, string>());
        const closed = yield* Ref.make(false);
        const mutation = yield* Semaphore.make(1);
        const ttlMillis = Duration.toMillis(ttl);
        const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

        const removeRecord = (record: SessionRecord) =>
          Effect.gen(function* () {
            yield* Ref.update(records, (current) => {
              const next = new Map(current);
              next.delete(record.id);
              return next;
            });
            yield* Ref.update(idsByToken, (current) => {
              const next = new Map(current);
              next.delete(record.resumeToken);
              return next;
            });
            yield* Scope.close(record.scope, Exit.void);
          });

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            yield* Ref.set(closed, true);
            const current = yield* Ref.get(records);
            yield* Ref.set(records, new Map());
            yield* Ref.set(idsByToken, new Map());

            for (const record of current.values()) {
              yield* Scope.close(record.scope, Exit.void);
            }
          }),
        );

        const managed = (record: SessionRecord): ManagedLiveSession => ({
          id: record.id,
          resumeToken: record.resumeToken,
          session: record.session,
        });

        const create = Effect.fnUntraced(function* (element: ReactNode) {
          return yield* mutation.withPermit(
            Effect.gen(function* () {
              if (yield* Ref.get(closed)) {
                return yield* new SessionStoreClosedError({});
              }

              const current = yield* Ref.get(records);

              if (current.size >= maxSessions) {
                return yield* new SessionLimitError({ limit: maxSessions });
              }

              const id = randomUUID();
              const resumeToken = randomBytes(32).toString("base64url");
              const sessionScope = yield* Scope.fork(storeScope);
              const renderer = yield* Scope.provide(sessionScope)(
                makeLiveSession(element),
              ).pipe(
                Effect.onError(() => Scope.close(sessionScope, Exit.void)),
              );
              const lastDisconnected = yield* now;
              const record: SessionRecord = {
                id,
                resumeToken,
                scope: sessionScope,
                renderer,
                session: renderer,
                connectionState: "disconnected",
                activeGeneration: undefined,
                lastDisconnected,
              };

              const connect = (): Effect.Effect<
                LiveConnection,
                SessionClosedError
              > =>
                renderer.connect().pipe(
                  Effect.map((connection) => {
                    record.connectionState = "connected";
                    record.activeGeneration = connection.generation;

                    return {
                      ...connection,
                      close: connection.close.pipe(
                        Effect.andThen(now),
                        Effect.tap((timestamp) =>
                          Effect.sync(() => {
                            if (
                              record.activeGeneration === connection.generation
                            ) {
                              record.connectionState = "disconnected";
                              record.activeGeneration = undefined;
                              record.lastDisconnected = timestamp;
                            }
                          }),
                        ),
                        Effect.asVoid,
                      ),
                    };
                  }),
                );

              record.session = {
                connect,
                snapshot: renderer.snapshot,
              };

              yield* Ref.update(records, (currentRecords) => {
                const next = new Map(currentRecords);
                next.set(id, record);
                return next;
              });
              yield* Ref.update(idsByToken, (currentTokens) => {
                const next = new Map(currentTokens);
                next.set(resumeToken, id);
                return next;
              });

              return managed(record);
            }),
          );
        });

        const resume = Effect.fnUntraced(function* (resumeToken: string) {
          return yield* mutation.withPermit(
            Effect.gen(function* () {
              if (yield* Ref.get(closed)) {
                return yield* new SessionStoreClosedError({});
              }

              const id = (yield* Ref.get(idsByToken)).get(resumeToken);

              if (id === undefined) {
                return yield* new SessionNotFoundError({});
              }

              const record = (yield* Ref.get(records)).get(id);

              if (record === undefined) {
                return yield* new SessionNotFoundError({});
              }

              if (record.connectionState === "disconnected") {
                const timestamp = yield* now;

                if (timestamp - record.lastDisconnected >= ttlMillis) {
                  yield* removeRecord(record);
                  return yield* new SessionExpiredError({ sessionId: id });
                }
              }

              return managed(record);
            }),
          );
        });

        const destroy = Effect.fnUntraced(function* (sessionId: string) {
          return yield* mutation.withPermit(
            Effect.gen(function* () {
              const record = (yield* Ref.get(records)).get(sessionId);

              if (record === undefined) {
                return false;
              }

              yield* removeRecord(record);
              return true;
            }),
          );
        });

        const expireDisconnected = Effect.fnUntraced(function* () {
          return yield* mutation.withPermit(
            Effect.gen(function* () {
              const timestamp = yield* now;
              const current = yield* Ref.get(records);
              let expired = 0;

              for (const record of current.values()) {
                if (
                  record.connectionState === "disconnected" &&
                  timestamp - record.lastDisconnected >= ttlMillis
                ) {
                  yield* removeRecord(record);
                  expired += 1;
                }
              }

              return expired;
            }),
          );
        });

        return LiveSessionStore.of({
          create,
          resume,
          destroy,
          expireDisconnected,
          count: () => Effect.map(Ref.get(records), (current) => current.size),
        });
      }),
    );
  }
}
