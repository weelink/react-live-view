import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createBuilder } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import reactLiveView from '../src/index.js';
import { createNodeServerAdapter } from '../src/NodeServerAdapter.js';

const sourceFixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));
const testRoot = fileURLToPath(new URL('./', import.meta.url));

let fixtureRoot: string;
let outputRoot: string;

interface ManifestEntry {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly css?: readonly string[];
  readonly assets?: readonly string[];
}

interface BootstrapPayload {
  readonly sessionId: string;
}

const waitForOpen = (socket: WebSocket): Promise<void> =>
  new Promise((resolveOpen, reject) => {
    const onOpen = (): void => {
      cleanup();
      resolveOpen();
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

const waitForUpgradeRejection = (socket: WebSocket): Promise<number> =>
  new Promise((resolveStatus, reject) => {
    const onUnexpectedResponse = (_request: IncomingMessage, response: import('node:http').IncomingMessage): void => {
      cleanup();
      response.resume();
      resolveStatus(response.statusCode ?? 0);
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const cleanup = (): void => {
      socket.off('unexpected-response', onUnexpectedResponse);
      socket.off('error', onError);
    };

    socket.once('unexpected-response', onUnexpectedResponse);
    socket.once('error', onError);
  });

const waitForMessage = (socket: WebSocket): Promise<string> =>
  new Promise((resolveMessage, reject) => {
    const onMessage = (data: WebSocket.RawData): void => {
      cleanup();
      resolveMessage(data.toString());
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const onClose = (): void => {
      cleanup();
      reject(new Error('WebSocket closed before a message was received.'));
    };

    const cleanup = (): void => {
      socket.off('message', onMessage);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    socket.once('message', onMessage);
    socket.once('error', onError);
    socket.once('close', onClose);
  });

const waitForClose = (socket: WebSocket): Promise<number> =>
  new Promise((resolveClose) => {
    if (socket.readyState === WebSocket.CLOSED) {
      resolveClose(1006);
      return;
    }

    socket.once('close', (code) => resolveClose(code));
  });

describe('Node production server adapter', () => {
  beforeAll(async () => {
    fixtureRoot = await mkdtemp(join(testRoot, '.tmp-node-adapter-'));
    await cp(sourceFixtureRoot, fixtureRoot, { recursive: true });

    outputRoot = resolve(fixtureRoot, 'dist');
    await rm(outputRoot, { recursive: true, force: true });

    const builder = await createBuilder({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      plugins: [
        reactLiveView({
          entry: './AppWithClientComponents.tsx',
        }),
      ],
    });

    await builder.buildApp();
  }, 60_000);

  afterAll(async () => {
    if (fixtureRoot !== undefined) {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('serves the production document and assets and accepts browser Sessions', async () => {
    const serverEntry = resolve(outputRoot, 'server', 'AppWithClientComponents.js');
    const manifestPath = resolve(outputRoot, 'client', '.vite', 'manifest.json');
    const clientAssetsDir = resolve(outputRoot, 'client');

    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, ManifestEntry>;

    const server = createServer();

    let resolvedUserRequest: Request | undefined;

    const adapter = await createNodeServerAdapter({
      server,
      serverEntry,
      clientManifest: manifestPath,
      clientAssetsDir,
      resolveUser: (request) => {
        resolvedUserRequest = request;
        return 'node-adapter-test-user';
      },
    });

    server.on('request', (request, response) => {
      void adapter.handleRequest(request, response).then((handled) => {
        if (!handled && !response.writableEnded) {
          response.writeHead(404);
          response.end('Not Found');
        }
      });
    });

    await new Promise<void>((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolveListen();
      });
    });

    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const rejectedSocket = new WebSocket(`ws://127.0.0.1:${address.port}/__rlv/ws?sessionId=invalid`, {
      headers: {
        // Same host, but a different protocol: this is not the same origin.
        Origin: `https://127.0.0.1:${address.port}`,
      },
    });

    expect(await waitForUpgradeRejection(rejectedSocket)).toBe(403);

    let socket: WebSocket | undefined;

    try {
      const response = await fetch(baseUrl, {
        headers: {
          accept: 'text/html',
        },
      });

      expect(response.status).toBe(200);
      expect(resolvedUserRequest).toBeInstanceOf(Request);
      expect(resolvedUserRequest?.url).toBe(`${baseUrl}/`);
      expect(response.headers.get('content-type')).toContain('text/html');

      const html = await response.text();
      const document = new JSDOM(html).window.document;

      expect(document.title).toBe('Client component integration test');
      expect(document.getElementById('rlv-bootstrap')).not.toBeNull();

      const clientScript = document.querySelector<HTMLScriptElement>('script[type="module"][src]');

      expect(clientScript).not.toBeNull();

      const scriptUrl = new URL(clientScript!.src, baseUrl);

      expect(scriptUrl.pathname).toMatch(/^\/assets\/.+\.js$/);

      const bootstrapElement = document.getElementById('rlv-bootstrap');

      expect(bootstrapElement?.textContent).toBeTruthy();

      const bootstrap = JSON.parse(bootstrapElement!.textContent!) as BootstrapPayload;

      expect(bootstrap.sessionId).toBeTruthy();

      const generatedFiles = new Set<string>();

      for (const entry of Object.values(manifest)) {
        generatedFiles.add(entry.file);

        for (const stylesheet of entry.css ?? []) {
          generatedFiles.add(stylesheet);
        }

        for (const asset of entry.assets ?? []) {
          generatedFiles.add(asset);
        }
      }

      expect(generatedFiles.size).toBeGreaterThan(0);

      for (const file of generatedFiles) {
        const assetResponse = await fetch(new URL(`/${file}`, baseUrl));

        expect(assetResponse.status, `Expected generated asset "${file}" to be served.`).toBe(200);
      }

      const connectedSocket = new WebSocket(
        `ws://127.0.0.1:${address.port}/__rlv/ws?sessionId=${encodeURIComponent(bootstrap.sessionId)}`
      );
      socket = connectedSocket;

      const snapshotPromise = waitForMessage(connectedSocket);

      await waitForOpen(connectedSocket);

      const snapshot = JSON.parse(await snapshotPromise) as {
        readonly type: string;
      };

      expect(snapshot.type).toBe('host-tree-snapshot');

      const socketClosePromise = waitForClose(connectedSocket);
      const firstDispose = adapter.dispose();
      const secondDispose = adapter.dispose();

      expect(secondDispose).toBe(firstDispose);

      const [closeCode] = await Promise.all([socketClosePromise, firstDispose]);

      expect(closeCode).toBe(1001);
      expect(connectedSocket.readyState).toBe(WebSocket.CLOSED);

      // Disposing the adapter must not close the host application's HTTP server.
      expect(server.listening).toBe(true);

      // The adapter no longer handles requests, leaving them to the host server.
      const responseAfterDispose = await fetch(baseUrl, {
        headers: {
          accept: 'text/html',
        },
      });

      expect(responseAfterDispose.status).toBe(404);
    } finally {
      socket?.terminate();

      await adapter.dispose();

      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => {
          if (error !== undefined) {
            reject(error);
          } else {
            resolveClose();
          }
        });
      });
    }
  }, 30_000);
});
