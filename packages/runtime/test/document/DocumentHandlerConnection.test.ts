import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createDocumentHandler } from '../../src/document/DocumentHandler.js';
import { decodeProtocolMessageJson } from '../../src/protocol/ProtocolCodec.js';
import { createTestTransport } from '../transport/TestSocket.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Renders a minimal complete HTML document for the integration test.
 *
 * @returns The application's document tree.
 */
const TestApp = () =>
  createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Connection test')),
    createElement('body', null, createElement('main', null, createElement('h1', null, 'Connected application')))
  );

describe('DocumentHandler connection lifecycle', () => {
  it('connects to the Session created by the HTTP document request', async () => {
    const handler = createDocumentHandler({
      App: TestApp,
    });

    const transport = createTestTransport();

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/'));
      });

      expect(response?.status).toBe(200);

      const html = await response!.text();
      const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

      expect(bootstrapMatch).not.toBeNull();

      const bootstrapPayload: unknown = JSON.parse(bootstrapMatch![1]);

      expect(bootstrapPayload).toMatchObject({
        protocolVersion: 1,
      });

      expect(bootstrapPayload).toHaveProperty('sessionId');

      const sessionId = (
        bootstrapPayload as {
          readonly sessionId: string;
        }
      ).sessionId;

      await handler.connectSocket(sessionId, 'document-handler-test-client', transport.socket);

      expect(transport.isClosed()).toBe(false);
      await vi.waitFor(() => expect(transport.sent).toHaveLength(1));

      const initialMessage = decodeProtocolMessageJson(transport.sent[0]);

      expect(initialMessage.ok).toBe(true);

      if (initialMessage.ok) {
        expect(initialMessage.value.type).toBe('host-tree-snapshot');
      }

      transport.emitMessage(
        JSON.stringify({
          protocolVersion: 1,
          type: 'request-host-tree-snapshot',
        })
      );

      await vi.waitFor(() => {
        expect(transport.sent).toHaveLength(2);
      });

      const requestedSnapshot = decodeProtocolMessageJson(transport.sent[1]);

      expect(requestedSnapshot.ok).toBe(true);

      if (requestedSnapshot.ok) {
        expect(requestedSnapshot.value.type).toBe('host-tree-snapshot');
      }
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }

    expect(transport.isClosed()).toBe(true);
  });

  it('closes a connection for an unknown Session ID', async () => {
    const handler = createDocumentHandler({
      App: TestApp,
    });

    const transport = createTestTransport();

    try {
      await handler.connectSocket('unknown-session-id', 'unknown-document-client', transport.socket);

      expect(transport.isClosed()).toBe(true);
      expect(transport.sent).toHaveLength(1);

      expect(decodeProtocolMessageJson(transport.sent[0]!)).toEqual({
        ok: true,
        value: {
          protocolVersion: 1,
          type: 'session-expired',
        },
      });
    } finally {
      await handler.dispose();
    }
  });

  it('closes active connections when the DocumentHandler is disposed', async () => {
    const handler = createDocumentHandler({
      App: TestApp,
    });

    const transport = createTestTransport();

    let response: Response | undefined;

    await act(async () => {
      response = await handler.fetch(new Request('http://localhost/'));
    });

    const html = await response!.text();
    const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

    expect(bootstrapMatch).not.toBeNull();

    const bootstrapPayload = JSON.parse(bootstrapMatch![1]) as {
      readonly sessionId: string;
    };

    await handler.connectSocket(bootstrapPayload.sessionId, 'document-handler-test-client', transport.socket);

    expect(transport.isClosed()).toBe(false);

    await act(async () => {
      await handler.dispose();
    });

    expect(transport.isClosed()).toBe(true);
  });
});
