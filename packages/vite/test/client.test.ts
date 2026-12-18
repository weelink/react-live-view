// @vitest-environment jsdom

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderDocument } from '../../runtime/src/document/DocumentRenderer.js';
import type { HostTreeSnapshot } from '../../runtime/src/renderer/HostTreeSnapshot.js';
import { startBrowserSession } from '../src/client.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string | URL) {
    this.url = String(url);
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    if (this.readyState !== MockWebSocket.OPEN) {
      throw new Error('WebSocket is not open.');
    }

    this.sent.push(data);
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  receive(data: string): void {
    this.onmessage?.({ data } as MessageEvent);
  }

  close(code = 1006, reason = ''): void {
    if (this.readyState === MockWebSocket.CLOSED) {
      return;
    }

    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({
      code,
      reason,
      wasClean: code === 1000 || code === 1001,
    } as CloseEvent);
  }
}

const snapshot: HostTreeSnapshot = {
  root: [
    {
      id: 'html-1',
      type: 'element',
      tagName: 'html',
      props: { lang: 'en' },
      events: [],
      children: [
        {
          id: 'head-1',
          type: 'element',
          tagName: 'head',
          props: {},
          events: [],
          children: [],
        },
        {
          id: 'body-1',
          type: 'element',
          tagName: 'body',
          props: {},
          events: [],
          children: [
            {
              id: 'button-1',
              type: 'element',
              tagName: 'button',
              props: { type: 'button' },
              events: [{ id: 'button-1:onClick', propName: 'onClick' }],
              children: [{ id: 'text-1', type: 'text', value: 'Click me' }],
            },
            {
              id: 'form-1',
              type: 'element',
              tagName: 'form',
              props: {},
              events: [{ id: 'form-1:onSubmit', propName: 'onSubmit' }],
              children: [
                {
                  id: 'input-1',
                  type: 'element',
                  tagName: 'input',
                  props: { name: 'message', value: 'Hello' },
                  events: [],
                  children: [],
                },
                {
                  id: 'submit-1',
                  type: 'element',
                  tagName: 'button',
                  props: { type: 'submit' },
                  events: [],
                  children: [{ id: 'submit-text-1', type: 'text', value: 'Send' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const createSnapshotMessage = (): string =>
  JSON.stringify({
    protocolVersion: 1,
    type: 'host-tree-snapshot',
    hostRevision: 1,
    snapshot,
  });

const installDocument = (): void => {
  const html = renderDocument(snapshot, 'session-123');
  const parsedDocument = new DOMParser().parseFromString(html, 'text/html');

  document.documentElement.replaceWith(document.importNode(parsedDocument.documentElement, true));
};

afterEach(() => {
  for (const socket of MockWebSocket.instances) {
    socket.close();
  }

  MockWebSocket.instances = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.documentElement.innerHTML = '<head></head><body></body>';
});

describe('startBrowserSession', () => {
  it('connects using the bootstrap Session ID and forwards browser events', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket);

    installDocument();

    const starting = startBrowserSession({
      onError: vi.fn(),
    });

    const socket = MockWebSocket.instances[0];

    expect(socket).toBeDefined();

    const url = new URL(socket?.url ?? '');

    expect(url.pathname).toBe('/__rlv/ws');
    expect(url.searchParams.get('sessionId')).toBe('session-123');
    expect(url.protocol).toBe('ws:');

    const session = await act(async () => {
      socket?.open();
      return starting;
    });

    const button = document.querySelector('button');

    expect(button).not.toBeNull();
    expect(button?.textContent).toBe('Click me');

    await act(async () => {
      button?.click();
    });

    expect(socket?.sent).toHaveLength(1);

    const sentMessage = JSON.parse(socket?.sent[0] ?? '{}');

    expect(sentMessage).toMatchObject({
      protocolVersion: 1,
      type: 'client-event',
      bindingId: 'button-1:onClick',
      event: {
        type: 'click',
        currentTarget: {
          nodeId: 'button-1',
          tagName: 'button',
        },
      },
    });

    act(() => {
      session.close();
    });

    expect(socket?.readyState).toBe(MockWebSocket.CLOSED);
  });

  it('prevents native form navigation and serializes submits without a Host Tree submitter', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket);
    installDocument();

    const starting = startBrowserSession();
    const socket = MockWebSocket.instances[0];

    const session = await act(async () => {
      socket?.open();
      return starting;
    });

    const form = document.querySelector('form');
    const submitButton = form?.querySelector('button[type="submit"]');

    expect(form).not.toBeNull();
    expect(submitButton).not.toBeNull();
    expect(submitButton?.hasAttribute('data-rlv-node-id')).toBe(false);

    let defaultPrevented = false;

    await act(async () => {
      const submitEvent = new SubmitEvent('submit', {
        bubbles: true,
        cancelable: true,
        submitter: submitButton,
      });
      defaultPrevented = !form?.dispatchEvent(submitEvent);
      expect(submitEvent.defaultPrevented).toBe(true);
    });

    expect(defaultPrevented).toBe(true);
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(socket?.sent).toHaveLength(1);
    expect(JSON.parse(socket?.sent[0] ?? '{}')).toMatchObject({
      protocolVersion: 1,
      type: 'client-event',
      bindingId: 'form-1:onSubmit',
      event: {
        type: 'submit',
        target: { nodeId: 'form-1', tagName: 'form' },
        currentTarget: { nodeId: 'form-1', tagName: 'form' },
        submitter: null,
      },
    });

    act(() => session.close());
  });

  it('synchronizes eligible same-origin link clicks with the server Session', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket);
    installDocument();

    const starting = startBrowserSession();
    const socket = MockWebSocket.instances[0];

    const session = await act(async () => {
      socket?.open();
      return starting;
    });

    const link = document.createElement('a');
    link.href = '/inbox?unread=1';
    link.setAttribute('data-rlv-link', '');
    link.textContent = 'Inbox';
    document.body.append(link);

    await act(async () => {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });

    expect(window.location.pathname).toBe('/inbox');
    expect(window.location.search).toBe('?unread=1');
    expect(socket?.sent.map((message) => JSON.parse(message))).toContainEqual({
      protocolVersion: 1,
      type: 'navigation-location',
      pathname: '/inbox',
      search: '?unread=1',
    });

    act(() => session.close());
  });

  it('applies server navigation commands through the History API and confirms the location', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket);
    installDocument();

    const starting = startBrowserSession();
    const socket = MockWebSocket.instances[0];

    const session = await act(async () => {
      socket?.open();
      return starting;
    });

    await act(async () => {
      socket?.receive(JSON.stringify({
        protocolVersion: 1,
        type: 'navigation-command',
        to: '/settings?section=profile',
        replace: true,
      }));
    });

    expect(window.location.pathname).toBe('/settings');
    expect(window.location.search).toBe('?section=profile');
    expect(socket?.sent.map((message) => JSON.parse(message))).toContainEqual({
      protocolVersion: 1,
      type: 'navigation-location',
      pathname: '/settings',
      search: '?section=profile',
    });

    act(() => session.close());
  });

  it('reconnects with the same Session ID and reuses the browser store', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);

    installDocument();

    const starting = startBrowserSession();
    const firstSocket = MockWebSocket.instances[0];

    const session = await act(async () => {
      firstSocket?.open();
      return starting;
    });

    const store = session.store;
    const button = document.querySelector('button');

    expect(button).not.toBeNull();

    firstSocket?.close(1006, 'Connection lost');

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(250);

    const secondSocket = MockWebSocket.instances[1];

    expect(secondSocket).toBeDefined();

    const firstUrl = new URL(firstSocket?.url ?? '');
    const secondUrl = new URL(secondSocket?.url ?? '');

    expect(secondUrl.searchParams.get('sessionId')).toBe(firstUrl.searchParams.get('sessionId'));
    expect(secondUrl.searchParams.get('sessionId')).toBe('session-123');

    secondSocket?.open();

    await vi.waitFor(() => {
      expect(secondSocket?.onmessage).not.toBeNull();
    });

    await act(async () => {
      secondSocket?.receive(createSnapshotMessage());
    });

    expect(session.store).toBe(store);
    expect(document.querySelector('button')).toBe(button);

    await act(async () => {
      button?.click();
    });

    expect(secondSocket?.sent).toHaveLength(3);

    const locationMessage = JSON.parse(secondSocket?.sent[0] ?? '{}');

    expect(locationMessage).toMatchObject({
      protocolVersion: 1,
      type: 'navigation-location',
      pathname: '/',
      search: '',
    });

    const reconcileMessage = JSON.parse(secondSocket?.sent[1] ?? '{}');

    expect(reconcileMessage).toMatchObject({
      type: 'sync-binding-reconcile',
      bindings: [],
    });

    const sentMessage = JSON.parse(secondSocket?.sent[2] ?? '{}');

    expect(sentMessage).toMatchObject({
      protocolVersion: 1,
      type: 'client-event',
      bindingId: 'button-1:onClick',
    });

    act(() => {
      session.close();
    });

    expect(secondSocket?.readyState).toBe(MockWebSocket.CLOSED);
  });

  it('stops reconnecting when the server reports that the Session has expired', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);

    installDocument();

    const starting = startBrowserSession();
    const firstSocket = MockWebSocket.instances[0];

    const session = await act(async () => {
      firstSocket?.open();
      return starting;
    });

    firstSocket?.close(1006, 'Connection lost');

    await vi.advanceTimersByTimeAsync(250);

    const secondSocket = MockWebSocket.instances[1];

    expect(secondSocket).toBeDefined();

    secondSocket?.open();

    await vi.waitFor(() => {
      expect(secondSocket?.onmessage).not.toBeNull();
    });

    await act(async () => {
      secondSocket?.receive(
        JSON.stringify({
          protocolVersion: 1,
          type: 'session-expired',
        })
      );
    });

    expect(secondSocket?.readyState).toBe(MockWebSocket.CLOSED);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(MockWebSocket.instances).toHaveLength(2);

    // Closing an already terminated session is safe.
    act(() => {
      session.close();
    });

    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it('stops reconnecting when the browser session is closed during a retry delay', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);

    installDocument();

    const starting = startBrowserSession();
    const firstSocket = MockWebSocket.instances[0];

    const session = await act(async () => {
      firstSocket?.open();
      return starting;
    });

    firstSocket?.close(1006, 'Connection lost');

    await vi.advanceTimersByTimeAsync(0);

    act(() => {
      session.close();
    });

    await vi.advanceTimersByTimeAsync(2_000);

    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('rejects when the WebSocket cannot be opened', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);

    installDocument();

    const starting = startBrowserSession();
    const retryDelays = [250, 500, 1_000, 2_000];

    // The initial attempt plus four retries.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const socket = MockWebSocket.instances[attempt];

      expect(socket).toBeDefined();

      socket?.close();

      if (attempt < retryDelays.length) {
        await vi.advanceTimersByTimeAsync(retryDelays[attempt]!);
      }
    }

    await expect(starting).rejects.toThrow('closed before opening');
    expect(MockWebSocket.instances).toHaveLength(5);
  });

  it('rejects when the bootstrap payload is missing', async () => {
    await expect(startBrowserSession()).rejects.toThrow('does not contain');
  });
});
