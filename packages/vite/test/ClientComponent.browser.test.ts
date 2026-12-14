import { fileURLToPath } from 'node:url';
import { type Browser, chromium } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import reactLiveView from '../src/index.js';

let browser: Browser;
let server: ViteDevServer;
let baseUrl: string;

const fixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));

describe('React Live View client components in Chromium', () => {
  beforeAll(async () => {
    browser = await chromium.launch();

    server = await createServer({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      plugins: [
        reactLiveView({
          entry: './AppWithClientComponents.tsx',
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

  it('loads, renders and interacts with client components while preserving server-rendered children', async () => {
    const page = await browser.newPage();
    const pageErrors: Error[] = [];

    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    try {
      const response = await page.goto(baseUrl, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.status()).toBe(200);

      const counter = page.locator('section[data-client-marker="loaded-in-browser"]');
      await counter.waitFor({ state: 'visible' });

      const badge = page.getByText('Named export');
      await badge.waitFor({ state: 'visible' });

      const button = counter.getByRole('button');
      await button.waitFor({ state: 'visible' });
      expect(await button.textContent()).toBe('Counter: 7');

      const serverRenderedChild = counter.locator('strong');
      await serverRenderedChild.waitFor({ state: 'visible' });
      expect(await serverRenderedChild.textContent()).toBe('Server-rendered slot');

      await button.click();

      await page.waitForFunction(() => {
        const button = document.querySelector('section[data-client-marker="loaded-in-browser"] button');

        return button?.textContent === 'Counter: 8';
      });

      expect(await button.textContent()).toBe('Counter: 8');
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});
