import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright';
import { type Plugin, type ViteDevServer } from 'vite';
import { createIsolatedViteTestServer } from './createIsolatedViteTestServer.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import reactLiveView from '../src/index.js';

interface BootstrapPayload {
  readonly sessionId: string;
}

let browser: Browser;
let server: ViteDevServer;
let baseUrl: string;
let duplicatedDocumentHtml: string | undefined;

const fixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));

const duplicateDocumentPlugin = (): Plugin => ({
  name: 'react-live-view-duplicate-document-test',
  enforce: 'post',
  configureServer(viteServer) {
    // Let Vite and React Live View pass the synthetic duplicate route through
    // their document handlers. The post middleware below then serves the
    // exact previously-rendered bootstrap document on the same origin.
    viteServer.middlewares.use((request, _response, next) => {
      if (request.url === '/__duplicate') {
        request.headers.accept = 'text/plain';
      }

      next();
    });

    return () => {
      viteServer.middlewares.use((request, response, next) => {
        if (request.url !== '/__duplicate') {
          next();
          return;
        }

        if (duplicatedDocumentHtml === undefined) {
          response.writeHead(404);
          response.end('No document has been captured for duplication.');
          return;
        }

        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
        });
        response.end(duplicatedDocumentHtml);
      });
    };
  },
});

const readBootstrap = (html: string): BootstrapPayload => {
  const match = html.match(/<script id="rlv-bootstrap" type="application\/json">([\s\S]*?)<\/script>/);

  if (match === null) {
    throw new Error('The rendered document has no Live View bootstrap payload.');
  }

  return JSON.parse(match[1]!) as BootstrapPayload;
};

const waitForCounter = async (page: Page, expected: number): Promise<void> => {
  await page.waitForFunction(
    (count) => document.querySelector('button')?.textContent?.trim() === `Count: ${count}`,
    expected
  );
};

