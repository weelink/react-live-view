import { Effect, Option } from 'effect';
import { describe, expect, it } from 'vitest';

import { SessionManager } from '../src/session/SessionManager.js';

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
});
