import { fileURLToPath } from 'node:url';
import { type Browser, chromium } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let browser: Browser;
let server: ViteDevServer;
let baseUrl: string;

const demoRoot = fileURLToPath(new URL('../../../examples/demo/', import.meta.url));

describe('React Live View demo in Chromium', () => {
  beforeAll(async () => {
    browser = await chromium.launch();

    server = await createServer({
      root: demoRoot,
      logLevel: 'silent',
      server: {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      },
    });

    await server.listen();

    const address = server.httpServer?.address();

    if (address === null || address === undefined || typeof address === 'string') {
      throw new Error('The demo Vite server did not expose a TCP address.');
    }

    baseUrl = `http://127.0.0.1:${address.port}`;
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  }, 30_000);

  it('demonstrates independent browser state, shared user state, and shared application chat', async () => {
    const firstTab = await browser.newPage();
    const secondTab = await browser.newPage();
    const pageErrors: Error[] = [];

    firstTab.on('pageerror', (error) => {
      pageErrors.push(error);
      console.error('[demo:first-tab]', error.stack ?? error.message);
    });
    secondTab.on('pageerror', (error) => {
      pageErrors.push(error);
      console.error('[demo:second-tab]', error.stack ?? error.message);
    });

    try {
      const firstResponse = await firstTab.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      expect(firstResponse?.status()).toBe(200);

      const firstWorkspace = firstTab.locator('button[aria-pressed]').filter({ hasText: 'Inbox' });
      await firstWorkspace.waitFor({ state: 'visible' });

      const firstTimezone = firstTab.locator('#timezone');
      await firstTimezone.waitFor({ state: 'visible' });
      await firstTab.locator('head link[href="/src/styles.css"]').waitFor({ state: 'attached' });

      const secondResponse = await secondTab.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      expect(secondResponse?.status()).toBe(200);

      const secondWorkspace = secondTab.locator('button[aria-pressed]').filter({ hasText: 'Inbox' });
      await secondWorkspace.waitFor({ state: 'visible' });

      const secondTimezone = secondTab.locator('#timezone');
      await secondTimezone.waitFor({ state: 'visible' });

      // Browser scope: changing one Session's workspace must not affect the other tab.
      await firstTab.getByRole('button', { name: 'Projects' }).click();
      await firstTab.waitForFunction(() => {
        const button = [...document.querySelectorAll('button[aria-pressed]')].find((item) =>
          item.textContent?.includes('Projects')
        );
        return button?.getAttribute('aria-pressed') === 'true';
      });
      expect(await secondTab.getByRole('button', { name: 'Inbox' }).getAttribute('aria-pressed')).toBe('true');

      // User scope: both demo tabs resolve to the same trusted demo identity.
      await firstTimezone.selectOption('Asia/Tokyo');
      await secondTab.waitForFunction(() => {
        const selector = document.querySelector<HTMLSelectElement>('#timezone');
        return selector?.value === 'Asia/Tokyo';
      });

      // Controlled Controller field: RHF keeps the selection in sync.
      const messageKind = firstTab.locator('#chat-kind');
      await messageKind.selectOption('question');
      expect(await messageKind.inputValue()).toBe('question');

      // Native, uncontrolled register field: the value lives in the textarea's DOM node.
      const messageInput = firstTab.locator('#chat-body');
      const sendButton = firstTab.getByRole('button', { name: 'Send message' });

      await sendButton.click();
      await firstTab.getByText('Write a message before sending.').waitFor({ state: 'visible' });
      await firstTab.waitForFunction(() => (document.activeElement as HTMLElement | null)?.id === 'chat-body');

      await messageInput.fill('x');
      await sendButton.click();
      await firstTab.getByText('Please enter at least two characters.').waitFor({ state: 'visible' });
      expect(await messageInput.inputValue()).toBe('x');

      const message = 'Hello from the first tab';
      await messageInput.fill(message);
      await firstTab.getByText(`${message.length}/500 characters`).waitFor({ state: 'visible' });
      expect(await messageInput.getAttribute('value')).toBeNull();

      // Application scope: the async submit is accepted by the shared reducer and
      // the transcript appears in both browser Sessions.
      await sendButton.click();
      await firstTab.getByText(message, { exact: true }).waitFor({ state: 'visible' });
      await secondTab.getByText(message, { exact: true }).waitFor({ state: 'visible' });

      await firstTab.waitForFunction(() => {
        const input = document.querySelector<HTMLTextAreaElement>('#chat-body');
        const button = [...document.querySelectorAll('button')].find((item) =>
          item.textContent?.includes('Send message')
        );
        return input?.value === '' && button?.hasAttribute('disabled') === false;
      });

      expect(await messageInput.inputValue()).toBe('');
      expect(await messageKind.inputValue()).toBe('chat');
      expect(pageErrors).toEqual([]);
    } finally {
      await firstTab.close();
      await secondTab.close();
    }
  }, 60_000);
});
