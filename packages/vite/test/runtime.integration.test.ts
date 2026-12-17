import { createDocumentHandler } from '@react-live-view/runtime';
import { Effect } from 'effect';
import * as Socket from 'effect/socket/Socket';
import { JSDOM } from 'jsdom';
import { createElement, useState } from 'react';
import { describe, expect, it } from 'vitest';

interface InMemoryTransportPair {
  readonly client: {
    readonly send: (data: string) => void;
    readonly onMessage: (handler: (data: string) => void) => void;
    readonly close: () => void;
  };
  readonly server: Socket.Socket;
}

interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: {
    readonly root: readonly HostNodeSnapshot[];
  };
}

interface HostNodeSnapshot {
  readonly id: string;
  readonly type: 'element' | 'text';
  readonly tagName?: string;
  readonly value?: string;
  readonly events?: readonly {
    readonly id: string;
    readonly propName: string;
  }[];
  readonly children?: readonly HostNodeSnapshot[];
}

interface EventBinding {
  readonly id: string;
  readonly nodeId: string;
}

interface HostTreeCommitMessage {
  readonly protocolVersion: number;
  readonly type: 'host-tree-commit';
  readonly hostRevision: number;
  readonly mutations: readonly {
    readonly type: string;
    readonly nodeId?: string;
    readonly value?: string;
  }[];
}

const App = () =>
  createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Integration test')),
    createElement('body', null, createElement('main', null, 'Hello from the server'))
  );

const AppWithClickHandler = ({ onClick }: { readonly onClick: (event: unknown) => void }) =>
  createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'Event integration test')),
    createElement(
      'body',
      null,
      createElement(
        'button',
        {
          type: 'button',
          onClick,
        },
        'Click me'
      )
    )
  );

