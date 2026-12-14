import { Effect, Option } from 'effect';
import { act, createElement, useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getNode, getRootChildren } from '../../src/renderer/HostTree.js';
import { SessionManager } from '../../src/session/SessionManager.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const effectCleanup = vi.fn();

function TestComponent() {
  useEffect(() => effectCleanup, []);

  return createElement('div', null, 'Session content');
}

beforeEach(() => {
  effectCleanup.mockClear();
});

describe('Session renderer lifecycle', () => {
  it('unmounts the renderer exactly once when the session closes', async () => {
    await act(async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* SessionManager;
          const id = yield* manager.create();
          const result = yield* manager.get(id);

          if (Option.isNone(result)) {
            throw new Error('Expected the newly created session to exist.');
          }

          const session = result.value;

          session.renderer.render(createElement(TestComponent));

          const tree = session.renderer.getHostTree();
          const [rootId] = getRootChildren(tree);

          if (rootId === undefined) {
            throw new Error('Expected the session renderer to contain a root node.');
          }

          expect(getNode(tree, rootId)).toMatchObject({
            kind: 'element',
            tagName: 'div',
          });

          yield* manager.close(id);
          yield* manager.close(id);

          expect(Option.isNone(yield* manager.get(id))).toBe(true);
        }).pipe(Effect.provide(SessionManager.layer))
      );
    });

    expect(effectCleanup).toHaveBeenCalledOnce();
  });
});
