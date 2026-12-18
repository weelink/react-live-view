import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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
const clientComponentsFile = resolve(fixtureRoot, 'ClientComponents.tsx');

describe('React Live View client components in Chromium', () => {
  beforeAll(async () => {
    browser = await chromium.launch();

    server = await createIsolatedViteTestServer({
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

      const button = counter.getByRole('button', { name: /^Counter:/ });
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

      // The form handler comes from a client-only hook module. It receives a
      // real browser React event, so preventDefault keeps the document in place.
      const initialUrl = page.url();
      await counter.getByLabel('Client message').fill('hello from the browser');
      await counter.getByRole('button', { name: 'Send client message' }).click();
      await counter.getByText('Submitted in browser: hello from the browser').waitFor({ state: 'visible' });
      expect(page.url()).toBe(initialUrl);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('refreshes a client component in the browser while preserving its local state', async () => {
    const page = await browser.newPage();

    page.on('console', (message) => {
      console.log(`[browser:${message.type()}] ${message.text()}`);
    });

    page.on('pageerror', (error) => {
      console.error('[browser:pageerror]', error);
    });

    page.on('requestfailed', (request) => {
      console.error('[browser:requestfailed]', request.url(), request.failure()?.errorText);
    });

    page.on('websocket', (socket) => {
      console.log('[browser:websocket]', socket.url());

      socket.on('framereceived', (event) => {
        console.log('[browser:ws-received]', event.payload);
      });
    });

    const pageErrors: Error[] = [];
    let pageLoadCount = 0;

    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    page.on('load', () => {
      pageLoadCount += 1;
    });

    const originalSource = await readFile(clientComponentsFile, 'utf8');
    const updatedSource = originalSource.replace(
      'data-client-marker={clientMarker}',
      "data-client-marker={clientMarker + '-updated'}"
    );

    expect(updatedSource).not.toBe(originalSource);

    try {
      const response = await page.goto(baseUrl, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.status()).toBe(200);

      const originalCounter = page.locator('section[data-client-marker="loaded-in-browser"]');
      await originalCounter.waitFor({ state: 'visible' });

      const button = originalCounter.getByRole('button', { name: /^Counter:/ });
      await button.click();

      await page.waitForFunction(() => {
        const button = document.querySelector('section[data-client-marker="loaded-in-browser"] button');

        return button?.textContent === 'Counter: 8';
      });

      expect(pageLoadCount).toBe(1);

      await writeFile(clientComponentsFile, updatedSource, 'utf8');

      const updatedCounter = page.locator('section[data-client-marker="loaded-in-browser-updated"]');
      await updatedCounter.waitFor({ state: 'visible', timeout: 15_000 });

      await page.waitForFunction(() => {
        const button = document.querySelector('section[data-client-marker="loaded-in-browser-updated"] button');

        return button?.textContent === 'Counter: 8';
      });

      expect(await updatedCounter.getByRole('button', { name: /^Counter:/ }).textContent()).toBe('Counter: 8');
      expect(pageLoadCount).toBe(1);
      expect(pageErrors).toEqual([]);
    } finally {
      await writeFile(clientComponentsFile, originalSource, 'utf8');
      await page.close();
    }
  }, 30_000);
});
