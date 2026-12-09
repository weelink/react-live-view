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
  it('returns a complete HTML document with bootstrap data and disposes its Session', async () => {
    effectMounted = false;
    effectCleanupCalled = false;

    const handler = createDocumentHandler({
      App: TestApp,
    });

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/'));
      });

      expect(response?.status).toBe(200);
      expect(response?.headers.get('content-type')).toBe('text/html; charset=utf-8');

      const html = await response!.text();

      expect(html).toMatch(/^<!DOCTYPE html>/i);
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('<head>');
      expect(html).toContain('<title>Test document</title>');
      expect(html).toContain('<body>');
      expect(html).toContain('Session content');
      expect(effectMounted).toBe(true);
      expect(effectCleanupCalled).toBe(false);

      const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

      expect(bootstrapMatch).not.toBeNull();

      const bootstrapPayload: unknown = JSON.parse(bootstrapMatch![1]);

      expect(bootstrapPayload).toMatchObject({
        protocolVersion: 1,
      });

      expect(bootstrapPayload).toHaveProperty('sessionId');
      expect(bootstrapPayload).toHaveProperty('hostTree');
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }

    expect(effectCleanupCalled).toBe(true);
  });
});
