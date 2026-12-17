import { act, createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { createDocumentHandler } from '../../src/document/DocumentHandler.js';
import { useSyncReducer } from '../../src/sync-reducer/useSyncReducer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderedCount = 0;

function CounterApp() {
  const [count] = useSyncReducer(
    (state: number, action: { readonly type: 'increment' }) => (action.type === 'increment' ? state + 1 : state),
    0,
    'application',
    { id: 'server-dispatch-counter' }
  );

  renderedCount = count;
  return createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Reducer dispatch test')),
    createElement('body', null, createElement('main', null, String(count)))
  );
}

describe('DocumentHandler reducer dispatch', () => {
  it('dispatches through the application-scoped reducer registered by a Session', async () => {
    renderedCount = 0;
    const handler = createDocumentHandler({
      App: CounterApp,
    });

    try {
      await act(async () => {
        const response = await handler.fetch(new Request('http://localhost/'));
        expect(response.status).toBe(200);
      });

      expect(renderedCount).toBe(0);

      await act(async () =>
        handler.dispatchReducer({
          range: 'application',
          id: 'server-dispatch-counter',
          action: { type: 'increment' },
        })
      );

      expect(renderedCount).toBe(1);
    } finally {
      await act(async () => handler.dispose());
    }
  });
});
