import { act, createElement, useEffect } from 'react';
import { describe, expect, it } from 'vitest';

import { createDocumentHandler } from '../../src/document/DocumentHandler.js';
import type { DuplexTransport } from '../../src/transport/DuplexTransport.js';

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

const InitialHmrApp = () =>
  createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Initial HMR document')),
    createElement('body', null, createElement('main', null, 'Initial content'))
  );

const UpdatedHmrApp = () =>
  createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Updated HMR document')),
    createElement('body', null, createElement('main', null, 'Updated content'))
  );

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

  it('updates existing Sessions and uses the replacement App for new requests', async () => {
    const handler = createDocumentHandler({
      App: InitialHmrApp,
    });

    const messages: string[] = [];
    let transportClosed = false;

    const transport: DuplexTransport = {
      send: (data) => messages.push(data),
      close: () => {
        transportClosed = true;
      },
      onMessage: () => () => {},
      onClose: () => () => {},
      onError: () => () => {},
    };

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/'));
      });

      expect(response?.status).toBe(200);

      const html = await response!.text();
      const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

      expect(bootstrapMatch).not.toBeNull();

      const bootstrap = JSON.parse(bootstrapMatch![1]) as {
        readonly sessionId: string;
      };

      await handler.connect(bootstrap.sessionId, transport);

      expect(messages).toHaveLength(1);
      expect(JSON.parse(messages[0]!)).toMatchObject({
        type: 'host-tree-snapshot',
      });

      await act(async () => {
        await handler.updateApp(UpdatedHmrApp);
      });

      expect(transportClosed).toBe(false);

      const update = JSON.parse(messages[1]!) as {
        readonly type: string;
        readonly mutations: readonly {
          readonly type: string;
          readonly value?: string;
        }[];
      };

      expect(update.type).toBe('host-tree-commit');
      expect(JSON.stringify(update.mutations)).toContain('Updated content');

      let updatedResponse: Response | undefined;

      await act(async () => {
        updatedResponse = await handler.fetch(new Request('http://localhost/'));
      });

      expect(updatedResponse?.status).toBe(200);
      expect(await updatedResponse!.text()).toContain('<title>Updated HMR document</title>');
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }
  });
});
