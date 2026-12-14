import { Effect, type Scope } from 'effect';
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { SessionServerMessage } from '../../src/session/SessionConnection.js';
import { SessionFactory } from '../../src/session/SessionFactory.js';
import type { SessionId } from '../../src/session/SessionId.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const runSessionTest = (program: Effect.Effect<void, unknown, SessionFactory | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(Effect.provide(program, SessionFactory.layer)));

const makeConnection = () => {
  const messages: SessionServerMessage[] = [];

  return {
    messages,
    connection: {
      send: vi.fn((message: SessionServerMessage) => {
        messages.push(message);
      }),
      close: vi.fn(),
    },
  };
};

describe('Session connection delivery', () => {
  it('sends an initial snapshot and subsequent React commits', async () => {
    await act(async () => {
      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);
          const { connection, messages } = makeConnection();

          const lease = session.attachConnection(connection);

          expect(messages).toHaveLength(1);
          expect(messages[0]).toMatchObject({
            type: 'host-tree-snapshot',
            hostRevision: 0,
            snapshot: { root: [] },
          });

          act(() => {
            session.renderer.render(createElement('div', null, 'First'));
          });

          expect(messages).toHaveLength(2);
          expect(messages[1]).toMatchObject({
            type: 'host-tree-commit',
            hostRevision: 1,
            mutations: [
              expect.objectContaining({
                type: 'insert',
                parentId: 'root',
                node: expect.objectContaining({
                  type: 'element',
                  tagName: 'div',
                }),
              }),
              expect.objectContaining({
                type: 'insert',
                node: expect.objectContaining({
                  type: 'text',
                  value: 'First',
                }),
              }),
            ],
          });

          act(() => {
            session.renderer.render(createElement('div', null, 'Second'));
          });

          expect(messages).toHaveLength(3);
          expect(messages[2]).toMatchObject({
            type: 'host-tree-commit',
            hostRevision: 2,
            mutations: [
              expect.objectContaining({
                type: 'update-text',
                value: 'Second',
              }),
            ],
          });

          session.detachConnection(lease);
          expect(connection.close).toHaveBeenCalledOnce();
        })
      );
    });
  });

  it('sends the current snapshot when a connection is attached after updates', async () => {
    await act(async () => {
      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);

          act(() => {
            session.renderer.render(createElement('main', null, 'Offline update'));
          });

          const { connection, messages } = makeConnection();
          session.attachConnection(connection);

          expect(messages).toHaveLength(1);
          expect(messages[0]).toMatchObject({
            type: 'host-tree-snapshot',
            hostRevision: 1,
            snapshot: {
              root: [
                expect.objectContaining({
                  type: 'element',
                  tagName: 'main',
                }),
              ],
            },
          });
        })
      );
    });
  });

  it('replaces an active connection without allowing its old lease to detach the new one', async () => {
    await act(async () => {
      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);

          const first = makeConnection();
          const firstLease = session.attachConnection(first.connection);

          const second = makeConnection();
          const secondLease = session.attachConnection(second.connection);

          expect(first.connection.close).toHaveBeenCalledOnce();
          expect(second.connection.close).not.toHaveBeenCalled();

          session.detachConnection(firstLease);

          expect(second.connection.close).not.toHaveBeenCalled();

          session.detachConnection(secondLease);

          expect(second.connection.close).toHaveBeenCalledOnce();
        })
      );
    });
  });

  it('sends the latest snapshot when the active connection requests recovery', async () => {
    await act(async () => {
      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);
          const { connection, messages } = makeConnection();

          const lease = session.attachConnection(connection);

          act(() => {
            session.renderer.render(createElement('section', null, 'Updated'));
          });

          const previousMessageCount = messages.length;

          session.sendSnapshot(lease);

          expect(messages).toHaveLength(previousMessageCount + 1);
          expect(messages.at(-1)).toMatchObject({
            type: 'host-tree-snapshot',
            hostRevision: 1,
            snapshot: {
              root: [
                expect.objectContaining({
                  type: 'element',
                  tagName: 'section',
                }),
              ],
            },
          });
        })
      );
    });
  });

  it('closes the active connection when the Session scope ends', async () => {
    await act(async () => {
      let connection: ReturnType<typeof makeConnection> | undefined;

      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);

          connection = makeConnection();
          session.attachConnection(connection.connection);
        })
      );

      expect(connection?.connection.close).toHaveBeenCalledOnce();
    });
  });

  it('closes and detaches the connection when snapshot delivery fails', async () => {
    await act(async () => {
      await runSessionTest(
        Effect.gen(function* () {
          const factory = yield* SessionFactory;
          const session = yield* factory.make('session-test' as SessionId);
          const { connection } = makeConnection();
          const lease = session.attachConnection(connection);
          const error = new Error('Snapshot delivery failed.');

          connection.send.mockImplementationOnce(() => {
            throw error;
          });

          expect(() => session.sendSnapshot(lease)).toThrow(error);
          expect(connection.close).toHaveBeenCalledOnce();

          // The Session remains usable without the failed connection.
          session.sendSnapshot(lease);

          session.renderer.render(createElement('div', null, 'Still rendering'));

          expect(connection.send).toHaveBeenCalledTimes(2);
        })
      );
    });
  });

  it('closes and detaches the connection when commit delivery fails', async () => {
    const reportError = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await act(async () => {
        await runSessionTest(
          Effect.gen(function* () {
            const factory = yield* SessionFactory;
            const session = yield* factory.make('session-test' as SessionId);
            const { connection, messages } = makeConnection();
            session.attachConnection(connection);

            const error = new Error('Commit delivery failed.');

            connection.send.mockImplementationOnce(() => {
              throw error;
            });

            session.renderer.render(createElement('div', null, 'First update'));

            expect(connection.close).toHaveBeenCalledOnce();
            expect(reportError).toHaveBeenCalledWith('Failed to deliver a Session Host Tree update.', error);

            // Subsequent commits must not use the failed connection.
            session.renderer.render(createElement('div', null, 'Second update'));

            expect(connection.send).toHaveBeenCalledTimes(2);
            expect(messages).toHaveLength(1);
          })
        );
      });
    } finally {
      reportError.mockRestore();
    }
  });
});
