import { act, createElement, useState } from 'react';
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

interface BootstrapHostNode {
  readonly id: string;
  readonly type: 'element' | 'text';
  readonly tagName?: string;
  readonly events?: readonly {
    readonly id: string;
    readonly propName: string;
  }[];
  readonly children?: readonly BootstrapHostNode[];
}

const CounterApp = () => {
  const [count, setCount] = useState(0);

  return createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Counter connection test')),
    createElement(
      'body',
      null,
      createElement(
        'button',
        {
          type: 'button',
          onClick: () => setCount((current) => current + 1),
        },
        `Count: ${count}`
      )
    )
  );
};

const findClickBinding = (
  nodes: readonly BootstrapHostNode[]
): { readonly id: string; readonly nodeId: string } | undefined => {
  for (const node of nodes) {
    if (node.type !== 'element') {
      continue;
    }

    const binding = node.events?.find((event) => event.propName === 'onClick');

    if (binding !== undefined) {
      return {
        id: binding.id,
        nodeId: node.id,
      };
    }

    const nested = findClickBinding(node.children ?? []);

    if (nested !== undefined) {
      return nested;
    }
  }

  return undefined;
};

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

  it('resumes the same tab Session after reconnect and isolates a duplicate tab using the same bootstrap document', async () => {
    const handler = createDocumentHandler({
      App: CounterApp,
      sessionRetention: {
        initialConnectionMs: 1_000,
        disconnectedMs: 1_000,
      },
    });

    const firstTransport = createTestTransport();
    const reconnectTransport = createTestTransport();
    const duplicateTransport = createTestTransport();

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/'));
      });

      expect(response?.status).toBe(200);

      const html = await response!.text();
      const bootstrapMatch = html.match(/<script id="rlv-bootstrap" type="application\\/json">([\\s\\S]*?)<\\/script>/);

      expect(bootstrapMatch).not.toBeNull();

      const bootstrap = JSON.parse(bootstrapMatch![1]!) as {
        readonly sessionId: string;
        readonly hostTree: { readonly root: readonly BootstrapHostNode[] };
      };
      const binding = findClickBinding(bootstrap.hostTree.root);

      expect(binding).toBeDefined();

      if (binding === undefined) {
        throw new Error('The rendered counter has no click event binding.');
      }

      await handler.connectSocket(bootstrap.sessionId, 'tab-one-instance', firstTransport.socket);
      await vi.waitFor(() => expect(firstTransport.sent).toHaveLength(1));

      await act(async () => {
        firstTransport.emitMessage(
          JSON.stringify({
            protocolVersion: 1,
            type: 'client-event',
            bindingId: binding.id,
            event: {
              type: 'click',
              target: {
                nodeId: binding.nodeId,
                tagName: 'button',
              },
              currentTarget: {
                nodeId: binding.nodeId,
                tagName: 'button',
              },
              button: 0,
              buttons: 0,
              clientX: 0,
              clientY: 0,
              altKey: false,
              ctrlKey: false,
              metaKey: false,
              shiftKey: false,
            },
          })
        );

        await vi.waitFor(() => expect(firstTransport.sent).toHaveLength(2));
      });

      const commit = JSON.parse(firstTransport.sent[1]!) as {
        readonly type: string;
      };
      expect(commit.type).toBe('host-tree-commit');

      firstTransport.close();

      await act(async () => {
        await handler.connectSocket(bootstrap.sessionId, 'tab-one-instance', reconnectTransport.socket);
      });

      await vi.waitFor(() => expect(reconnectTransport.sent).toHaveLength(1));

      const reconnectSnapshot = JSON.parse(reconnectTransport.sent[0]!) as {
        readonly type: string;
        readonly snapshot: unknown;
      };

      expect(reconnectSnapshot.type).toBe('host-tree-snapshot');
      expect(JSON.stringify(reconnectSnapshot.snapshot)).toContain('Count: 1');

      await act(async () => {
        await handler.connectSocket(bootstrap.sessionId, 'tab-two-instance', duplicateTransport.socket);
      });

      await vi.waitFor(() => expect(duplicateTransport.sent).toHaveLength(1));

      const duplicateSnapshot = JSON.parse(duplicateTransport.sent[0]!) as {
        readonly type: string;
        readonly snapshot: unknown;
      };

      expect(duplicateSnapshot.type).toBe('host-tree-snapshot');
      expect(JSON.stringify(duplicateSnapshot.snapshot)).toContain('Count: 0');
      expect(reconnectTransport.isClosed()).toBe(false);
    } finally {
      firstTransport.close();
      reconnectTransport.close();
      duplicateTransport.close();

      await act(async () => {
        await handler.dispose();
      });
    }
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
