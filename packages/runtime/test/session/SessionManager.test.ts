import { Deferred, Effect, Exit, Fiber, Layer, Option, Scope } from 'effect';
import { act, createElement, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { Session } from '../../src/session/Session.js';
import { SessionFactory } from '../../src/session/SessionFactory.js';
import type { SessionId } from '../../src/session/SessionId.js';
import { SessionManager } from '../../src/session/SessionManager.js';
import { useSyncReducer } from '../../src/sync-reducer/useSyncReducer.js';

const makeTestSession = (id: SessionId): Session => ({ id }) as Session;

interface DuplicateSessionProbe {
  readonly userCount: number;
  readonly applicationCount: number;
  readonly dispatchUser: (action: 'increment') => Promise<void>;
  readonly dispatchApplication: (action: 'increment') => Promise<void>;
}

const duplicateSessionProbes: DuplicateSessionProbe[] = [];
let nextDuplicateSessionProbe = 0;

const increment = (state: number, _action: 'increment'): number => state + 1;

const DuplicateSessionApp = () => {
  const [index] = useState(() => nextDuplicateSessionProbe++);
  const [userCount, dispatchUser] = useSyncReducer(increment, 10, 'user', {
    id: 'duplicate-tab-user-counter',
  });
  const [applicationCount, dispatchApplication] = useSyncReducer(
    increment,
    20,
    'application',
    { id: 'duplicate-tab-application-counter' }
  );

  duplicateSessionProbes[index] = {
    userCount,
    applicationCount,
    dispatchUser,
    dispatchApplication,
  };

  return createElement('span', null, `User: ${userCount}; Application: ${applicationCount}`);
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SessionManager', () => {
  it('creates and retrieves sessions', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        const firstId = yield* manager.create();
        const secondId = yield* manager.create();

        const first = yield* manager.get(firstId);
        const second = yield* manager.get(secondId);

        return { firstId, secondId, first, second };
      }).pipe(Effect.provide(SessionManager.layer))
    );

    const result = await Effect.runPromise(program);

    expect(result.firstId).not.toBe(result.secondId);
    expect(Option.isSome(result.first)).toBe(true);
    expect(Option.isSome(result.second)).toBe(true);

    if (Option.isSome(result.first)) {
      expect(result.first.value.id).toBe(result.firstId);
    }
  });

  it('gives duplicated browser runtimes independent Sessions while preserving their user identity', async () => {
    const createdUsers: (string | null)[] = [];
    const render = vi.fn();

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id, userId) =>
          Effect.sync(() => {
            createdUsers.push(userId);
            return {
              id,
              renderer: { render },
            } as unknown as Session;
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const documentId = yield* manager.create('visitor-123');

        yield* manager.render(documentId);

        const firstTabResult = yield* manager.resolveClientSession(documentId, 'tab-one');
        const duplicatedTabResult = yield* manager.resolveClientSession(documentId, 'tab-two');
        const duplicatedTabReconnectResult = yield* manager.resolveClientSession(documentId, 'tab-two');

        if (Option.isNone(firstTabResult) || Option.isNone(duplicatedTabResult) || Option.isNone(duplicatedTabReconnectResult)) {
          return yield* Effect.fail(new Error('A browser runtime did not resolve to an active Session.'));
        }

        const firstTabId = firstTabResult.value;
        const duplicatedTabId = duplicatedTabResult.value;
        const duplicatedTabReconnectId = duplicatedTabReconnectResult.value;

        const firstTab = yield* manager.get(firstTabId);
        const duplicatedTab = yield* manager.get(duplicatedTabId);

        // Expiring one tab must not discard the document's identity group
        // while another tab is still alive. The expired tab must not silently
        // get a new runtime when it attempts to reconnect.
        yield* manager.close(firstTabId);
        const expiredTabReconnect = yield* manager.resolveClientSession(documentId, 'tab-one');
        const duplicatedTabAfterSiblingClose = yield* manager.resolveClientSession(documentId, 'tab-two');

        return {
          documentId,
          firstTabId,
          duplicatedTabId,
          duplicatedTabReconnectId,
          expiredTabReconnect,
          duplicatedTabAfterSiblingClose,
          firstTab,
          duplicatedTab,
        };
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(factoryLayer, {
            initialConnectionMs: 10_000,
            disconnectedMs: 10_000,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(result.firstTabId).toBe(result.documentId);
    expect(result.duplicatedTabId).not.toBe(result.firstTabId);
    expect(result.duplicatedTabReconnectId).toBe(result.duplicatedTabId);
    expect(Option.isNone(result.expiredTabReconnect)).toBe(true);
    expect(result.duplicatedTabAfterSiblingClose).toEqual(Option.some(result.duplicatedTabId));
    expect(Option.isSome(result.firstTab)).toBe(true);
    expect(Option.isSome(result.duplicatedTab)).toBe(true);
    expect(createdUsers).toEqual(['visitor-123', 'visitor-123']);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('keeps user and application reducer scopes shared across duplicated tab Sessions', async () => {
    duplicateSessionProbes.length = 0;
    nextDuplicateSessionProbe = 0;

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const documentId = yield* manager.create('user-one');

        yield* Effect.tryPromise({
          try: async () => {
            await act(async () => {
              await Effect.runPromise(manager.render(documentId));
            });
          },
          catch: (error) => error,
        });

        const firstTabId = yield* manager.resolveClientSession(documentId, 'tab-one');
        const duplicatedTabId = yield* Effect.tryPromise({
          try: async () => {
            let id: SessionId | undefined;

            await act(async () => {
              const resolved = await Effect.runPromise(manager.resolveClientSession(documentId, 'tab-two'));
              if (Option.isSome(resolved)) {
                id = resolved.value;
              }
            });

            if (id === undefined) {
              throw new Error('The duplicated browser runtime did not receive a Session.');
            }

            return id;
          },
          catch: (error) => error,
        });

        const otherUserId = yield* manager.create('user-two');
        yield* Effect.tryPromise({
          try: async () => {
            await act(async () => {
              await Effect.runPromise(manager.render(otherUserId));
            });
          },
          catch: (error) => error,
        });

        expect(Option.isSome(firstTabId)).toBe(true);
        expect(Option.isSome(duplicatedTabId)).toBe(true);
        expect(Option.isSome(otherUserId)).toBe(true);
        expect(duplicateSessionProbes.map(({ userCount, applicationCount }) => [userCount, applicationCount])).toEqual([
          [10, 20],
          [10, 20],
          [10, 20],
        ]);

        const firstTab = duplicateSessionProbes[0]!;
        yield* Effect.tryPromise({
          try: async () => {
            await act(async () => {
              await firstTab.dispatchUser('increment');
            });
          },
          catch: (error) => error,
        });

        expect(duplicateSessionProbes.map(({ userCount }) => userCount)).toEqual([11, 11, 10]);

        const duplicatedTab = duplicateSessionProbes[1]!;
        yield* Effect.tryPromise({
          try: async () => {
            await act(async () => {
              await duplicatedTab.dispatchApplication('increment');
            });
          },
          catch: (error) => error,
        });

        return duplicateSessionProbes.map(({ userCount, applicationCount }) => [userCount, applicationCount]);
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 10_000,
            disconnectedMs: 10_000,
          }, DuplicateSessionApp)
        )
      )
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([
      [11, 21],
      [11, 21],
      [10, 21],
    ]);
  });

  it('identifies only the latest connection token as current', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();
        const firstToken = {};
        const secondToken = {};

        expect(yield* manager.connect(id, firstToken)).toBe(true);
        expect(yield* manager.isCurrentConnection(id, firstToken)).toBe(true);

        expect(yield* manager.connect(id, secondToken)).toBe(true);
        expect(yield* manager.isCurrentConnection(id, firstToken)).toBe(false);
        expect(yield* manager.isCurrentConnection(id, secondToken)).toBe(true);

        yield* manager.disconnect(id, firstToken);
        expect(yield* manager.isCurrentConnection(id, secondToken)).toBe(true);

        yield* manager.disconnect(id, secondToken);
        expect(yield* manager.isCurrentConnection(id, secondToken)).toBe(false);
      }).pipe(Effect.provide(SessionManager.layer))
    );

    await Effect.runPromise(program);
  });

  it('closes sessions independently', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        const firstId = yield* manager.create();
        const secondId = yield* manager.create();

        yield* manager.close(firstId);

        return {
          first: yield* manager.get(firstId),
          second: yield* manager.get(secondId),
        };
      }).pipe(Effect.provide(SessionManager.layer))
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result.first)).toBe(true);
    expect(Option.isSome(result.second)).toBe(true);
  });

  it('allows closing a session multiple times', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();

        yield* manager.close(id);
        yield* manager.close(id);
        yield* manager.close(id);

        return yield* manager.get(id);
      }).pipe(Effect.provide(SessionManager.layer))
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result)).toBe(true);
  });

  it('releases factory resources when a session closes', async () => {
    let finalized = 0;

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id) =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                finalized += 1;
              })
            );

            return makeTestSession(id);
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();

        expect(finalized).toBe(0);

        yield* manager.close(id);

        expect(finalized).toBe(1);
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)))
    );

    await Effect.runPromise(program);
  });

  it('closes the session scope when factory initialization fails', async () => {
    let finalized = 0;

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: () =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                finalized += 1;
              })
            );

            return yield* Effect.fail(new Error('Factory initialization failed'));
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        yield* manager.create();
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)))
    );

    const exit = await Effect.runPromise(Effect.exit(program));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(finalized).toBe(1);
  });

  it('initializes sessions concurrently', async () => {
    let active = 0;
    let maximumActive = 0;

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id) =>
          Effect.gen(function* () {
            active += 1;
            maximumActive = Math.max(maximumActive, active);

            yield* Effect.sleep('20 millis');

            active -= 1;
            return makeTestSession(id);
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        yield* Effect.all(
          Array.from({ length: 10 }, () => manager.create()),
          { concurrency: 'unbounded' }
        );
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)))
    );

    await Effect.runPromise(program);

    expect(maximumActive).toBeGreaterThan(1);
  });

  it('handles concurrent session creation', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        const ids = yield* Effect.all(
          Array.from({ length: 100 }, () => manager.create()),
          { concurrency: 'unbounded' }
        );

        const sessions = yield* Effect.all(
          ids.map((id) => manager.get(id)),
          { concurrency: 'unbounded' }
        );

        return { ids, sessions };
      }).pipe(Effect.provide(SessionManager.layer))
    );

    const result = await Effect.runPromise(program);

    expect(new Set(result.ids).size).toBe(100);
    expect(result.sessions.every(Option.isSome)).toBe(true);
  });

  it('handles concurrent session closing', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        const ids = yield* Effect.all(
          Array.from({ length: 100 }, () => manager.create()),
          { concurrency: 'unbounded' }
        );

        yield* Effect.all(
          ids.map((id) => manager.close(id)),
          { concurrency: 'unbounded' }
        );

        const sessions = yield* Effect.all(
          ids.map((id) => manager.get(id)),
          { concurrency: 'unbounded' }
        );

        return sessions;
      }).pipe(Effect.provide(SessionManager.layer))
    );

    const result = await Effect.runPromise(program);

    expect(result.every(Option.isNone)).toBe(true);
  });

  it('closes all sessions when the application scope closes', async () => {
    let finalized = 0;

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id) =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                finalized += 1;
              })
            );

            return makeTestSession(id);
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;

        yield* manager.create();
        yield* manager.create();
        yield* manager.create();

        expect(finalized).toBe(0);
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)))
    );

    await Effect.runPromise(program);

    expect(finalized).toBe(3);
  });

  it('finalizes a session only once when it is closed concurrently', async () => {
    let finalized = 0;

    const factoryLayer = Layer.succeed(
      SessionFactory,
      SessionFactory.of({
        make: (id) =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                finalized += 1;
              })
            );

            return makeTestSession(id);
          }),
      })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();

        yield* Effect.all(
          Array.from({ length: 10 }, () => manager.close(id)),
          { concurrency: 'unbounded' }
        );

        expect(Option.isNone(yield* manager.get(id))).toBe(true);
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)))
    );

    await Effect.runPromise(program);

    expect(finalized).toBe(1);
  });

  it('releases factory resources when session initialization is interrupted', async () => {
    let finalized = 0;
    let initializedId: SessionId | undefined;

    const program = Effect.gen(function* () {
      const started = yield* Deferred.make<void>();

      const factoryLayer = Layer.succeed(
        SessionFactory,
        SessionFactory.of({
          make: (id) =>
            Effect.gen(function* () {
              initializedId = id;

              const scope = yield* Scope.Scope;

              yield* Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                  finalized += 1;
                })
              );

              yield* Deferred.succeed(started, undefined);

              // Keep initialization pending until the test interrupts it.
              yield* Effect.never;

              return makeTestSession(id);
            }),
        })
      );

      yield* Effect.gen(function* () {
        const manager = yield* SessionManager;
        const fiber = yield* Effect.forkChild(manager.create());

        yield* Deferred.await(started);
        yield* Fiber.interrupt(fiber);

        expect(initializedId).toBeDefined();
        expect(finalized).toBe(1);

        if (initializedId !== undefined) {
          expect(Option.isNone(yield* manager.get(initializedId))).toBe(true);
        }
      }).pipe(Effect.provide(SessionManager.layerWithFactory(factoryLayer)));
    });

    await Effect.runPromise(Effect.scoped(program));
  });
});
