import { act, createElement, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createDocumentHandler } from '../../src/document/DocumentHandler.js';
import { decodeProtocolMessageJson } from '../../src/protocol/ProtocolCodec.js';
import type { HostTreeSnapshot } from '../../src/renderer/HostTreeSnapshot.js';
import type { DuplexTransport } from '../../src/transport/DuplexTransport.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface TransportHandlers {
  readonly message: Set<(data: string) => void>;
  readonly close: Set<() => void>;
  readonly error: Set<(error: Error) => void>;
}

interface TestTransport extends DuplexTransport {
  readonly sent: string[];
  readonly isClosed: () => boolean;
  readonly listenerCount: () => number;
  readonly emitMessage: (data: string) => void;
}

const createTestTransport = (): TestTransport => {
  const handlers: TransportHandlers = {
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };

  const sent: string[] = [];
  let closed = false;

  return {
    sent,

    send: (data) => {
      if (closed) {
        throw new Error('Cannot send through a closed test transport.');
      }

      sent.push(data);
    },

    close: () => {
      if (closed) {
        return;
      }

      closed = true;

      for (const handler of [...handlers.close]) {
        handler();
      }
    },

    onMessage: (handler) => {
      handlers.message.add(handler);
      return () => handlers.message.delete(handler);
    },

    onClose: (handler) => {
      handlers.close.add(handler);
      return () => handlers.close.delete(handler);
    },

    onError: (handler) => {
      handlers.error.add(handler);
      return () => handlers.error.delete(handler);
    },

    isClosed: () => closed,

    listenerCount: () => handlers.message.size + handlers.close.size + handlers.error.size,

    emitMessage: (data) => {
      if (closed) {
        return;
      }

      for (const handler of [...handlers.message]) {
        handler(data);
      }
    },
  };
};

const CounterApp = () => {
  const [count, setCount] = useState(0);

  return createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Retention test')),
    createElement(
      'body',
      null,
      createElement(
        'main',
        null,
        createElement('output', { 'data-testid': 'count' }, String(count)),
        createElement('button', { onClick: () => setCount((current) => current + 1), type: 'button' }, 'Increment')
      )
    )
  );
};

type SnapshotNode = HostTreeSnapshot['root'][number];

type ElementSnapshot = Extract<SnapshotNode, { readonly type: 'element' }>;

const findElement = (
  nodes: readonly SnapshotNode[],
  predicate: (node: ElementSnapshot) => boolean
): ElementSnapshot | undefined => {
  for (const node of nodes) {
    if (node.type !== 'element') {
      continue;
    }

    if (predicate(node)) {
      return node;
    }

    const child = findElement(node.children, predicate);

    if (child !== undefined) {
      return child;
    }
  }

  return undefined;
};

const containsText = (nodes: readonly SnapshotNode[], value: string): boolean =>
  nodes.some((node) => (node.type === 'text' ? node.value === value : containsText(node.children, value)));

const getSessionId = async (response: Response): Promise<string> => {
  const html = await response.text();
  const match = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

  if (match === null) {
    throw new Error('The document response has no bootstrap payload.');
  }

  const payload = JSON.parse(match[1]) as { readonly sessionId: string };

  return payload.sessionId;
};

describe('DocumentHandler Session retention', () => {
  it('preserves server-side React state when a Session reconnects within its retention period', async () => {
    const handler = createDocumentHandler({
      App: CounterApp,
      sessionRetention: {
        initialConnectionMs: 1_000,
        disconnectedMs: 1_000,
      },
    });

    const firstTransport = createTestTransport();
    const secondTransport = createTestTransport();

    try {
      let response: Response | undefined;

      await act(async () => {
        response = await handler.fetch(new Request('http://localhost/'));
      });

      expect(response?.status).toBe(200);

      const sessionId = await getSessionId(response!);

      await handler.connect(sessionId, firstTransport);

      expect(firstTransport.isClosed()).toBe(false);
      expect(firstTransport.sent).toHaveLength(1);

      const initialMessage = decodeProtocolMessageJson(firstTransport.sent[0]!);

      expect(initialMessage.ok).toBe(true);

      if (!initialMessage.ok || initialMessage.value.type !== 'host-tree-snapshot') {
        throw new Error('Expected the initial Host Tree snapshot.');
      }

      const button = findElement(initialMessage.value.snapshot.root, (node) => node.tagName === 'button');

      expect(button).toBeDefined();

      const clickBinding = button?.events.find((event) => event.propName === 'onClick');

      expect(clickBinding).toBeDefined();

      const target = {
        nodeId: button!.id,
        tagName: 'BUTTON',
      };

      const clickMessage = {
        protocolVersion: 1,
        type: 'client-event',
        bindingId: clickBinding!.id,
        event: {
          type: 'click',
          target,
          currentTarget: target,
          button: 0,
          buttons: 1,
          clientX: 0,
          clientY: 0,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
        },
      };

      await act(async () => {
        firstTransport.emitMessage(JSON.stringify(clickMessage));

        await vi.waitFor(() => {
          expect(firstTransport.sent).toHaveLength(2);
        });
      });

      const updateMessage = decodeProtocolMessageJson(firstTransport.sent[1]!);

      expect(updateMessage.ok).toBe(true);

      if (!updateMessage.ok || updateMessage.value.type !== 'host-tree-commit') {
        throw new Error('Expected a Host Tree commit after the counter update.');
      }

      firstTransport.close();

      await vi.waitFor(() => {
        expect(firstTransport.listenerCount()).toBe(0);
      });

      await handler.connect(sessionId, secondTransport);

      expect(secondTransport.isClosed()).toBe(false);
      expect(secondTransport.sent).toHaveLength(1);

      const reconnectMessage = decodeProtocolMessageJson(secondTransport.sent[0]!);

      expect(reconnectMessage.ok).toBe(true);

      if (!reconnectMessage.ok || reconnectMessage.value.type !== 'host-tree-snapshot') {
        throw new Error('Expected a Host Tree snapshot after reconnecting.');
      }

      expect(containsText(reconnectMessage.value.snapshot.root, '1')).toBe(true);
    } finally {
      await act(async () => {
        await handler.dispose();
      });
    }

    expect(firstTransport.isClosed()).toBe(true);
    expect(secondTransport.isClosed()).toBe(true);
  });
});
