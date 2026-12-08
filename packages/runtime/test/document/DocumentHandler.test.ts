import { act, createElement, useEffect } from 'react';
import { describe, expect, it } from 'vitest';

import { createDocumentHandler } from '../../src/document/DocumentHandler.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let effectMounted = false;
let effectCleanupCalled = false;

function TestApp() {
  useEffect(() => {
    effectMounted = true;

    return () => {
      effectCleanupCalled = true;
    };
  }, []);

  return createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Test document')),
    createElement('body', null, createElement('main', null, 'Session content'))
  );
}

describe('Document handler lifecycle', () => {
  it('closes active sessions and unmounts their renderers when disposed', async () => {
    effectMounted = false;
    effectCleanupCalled = false;

    const handler = createDocumentHandler({
      App: TestApp,
    });

    let response: Response | undefined;

    await act(async () => {
      response = await handler.fetch(new Request('http://localhost/'));
    });

    expect(response?.status).toBe(200);
    expect(effectMounted).toBe(true);
    expect(effectCleanupCalled).toBe(false);

    await act(async () => {
      await handler.dispose();
    });

    expect(effectCleanupCalled).toBe(true);
  });
});
