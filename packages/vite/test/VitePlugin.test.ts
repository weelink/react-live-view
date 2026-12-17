import { readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import reactLiveView from '../src/index.js';

interface HostEventSnapshot {
  readonly id: string;
  readonly propName: string;
}

interface HostElementSnapshot {
  readonly type: 'element';
  readonly id: string;
  readonly tagName: string;
  readonly children: readonly HostNodeSnapshot[];
  readonly events: readonly HostEventSnapshot[];
}

type HostNodeSnapshot =
  | HostElementSnapshot
  | {
      readonly type: 'text';
    };

interface HostTreeSnapshot {
  readonly root: readonly HostNodeSnapshot[];
}

interface BootstrapPayload {
  readonly protocolVersion: number;
  readonly sessionId: string;
  readonly hostTree: HostTreeSnapshot;
}

let server: ViteDevServer;
let serverClosed = false;
let baseUrl: string;
let webSocketBaseUrl: string;
let originalAppSource: string;
let originalLabelSource: string;
let resolvedUserRequests: Request[] = [];

const fixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));
const fixtureAppPath = fileURLToPath(new URL('./fixtures/basic/App.tsx', import.meta.url));
const fixtureLabelPath = fileURLToPath(new URL('./fixtures/basic/label.ts', import.meta.url));

/**
 * Finds an element node with the requested tag name.
 *
 * @param nodes Host Tree nodes to search.
 * @param tagName HTML tag name.
 * @returns The matching element, or undefined.
 */