const AppWithCounter = () => {
  const [count, setCount] = useState(0);

  return createElement(
    'html',
    null,
    createElement('head', null, createElement('title', null, 'State integration test')),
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

/**
 * Finds an event binding in a Host Tree snapshot.
 *
 * @param nodes The nodes to search.
 * @param propName The React event property to find.
 * @returns The binding and its node identifier, or undefined.
 */
const findEventBinding = (nodes: readonly HostNodeSnapshot[], propName: string): EventBinding | undefined => {
  for (const node of nodes) {
    if (node.type !== 'element') {
      continue;
    }

    const binding = node.events?.find((event) => event.propName === propName);

    if (binding !== undefined) {
      return {
        id: binding.id,
        nodeId: node.id,
      };
    }

    const nestedBinding = findEventBinding(node.children ?? [], propName);

    if (nestedBinding !== undefined) {
      return nestedBinding;
    }
  }

  return undefined;
};

type WebSocketListener = (event: { readonly data?: unknown; readonly code?: number; readonly reason?: string }) => void;

class InMemoryWebSocket {
  readyState = 1;
  binaryType = 'arraybuffer';
  peer: InMemoryWebSocket | undefined;
  private readonly listeners = new Map<string, Set<WebSocketListener>>();

  addEventListener(type: string, listener: WebSocketListener): void {
    const listeners = this.listeners.get(type) ?? new Set<WebSocketListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: WebSocketListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string): void {
    if (this.readyState !== 1) {
      throw new Error('Cannot send through a closed in-memory WebSocket.');
    }
    this.peer?.dispatch('message', { data });
  }

  close(): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatch('close', { code: 1000, reason: '' });
    this.peer?.closeFromPeer();
  }

  pause(): void {}
  resume(): void {}

  closeFromPeer(): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatch('close', { code: 1000, reason: '' });
  }

  dispatch(type: string, event: { readonly data?: unknown; readonly code?: number; readonly reason?: string }): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

export const createInMemoryTransportPair = (): InMemoryTransportPair => {
  const clientSocket = new InMemoryWebSocket();
  const serverSocket = new InMemoryWebSocket();
  clientSocket.peer = serverSocket;
  serverSocket.peer = clientSocket;

  const server = Effect.runSync(
    Socket.fromWebSocket(
      Effect.acquireRelease(Effect.succeed(serverSocket as never), (accepted) => Effect.sync(() => accepted.close())),
      { disableReconnects: true }
    )
  );

  return {
    client: {
      send: (data) => clientSocket.send(data),
      onMessage: (handler) => clientSocket.addEventListener('message', (event) => handler(String(event.data))),
      close: () => clientSocket.close(),
    },
    server,
  };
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

      await handler.connectSocket(bootstrap.sessionId, 'runtime-integration-client', transport.server);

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

  it('dispatches a client event to the server-side React handler', async () => {
    let resolveEvent!: (event: unknown) => void;

    const eventPromise = new Promise<unknown>((resolve) => {
      resolveEvent = resolve;
    });

    const handler = createDocumentHandler({
      App: () => createElement(AppWithClickHandler, { onClick: resolveEvent }),
    });
    const transport = createInMemoryTransportPair();

    try {
      const response = await handler.fetch(new Request('http://localhost/'));

      expect(response.status).toBe(200);

      const bootstrap = readBootstrap(await response.text());
      const binding = findEventBinding(bootstrap.hostTree.root, 'onClick');

      expect(binding).toBeDefined();

      if (binding === undefined) {
        throw new Error('The rendered Host Tree has no onClick event binding.');
      }

      await handler.connectSocket(bootstrap.sessionId, 'runtime-integration-client', transport.server);

      transport.client.send(
        JSON.stringify({
          protocolVersion: bootstrap.protocolVersion,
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
            clientX: 10,
            clientY: 20,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
            shiftKey: false,
          },
        })
      );

      await expect(eventPromise).resolves.toMatchObject({
        type: 'click',
        currentTarget: {
          nodeId: binding.nodeId,
          tagName: 'button',
        },
      });
    } finally {
      transport.client.close();
      await handler.dispose();
    }
  });

  it('publishes a Host Tree commit when a server-side event updates React state', async () => {
    const handler = createDocumentHandler({ App: AppWithCounter });
    const transport = createInMemoryTransportPair();

    try {
      const response = await handler.fetch(new Request('http://localhost/'));

      expect(response.status).toBe(200);

      const bootstrap = readBootstrap(await response.text());
      const binding = findEventBinding(bootstrap.hostTree.root, 'onClick');

      expect(binding).toBeDefined();

      if (binding === undefined) {
        throw new Error('The rendered Host Tree has no onClick event binding.');
      }

      let resolveMessage!: (data: string) => void;

      const messagePromise = new Promise<string>((resolve) => {
        resolveMessage = resolve;
      });

      transport.client.onMessage(resolveMessage);

      await handler.connectSocket(bootstrap.sessionId, 'runtime-integration-client', transport.server);

      const initialMessage = JSON.parse(await messagePromise) as {
        readonly type: string;
        readonly hostRevision: number;
      };

      expect(initialMessage).toMatchObject({
        type: 'host-tree-snapshot',
        hostRevision: 1,
      });

      let resolveCommit!: (data: string) => void;

      const commitPromise = new Promise<string>((resolve) => {
        resolveCommit = resolve;
      });

      transport.client.onMessage(resolveCommit);

      transport.client.send(
        JSON.stringify({
          protocolVersion: bootstrap.protocolVersion,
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
            clientX: 10,
            clientY: 20,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
            shiftKey: false,
          },
        })
      );

      const commit = JSON.parse(await commitPromise) as HostTreeCommitMessage;

      expect(commit.protocolVersion).toBe(bootstrap.protocolVersion);
      expect(commit.type).toBe('host-tree-commit');
      expect(commit.hostRevision).toBe(2);
      expect(commit.mutations).toContainEqual({
        type: 'update-text',
        nodeId: expect.any(String),
        value: 'Count: 1',
      });
    } finally {
      transport.client.close();
      await handler.dispose();
    }
  });
});