describe('React Live View duplicated browser tabs in Chromium', () => {
  beforeAll(async () => {
    browser = await chromium.launch();

    server = await createIsolatedViteTestServer({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      // This isolated browser test does not need dependency pre-bundling.
      // Disabling discovery avoids stale optimizer URLs (504 Outdated Optimize Dep)
      // when the test server is created and torn down alongside other Vite tests.
      optimizeDeps: {
        noDiscovery: true,
        // Keep the browser runtime's CommonJS packages pre-bundled for ESM interop.
        include: ['react', 'react-dom/client', 'react-refresh/runtime'],
      },
      plugins: [
        duplicateDocumentPlugin(),
        reactLiveView({
          entry: './App.tsx',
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

    baseUrl = `http://127.0.0.1:${address.port}`;
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  }, 30_000);

  it('creates an independent Session for a duplicated document without disconnecting the original tab', async () => {
    const context = await browser.newContext();
    const firstPage = await context.newPage();
    const secondPage = await context.newPage();
    const firstSocketUrls: string[] = [];
    const secondSocketUrls: string[] = [];
    const firstPageErrors: Error[] = [];
    const secondPageErrors: Error[] = [];
    const firstConsoleMessages: string[] = [];
    const firstSocketErrors: string[] = [];
    const firstSocketFrames: string[] = [];
    const secondConsoleMessages: string[] = [];
    const secondSocketErrors: string[] = [];
    const secondSocketFrames: string[] = [];
    let firstSnapshotReceived = false;
    let secondSnapshotReceived = false;
    let firstSocketCloseCount = 0;
    let secondSocketCloseCount = 0;

    firstPage.on('pageerror', (error) => firstPageErrors.push(error));
    firstPage.on('console', (message) => firstConsoleMessages.push(`${message.type()}: ${message.text()}`));
    secondPage.on('pageerror', (error) => secondPageErrors.push(error));
    secondPage.on('console', (message) => secondConsoleMessages.push(`${message.type()}: ${message.text()}`));

    firstPage.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/__rlv/ws') {
        return;
      }

      firstSocketUrls.push(socket.url());
      socket.on('close', () => {
        firstSocketCloseCount += 1;
      });
      socket.on('socketerror', (error) => {
        firstSocketErrors.push(String(error));
      });
      socket.on('framereceived', (frame) => {
        const payload = String(frame.payload);
        firstSocketFrames.push(payload);
        try {
          const message = JSON.parse(payload) as { readonly type?: string };
          if (message.type === 'host-tree-snapshot') {
            firstSnapshotReceived = true;
          }
        } catch {
          // Other protocol frames are irrelevant to this test.
        }
      });
    });

    secondPage.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/__rlv/ws') {
        return;
      }

      secondSocketUrls.push(socket.url());
      socket.on('close', () => {
        secondSocketCloseCount += 1;
      });
      socket.on('socketerror', (error) => {
        secondSocketErrors.push(String(error));
      });
      socket.on('framereceived', (frame) => {
        const payload = String(frame.payload);
        secondSocketFrames.push(payload);

        try {
          const message = JSON.parse(payload) as { readonly type?: string };
          if (message.type === 'host-tree-snapshot') {
            secondSnapshotReceived = true;
          }
        } catch {
          // Other protocol frames are irrelevant to this test.
        }
      });
    });

    try {
      const firstResponse = await firstPage.goto(baseUrl, {
        waitUntil: 'domcontentloaded',
      });

      expect(firstResponse?.status()).toBe(200);

      await firstPage.getByRole('button').waitFor({ state: 'visible' });
      await firstPage.waitForFunction(() => document.querySelector('button')?.textContent?.trim() === 'Count: 0');
      try {
        await vi.waitFor(() => expect(firstSnapshotReceived).toBe(true), { timeout: 10_000 });
      } catch (error) {
        throw new Error(
          [
            'The original browser runtime did not receive a Host Tree snapshot.',
            `WebSocket URLs: ${JSON.stringify(firstSocketUrls)}`,
            `Received frames: ${JSON.stringify(firstSocketFrames)}`,
            `Socket errors: ${JSON.stringify(firstSocketErrors)}`,
            `Socket close count: ${firstSocketCloseCount}`,
            `Browser console: ${JSON.stringify(firstConsoleMessages)}`,
            `Page errors: ${JSON.stringify(firstPageErrors.map((pageError) => pageError.message))}`,
          ].join('\\n'),
          { cause: error }
        );
      }

      // Capture the document the first Window actually bootstrapped. This is
      // the browser-visible document state that a duplicated tab must clone.
      duplicatedDocumentHtml = await firstPage.locator('html').evaluate((element) => `<!DOCTYPE html>${element.outerHTML}`);
      const bootstrap = readBootstrap(duplicatedDocumentHtml);

      await firstPage.getByRole('button').click();
      await waitForCounter(firstPage, 1);
      await firstPage.getByRole('button').click();
      await waitForCounter(firstPage, 2);

      const secondResponse = await secondPage.goto(`${baseUrl}/__duplicate`, {
        waitUntil: 'domcontentloaded',
      });

      expect(secondResponse?.status()).toBe(200);
      await secondPage.getByRole('button').waitFor({ state: 'visible' });
      await secondPage.waitForFunction(() => document.querySelector('button')?.textContent?.trim() === 'Count: 0');
      await vi.waitFor(() => expect(firstSocketUrls.length).toBe(1), { timeout: 10_000 });
      await vi.waitFor(() => expect(secondSocketUrls.length).toBe(1), { timeout: 10_000 });

      try {
        await vi.waitFor(() => expect(secondSnapshotReceived).toBe(true), { timeout: 10_000 });
      } catch (error) {
        throw new Error(
          [
            'The duplicated browser runtime did not receive a Host Tree snapshot.',
            `WebSocket URLs: ${JSON.stringify(secondSocketUrls)}`,
            `Received frames: ${JSON.stringify(secondSocketFrames)}`,
            `Socket errors: ${JSON.stringify(secondSocketErrors)}`,
            `Socket close count: ${secondSocketCloseCount}`,
            `Browser console: ${JSON.stringify(secondConsoleMessages)}`,
            `Page errors: ${JSON.stringify(secondPageErrors.map((pageError) => pageError.message))}`,
          ].join('\\n'),
          { cause: error }
        );
      }

      const firstUrl = new URL(firstSocketUrls[0]!);
      const secondUrl = new URL(secondSocketUrls[0]!);
      const firstPageBootstrap = JSON.parse((await firstPage.locator('#rlv-bootstrap').textContent())!) as BootstrapPayload;
      const secondPageBootstrap = JSON.parse((await secondPage.locator('#rlv-bootstrap').textContent())!) as BootstrapPayload;

      expect(firstPageBootstrap.sessionId).toBe(bootstrap.sessionId);
      expect(secondPageBootstrap.sessionId).toBe(bootstrap.sessionId);
      expect(
        firstUrl.searchParams.get('sessionId'),
        JSON.stringify({ bootstrap, firstPageBootstrap, secondPageBootstrap, firstSocketUrls, secondSocketUrls })
      ).toBe(bootstrap.sessionId);
      expect(secondUrl.searchParams.get('sessionId')).toBe(bootstrap.sessionId);
      expect(firstUrl.searchParams.get('clientId')).toBeTruthy();
      expect(secondUrl.searchParams.get('clientId')).toBeTruthy();
      expect(firstUrl.searchParams.get('clientId')).not.toBe(secondUrl.searchParams.get('clientId'));

      // The first tab remains connected and retains its state. The duplicated
      // tab starts with its own server-side React root and independent state.
      expect(firstSocketCloseCount).toBe(0);
      await secondPage.getByRole('button').click();
      await waitForCounter(secondPage, 1);
      await waitForCounter(firstPage, 2);

      await firstPage.getByRole('button').click();
      await waitForCounter(firstPage, 3);
      await waitForCounter(secondPage, 1);

      expect(firstSocketCloseCount).toBe(0);
      expect(firstPageErrors).toEqual([]);
      expect(secondPageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);
});
