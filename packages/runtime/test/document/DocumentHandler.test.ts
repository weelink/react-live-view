import { act, createElement, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createDocumentHandler } from '../../src/document/DocumentHandler.js';
import { useLocation } from '../../src/navigation/LocationContext.js';
import { createTestTransport } from '../transport/TestSocket.js';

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
  it('renders the initial request pathname and query through useLocation', async () => {
    const LocationApp = () => {
      const location = useLocation();

      return createElement(
        'html',
        null,
        createElement('head', null),
        createElement('body', null, createElement('main', null, location.pathname + location.search))
      );
    };

    const handler = createDocumentHandler({ App: LocationApp });

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/users/42?tab=activity'));
      });

      expect(response?.status).toBe(200);
      expect(await response!.text()).toContain('/users/42?tab=activity');
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }
  });


  it('rerenders the existing Session tree when the browser reports a new location', async () => {
    const LocationApp = () => {
      const location = useLocation();

      return createElement(
        'html',
        null,
        createElement('head', null),
        createElement('body', null, createElement('main', null, location.pathname + location.search))
      );
    };

    const handler = createDocumentHandler({ App: LocationApp });
    const transport = createTestTransport();

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/users/42'));
      });

      const html = await response!.text();
      const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);
      expect(bootstrapMatch).not.toBeNull();

      const bootstrap = JSON.parse(bootstrapMatch![1]) as { readonly sessionId: string };

      await handler.connectSocket(bootstrap.sessionId, 'navigation-location-test-client', transport.socket);
      await vi.waitFor(() => expect(transport.sent).toHaveLength(1));

      await act(async () => {
        transport.emitMessage(JSON.stringify({
          protocolVersion: 1,
          type: 'navigation-location',
          pathname: '/inbox',
          search: '?unread=1',
        }));
      });

      await vi.waitFor(() => {
        const commits = transport.sent
          .map((message) => JSON.parse(message) as { readonly type: string; readonly mutations?: unknown[] })
          .filter((message) => message.type === 'host-tree-commit');

        expect(commits.length).toBeGreaterThan(0);
      });

      const commit = transport.sent
        .map((message) => JSON.parse(message) as { readonly type: string; readonly mutations?: Array<Record<string, unknown>> })
        .find((message) => message.type === 'host-tree-commit');

      expect(commit?.mutations).toContainEqual({
        type: 'update-text',
        nodeId: expect.any(String),
        value: '/inbox?unread=1',
      });
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }
  });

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

    const transportMessages: string[] = [];
    const transport = createTestTransport();

    vi.spyOn(transport, 'send').mockImplementation((data) => transportMessages.push(data));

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

      await handler.connectSocket(bootstrap.sessionId, 'document-handler-test-client', transport.socket);

      await vi.waitFor(() => expect(transportMessages).toHaveLength(1));
      expect(JSON.parse(transportMessages[0]!)).toMatchObject({
        type: 'host-tree-snapshot',
      });

      await act(async () => {
        await handler.updateApp(UpdatedHmrApp);
      });

      expect(transport.isClosed()).toBe(false);

      expect(transportMessages).toHaveLength(1);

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
