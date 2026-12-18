import { fileURLToPath } from 'node:url';
import { type Browser, chromium } from 'playwright';
import type { ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import reactLiveView from '../src/index.js';
import { createIsolatedViteTestServer } from './createIsolatedViteTestServer.js';

let browser: Browser;
let server: ViteDevServer;
let baseUrl: string;

const fixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));

describe('Client Component server capabilities in Chromium', () => {
  beforeAll(async () => {
    browser = await chromium.launch();

    server = await createIsolatedViteTestServer({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      plugins: [
        reactLiveView({
          entry: './AppWithServerCalls.tsx',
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

  it('calls an explicitly granted async server capability and receives its result', async () => {
    const page = await browser.newPage();
    const pageErrors: Error[] = [];

    page.on('pageerror', (error) => pageErrors.push(error));

    try {
      const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      expect(response?.status()).toBe(200);

      const initialUrl = page.url();

      await page.getByLabel('Message to save').fill('hello from client');
      await page.getByRole('button', { name: 'Save message' }).click();

      await page.waitForFunction(
        () => document.querySelector('[data-testid="server-call-result"]')?.textContent === 'message-1'
      );
      await page.waitForFunction(
        () => document.querySelector('[data-testid="saved-message"]')?.textContent === 'hello from client'
      );

      expect(page.url()).toBe(initialUrl);
      expect(await page.getByTestId('server-call-result').textContent()).toBe('message-1');
      expect(await page.getByTestId('saved-message').textContent()).toBe('hello from client');
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});