const findElement = (nodes: readonly HostNodeSnapshot[], tagName: string): HostElementSnapshot | undefined => {
  for (const node of nodes) {
    if (node.type !== 'element') {
      continue;
    }

    if (node.tagName === tagName) {
      return node;
    }

    const nested = findElement(node.children, tagName);

    if (nested !== undefined) {
      return nested;
    }
  }

  return undefined;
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
 * Waits for a WebSocket connection to open.
 *
 * @param socket The WebSocket client.
 */
const waitForOpen = (socket: WebSocket): Promise<void> =>
  new Promise((resolve, reject) => {
    const onOpen = (): void => {
      cleanup();
      resolve();
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const cleanup = (): void => {
      socket.off('open', onOpen);
      socket.off('error', onError);
    };

    socket.once('open', onOpen);
    socket.once('error', onError);
  });

/**
 * Waits for the next text WebSocket message.
 *
 * @param socket The WebSocket client.
 * @returns The received message as text.
 */
const waitForMessage = (socket: WebSocket): Promise<string> =>
  new Promise((resolve, reject) => {
    const onMessage = (data: WebSocket.RawData): void => {
      cleanup();
      resolve(data.toString());
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const cleanup = (): void => {
      socket.off('message', onMessage);
      socket.off('error', onError);
    };

    socket.once('message', onMessage);
    socket.once('error', onError);
  });

const waitForMessageContaining = (socket: WebSocket, fragment: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for a WebSocket message containing "${fragment}".`));
    }, 15_000);

    const onMessage = (data: WebSocket.RawData): void => {
      const message = data.toString();

      if (message.includes(fragment)) {
        cleanup();
        resolve(message);
      }
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const onClose = (): void => {
      cleanup();
      reject(new Error('WebSocket closed before the expected message was received.'));
    };

    const cleanup = (): void => {
      clearTimeout(timeout);
      socket.off('message', onMessage);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    socket.on('message', onMessage);
    socket.once('error', onError);
    socket.once('close', onClose);
  });

describe('React Live View Vite plugin', () => {
  beforeAll(async () => {
    const diskSource = await readFile(fixtureAppPath, 'utf8');
    originalLabelSource = await readFile(fixtureLabelPath, 'utf8');

    // Normalize a fixture left behind by an interrupted previous test run.
    originalAppSource = diskSource.replace(
      '<title>React Live View HMR test</title>',
      '<title>React Live View integration test</title>'
    );

    if (diskSource !== originalAppSource) {
      await writeFile(fixtureAppPath, originalAppSource, 'utf8');
    }

    server = await createServer({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      plugins: [
        reactLiveView({
          entry: './App.tsx',
          resolveUser: (request) => {
            resolvedUserRequests.push(request);
            return 'vite-test-user';
          },
        }),
      ],
      server: {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      },
    });

    await server.listen();

    const address = server.httpServer?.address();

    if (address === null || address === undefined || typeof address === 'string') {
      throw new Error('The Vite test server did not expose a TCP address.');
    }

    const { port } = address as AddressInfo;

    baseUrl = `http://127.0.0.1:${port}`;
    webSocketBaseUrl = `ws://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    if (!serverClosed) {
      await server?.close();
      serverClosed = true;
    }

    // Restore the fixture after the Vite watcher has stopped.
    if (originalAppSource !== undefined) {
      await writeFile(fixtureAppPath, originalAppSource, 'utf8');
    }

    if (originalLabelSource !== undefined) {
      await writeFile(fixtureLabelPath, originalLabelSource, 'utf8');
    }
  }, 30_000);

  it('renders application routes and injects the browser client', async () => {
    resolvedUserRequests = [];

    const response = await fetch(`${baseUrl}/users/jane.doe`, {
      headers: {
        accept: 'text/html',
      },
    });

    expect(response.status).toBe(200);
    expect(resolvedUserRequests).toHaveLength(1);
    expect(resolvedUserRequests[0]).toBeInstanceOf(Request);
    expect(resolvedUserRequests[0]?.url).toContain('/users/jane.doe');
    expect(response.headers.get('content-type')).toContain('text/html');

    const html = await response.text();
    const document = new JSDOM(html).window.document;

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('React Live View integration test');
    expect(document.querySelector('button')?.textContent).toBe('Count: 0');

    const bootstrapElement = document.getElementById('rlv-bootstrap');

    expect(bootstrapElement).not.toBeNull();

    const clientScript = document.querySelector(
      'script[type="module"][src*="virtual:react-live-view/client"]'
    ) as HTMLScriptElement | null;

    expect(clientScript).not.toBeNull();

    const clientModuleUrl = new URL(clientScript?.getAttribute('src') ?? '', baseUrl);

    const clientModuleResponse = await fetch(clientModuleUrl, {
      headers: {
        accept: 'text/javascript',
      },
    });

    expect(clientModuleResponse.status).toBe(200);

    const clientModule = await clientModuleResponse.text();

    expect(clientModule).toContain('startBrowserSession');
    expect(clientModule).toMatch(/import\(["'][^"']*client\.js["']\)/);
  }, 20_000);

  it('leaves public assets and Vite modules to Vite', async () => {
    const assetResponse = await fetch(`${baseUrl}/asset.txt`, {
      headers: {
        accept: '*/*',
      },
    });

    expect(assetResponse.status).toBe(200);
    expect(await assetResponse.text()).toContain('This is a Vite public asset.');

    const sourceResponse = await fetch(`${baseUrl}/src/value.ts`, {
      headers: {
        accept: 'text/javascript',
      },
    });

    expect(sourceResponse.status).toBe(200);

    const sourceModule = await sourceResponse.text();

    expect(sourceModule).toContain('value = 42');

    const viteClientResponse = await fetch(`${baseUrl}/@vite/client`, {
      headers: {
        accept: 'text/javascript',
      },
    });

    expect(viteClientResponse.status).toBe(200);

    const viteClientModule = await viteClientResponse.text();

    expect(viteClientModule).toContain('createHotContext');
  }, 20_000);

  it('connects a browser WebSocket and dispatches events to the Session', async () => {
    const documentResponse = await fetch(`${baseUrl}/`, {
      headers: {
        accept: 'text/html',
      },
    });

    expect(documentResponse.status).toBe(200);

    const bootstrap = readBootstrap(await documentResponse.text());
    const button = findElement(bootstrap.hostTree.root, 'button');

    expect(button).toBeDefined();

    const clickBinding = button?.events.find((event) => event.propName === 'onClick');

    expect(clickBinding).toBeDefined();

    const socket = new WebSocket(`${webSocketBaseUrl}/__rlv/ws?sessionId=${encodeURIComponent(bootstrap.sessionId)}`);

    try {
      // Register the message listener before opening the connection so the
      // initial Session snapshot cannot be missed.
      const snapshotPromise = waitForMessage(socket);

      await waitForOpen(socket);

      const snapshotMessage = JSON.parse(await snapshotPromise) as {
        readonly type: string;
        readonly hostRevision: number;
      };

      expect(snapshotMessage.type).toBe('host-tree-snapshot');

      const commitPromise = waitForMessage(socket);

      socket.send(
        JSON.stringify({
          protocolVersion: 1,
          type: 'client-event',
          bindingId: clickBinding?.id,
          event: {
            type: 'click',
            target: {
              nodeId: button?.id,
              tagName: 'button',
            },
            currentTarget: {
              nodeId: button?.id,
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

      const commit = JSON.parse(await commitPromise) as {
        readonly type: string;
        readonly hostRevision: number;
        readonly mutations: readonly {
          readonly type: string;
          readonly value?: string;
        }[];
      };

      expect(commit.type).toBe('host-tree-commit');
      expect(commit.hostRevision).toBeGreaterThan(snapshotMessage.hostRevision);

      expect(commit.mutations.some((mutation) => mutation.type === 'update-text' && mutation.value === '1')).toBe(true);
    } finally {
      socket.terminate();
    }
  }, 20_000);

  it('rejects WebSocket messages larger than the configured payload limit', async () => {
    const documentResponse = await fetch(`${baseUrl}/`, {
      headers: { accept: 'text/html' },
    });
    const bootstrap = readBootstrap(await documentResponse.text());
    const socket = new WebSocket(
      `${webSocketBaseUrl}/__rlv/ws?sessionId=${encodeURIComponent(bootstrap.sessionId)}`
    );

    try {
      const snapshotPromise = waitForMessage(socket);
      await waitForOpen(socket);
      expect(JSON.parse(await snapshotPromise)).toMatchObject({ type: 'host-tree-snapshot' });

      const closed = new Promise<number>((resolve) => {
        socket.once('close', (code) => resolve(code));
      });

      socket.send('x'.repeat(1_048_577));

      await expect(closed).resolves.toBe(1009);
    } finally {
      socket.terminate();
    }
  }, 20_000);

  it('preserves browser Sessions and component state during React Fast Refresh', async () => {
    const hotSend = vi.spyOn(server.hot, 'send');

    const updatedSource = originalAppSource.replace(
      '<title>React Live View integration test</title>',
      '<title>React Live View HMR test</title>'
    );

    expect(updatedSource).not.toBe(originalAppSource);

    const normalizedFixtureAppPath = fixtureAppPath.replaceAll('\\', '/');
    const ssrModules = server.environments.ssr.moduleGraph.getModulesByFile(normalizedFixtureAppPath);

    expect(ssrModules?.size ?? 0).toBeGreaterThan(0);

    const documentResponse = await fetch(`${baseUrl}/`, {
      headers: {
        accept: 'text/html',
      },
    });

    expect(documentResponse.status).toBe(200);

    const bootstrap = readBootstrap(await documentResponse.text());
    const button = findElement(bootstrap.hostTree.root, 'button');

    expect(button).toBeDefined();

    const clickBinding = button?.events.find((event) => event.propName === 'onClick');

    expect(clickBinding).toBeDefined();

    const socket = new WebSocket(`${webSocketBaseUrl}/__rlv/ws?sessionId=${encodeURIComponent(bootstrap.sessionId)}`);

    const click = (): void => {
      socket.send(
        JSON.stringify({
          protocolVersion: 1,
          type: 'client-event',
          bindingId: clickBinding?.id,
          event: {
            type: 'click',
            target: {
              nodeId: button?.id,
              tagName: 'button',
            },
            currentTarget: {
              nodeId: button?.id,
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
    };

    try {
      const snapshotPromise = waitForMessage(socket);

      await waitForOpen(socket);

      const snapshot = JSON.parse(await snapshotPromise) as {
        readonly type: string;
      };

      expect(snapshot.type).toBe('host-tree-snapshot');

      const firstCommitPromise = waitForMessage(socket);
      click();

      const firstCommit = JSON.parse(await firstCommitPromise) as {
        readonly type: string;
        readonly mutations: readonly {
          readonly type: string;
          readonly value?: string;
        }[];
      };

      expect(firstCommit.type).toBe('host-tree-commit');
      expect(firstCommit.mutations.some((mutation) => mutation.type === 'update-text' && mutation.value === '1')).toBe(
        true
      );

      const refreshCommitPromise = waitForMessageContaining(socket, 'React Live View HMR test');

      const fileChangePromise = new Promise<void>((resolve) => {
        const onChange = (file: string): void => {
          if (file.replaceAll('\\', '/') === normalizedFixtureAppPath) {
            server.watcher.off('change', onChange);
            resolve();
          }
        };

        server.watcher.on('change', onChange);
      });

      await writeFile(fixtureAppPath, updatedSource, 'utf8');

      await Promise.race([
        fileChangePromise,
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Vite watcher did not report the App.tsx change.')), 10_000);
        }),
      ]);

      const refreshCommit = JSON.parse(await refreshCommitPromise) as {
        readonly type: string;
      };

      expect(refreshCommit.type).toBe('host-tree-commit');
      expect(socket.readyState).toBe(WebSocket.OPEN);

      const hasFullReload = (payload: unknown): boolean =>
        typeof payload === 'object' && payload !== null && 'type' in payload && payload.type === 'full-reload';

      expect(hotSend.mock.calls.some(([payload]) => hasFullReload(payload))).toBe(false);

      // The original event binding must still work, and the component's
      // useState value must continue from 1 rather than resetting to 0.
      const secondCommitPromise = waitForMessage(socket);
      click();

      const secondCommit = JSON.parse(await secondCommitPromise) as {
        readonly type: string;
        readonly mutations: readonly {
          readonly type: string;
          readonly value?: string;
        }[];
      };

      expect(secondCommit.type).toBe('host-tree-commit');
      expect(secondCommit.mutations.some((mutation) => mutation.type === 'update-text' && mutation.value === '2')).toBe(
        true
      );

      const newDocumentResponse = await fetch(`${baseUrl}/`, {
        headers: {
          accept: 'text/html',
        },
      });

      expect(newDocumentResponse.status).toBe(200);

      const newDocument = new JSDOM(await newDocumentResponse.text()).window.document;

      expect(newDocument.title).toBe('React Live View HMR test');
    } finally {
      socket.terminate();
      hotSend.mockRestore();
    }
  }, 30_000);

  it('awaits graceful WebSocket shutdown when the development server closes', async () => {
    const documentResponse = await fetch(`${baseUrl}/`, {
      headers: { accept: 'text/html' },
    });
    const bootstrap = readBootstrap(await documentResponse.text());
    const socket = new WebSocket(
      `${webSocketBaseUrl}/__rlv/ws?sessionId=${encodeURIComponent(bootstrap.sessionId)}`
    );

    try {
      const snapshotPromise = waitForMessage(socket);
      await waitForOpen(socket);
      expect(JSON.parse(await snapshotPromise)).toMatchObject({ type: 'host-tree-snapshot' });

      const closed = new Promise<number>((resolveClose, reject) => {
        socket.once('close', (code) => resolveClose(code));
        socket.once('error', reject);
      });

      await server.close();
      serverClosed = true;

      expect(socket.readyState).toBe(WebSocket.CLOSED);
      await expect(closed).resolves.toBe(1001);
    } finally {
      socket.terminate();
    }
  }, 30_000);

  it('falls back to a full reload when the application has no React Refresh instrumentation', async () => {
    const fallbackAppPath = fileURLToPath(new URL('./fixtures/basic/AppWithoutRefresh.ts', import.meta.url));
    const originalSource = await readFile(fallbackAppPath, 'utf8');
    const updatedSource = originalSource.replaceAll('Fallback baseline', 'Fallback updated');

    expect(updatedSource).not.toBe(originalSource);

    const fallbackServer = await createServer({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      plugins: [
        reactLiveView({
          entry: './AppWithoutRefresh.ts',
        }),
      ],
      server: {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      },
    });

    await fallbackServer.listen();

    const hotSend = vi.spyOn(fallbackServer.hot, 'send');

    const hasFullReload = (payload: unknown): boolean =>
      typeof payload === 'object' && payload !== null && 'type' in payload && payload.type === 'full-reload';

    try {
      const normalizedPath = fallbackAppPath.replaceAll('\\', '/');
      const ssrModules = fallbackServer.environments.ssr.moduleGraph.getModulesByFile(normalizedPath);

      expect(ssrModules?.size ?? 0).toBeGreaterThan(0);

      await writeFile(fallbackAppPath, updatedSource, 'utf8');

      await vi.waitFor(
        () => {
          expect(hotSend.mock.calls.some(([payload]) => hasFullReload(payload))).toBe(true);
        },
        { timeout: 10_000 }
      );
    } finally {
      hotSend.mockRestore();
      await fallbackServer.close();
      await writeFile(fallbackAppPath, originalSource, 'utf8');
    }
  }, 30_000);
});
