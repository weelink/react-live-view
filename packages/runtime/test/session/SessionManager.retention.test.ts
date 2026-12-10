import { Effect, Option } from 'effect';
import { describe, expect, it } from 'vitest';

import { SessionFactory } from '../../src/session/SessionFactory.js';
import { SessionManager } from '../../src/session/SessionManager.js';

describe('SessionManager retention', () => {
  it('expires a Session that never receives an initial connection', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();

        yield* Effect.sleep('30 millis');

        return yield* manager.get(id);
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 10,
            disconnectedMs: 10,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result)).toBe(true);
  });

  it('invalidates the initial-connection timer when a Session connects', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();
        const token = {};

        const accepted = yield* manager.connect(id, token);

        yield* Effect.sleep('30 millis');

        return {
          accepted,
          session: yield* manager.get(id),
        };
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 10,
            disconnectedMs: 100,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(result.accepted).toBe(true);
    expect(Option.isSome(result.session)).toBe(true);
  });

  it('expires a disconnected Session after its retention period', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();
        const token = {};

        yield* manager.connect(id, token);
        yield* manager.disconnect(id, token);
        yield* Effect.sleep('30 millis');

        return yield* manager.get(id);
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 100,
            disconnectedMs: 10,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result)).toBe(true);
  });

  it('invalidates a disconnect timer when the Session reconnects', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();
        const firstToken = {};
        const secondToken = {};

        yield* manager.connect(id, firstToken);
        yield* manager.disconnect(id, firstToken);

        yield* Effect.sleep('5 millis');

        const accepted = yield* manager.connect(id, secondToken);

        yield* Effect.sleep('30 millis');

        return {
          accepted,
          session: yield* manager.get(id),
        };
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 100,
            disconnectedMs: 10,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(result.accepted).toBe(true);
    expect(Option.isSome(result.session)).toBe(true);
  });

  it('ignores a late disconnect from a replaced connection', async () => {
    const program = Effect.scoped(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const id = yield* manager.create();
        const firstToken = {};
        const secondToken = {};

        yield* manager.connect(id, firstToken);
        yield* manager.connect(id, secondToken);

        // A delayed close callback from the first connection must not
        // start a retention timer for the currently active connection.
        yield* manager.disconnect(id, firstToken);
        yield* Effect.sleep('30 millis');

        const whileSecondConnectionIsActive = yield* manager.get(id);

        yield* manager.disconnect(id, secondToken);
        yield* Effect.sleep('30 millis');

        return {
          whileSecondConnectionIsActive,
          afterSecondDisconnect: yield* manager.get(id),
        };
      }).pipe(
        Effect.provide(
          SessionManager.layerWithFactory(SessionFactory.layer, {
            initialConnectionMs: 100,
            disconnectedMs: 10,
          })
        )
      )
    );

    const result = await Effect.runPromise(program);

    expect(Option.isSome(result.whileSecondConnectionIsActive)).toBe(true);
    expect(Option.isNone(result.afterSecondDisconnect)).toBe(true);
  });
});
