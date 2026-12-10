import { createDocumentHandler } from '@react-live-view/runtime';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { createInMemoryTransportPair } from './helpers/createInMemoryTransportPair.js';

interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: unknown;
}

const App = () =>
  createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Integration test')),
    createElement('body', null, createElement('main', null, 'Hello from the server'))
  );

/**
 * Reads the bootstrap payload from a rendered HTML document.
 *
 * @param html The rendered document.
 * @returns The parsed bootstrap payload.
 */
const readBootstrap = (html: string): BootstrapPayload => {
  const document = new JSDOM(html).window.document;
  const element = document.getElementById('rlv-bootstrap');

  if (element === null || element.textContent === null) {
    throw new Error('The rendered document has no Live View bootstrap payload.');
  }

  return JSON.parse(element.textContent) as BootstrapPayload;
};

describe('DocumentHandler integration', () => {
  it('renders a document and sends its initial Host Tree snapshot when connected', async () => {
    const handler = createDocumentHandler({ App });
    const transport = createInMemoryTransportPair();

    try {
      const response = await handler.fetch(new Request('http://localhost/'));

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');

      const bootstrap = readBootstrap(await response.text());

      expect(bootstrap.protocolVersion).toBe(1);
      expect(bootstrap.sessionId).toBeTruthy();

      let resolveMessage!: (data: string) => void;

      const messagePromise = new Promise<string>((resolve) => {
        resolveMessage = resolve;
      });

      transport.client.onMessage(resolveMessage);

      await handler.connect(bootstrap.sessionId, transport.server);

      const message = JSON.parse(await messagePromise) as {
        readonly protocolVersion: number;
        readonly type: string;
        readonly hostRevision: number;
        readonly snapshot: unknown;
      };

      expect(message).toMatchObject({
        protocolVersion: bootstrap.protocolVersion,
        type: 'host-tree-snapshot',
        hostRevision: 1,
        snapshot: bootstrap.hostTree,
      });
    } finally {
      transport.client.close();
      await handler.dispose();
    }
  });
});
