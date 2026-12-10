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

  close(): void {
    if (this.readyState === MockWebSocket.CLOSED) {
      return;
    }

    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({} as CloseEvent);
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
          ],
        },
      ],
    },
  ],
};

afterEach(() => {
  for (const socket of MockWebSocket.instances) {
    socket.close();
  }

  MockWebSocket.instances = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.documentElement.innerHTML = '<head></head><body></body>';
});

describe('startBrowserSession', () => {
  it('connects using the bootstrap Session ID and forwards browser events', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket);

    const html = renderDocument(snapshot, 'session-123');
    const parsedDocument = new DOMParser().parseFromString(html, 'text/html');

    document.documentElement.replaceWith(document.importNode(parsedDocument.documentElement, true));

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

  it('rejects when the WebSocket cannot be opened', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);

    const html = renderDocument(snapshot, 'session-123');
    const parsedDocument = new DOMParser().parseFromString(html, 'text/html');

    document.documentElement.replaceWith(document.importNode(parsedDocument.documentElement, true));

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
