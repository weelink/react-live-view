// @vitest-environment jsdom

import { Effect, ManagedRuntime, Option } from 'effect';
import { act, createElement, useState } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { HostTreeClient } from '../../src/client/HostTreeClient.js';
import { HostTreeStore } from '../../src/client/HostTreeStore.js';
import { HostTreeView } from '../../src/client/HostTreeView.js';
import { renderDocument } from '../../src/document/DocumentRenderer.js';
import type { ClientEventMessage } from '../../src/protocol/MessageSchema.js';
import { createHostTreeSnapshot } from '../../src/renderer/HostTreeSnapshot.js';
import type { Session } from '../../src/session/Session.js';
import type { SessionServerMessage } from '../../src/session/SessionConnection.js';
import { SessionManager } from '../../src/session/SessionManager.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function CounterApp() {
  const [count, setCount] = useState(0);

  return createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Counter')),
    createElement(
      'body',
      null,
      createElement(
        'main',
        null,
        createElement('p', { 'data-testid': 'count' }, String(count)),
        createElement(
          'button',
          {
            onClick: () => setCount((current) => current + 1),
            type: 'button',
          },
          'Increment'
        )
      )
    )
  );
}

describe('Interactive rendering integration', () => {
  it('forwards a browser click to the server and renders the resulting state update', async () => {
    const runtime = ManagedRuntime.make(SessionManager.layer);

    let root: Root | undefined;

    try {
      const created = await runtime.runPromise(
        Effect.gen(function* () {
          const manager = yield* SessionManager;
          const id = yield* manager.create();
          const result = yield* manager.get(id);

          if (Option.isNone(result)) {
            return yield* Effect.fail(new Error('The created Session could not be retrieved.'));
          }

          return {
            id,
            session: result.value,
          };
        })
      );

      const session: Session = created.session;

      // Render the application using the persistent server-side React renderer.
      await act(async () => {
        session.renderer.render(createElement(CounterApp));
      });

      const initialSnapshot = createHostTreeSnapshot(session.renderer.getHostTree());
      const html = renderDocument(initialSnapshot, created.id);

      // Simulate the HTTP document response and let the browser parse it.
      const response = new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
        },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');

      const responseHtml = await response.text();
      const parsedDocument = new DOMParser().parseFromString(responseHtml, 'text/html');
      document.documentElement.replaceWith(document.importNode(parsedDocument.documentElement, true));

      const bootstrapScript = document.getElementById('rlv-bootstrap');

      expect(bootstrapScript).not.toBeNull();
      expect(document.documentElement.lang).toBe('en');
      expect(document.querySelector('title')?.textContent).toBe('Counter');
      expect(document.querySelector('[data-testid="count"]')?.textContent).toBe('0');

      const bootstrapScriptContent = bootstrapScript?.textContent ?? '';
      const bootstrapPayload: unknown = JSON.parse(bootstrapScriptContent);

      expect(bootstrapPayload).toMatchObject({
        protocolVersion: 1,
        sessionId: created.id,
      });

      // The browser starts with the HTTP snapshot and receives the
      // authoritative Session snapshot when its connection is attached.
      const store = new HostTreeStore(initialSnapshot);

      let lease: ReturnType<Session['attachConnection']> | undefined;

      const client = new HostTreeClient({
        store,
        transport: {
          send: () => {
            if (lease !== undefined) {
              session.sendSnapshot(lease);
            }
          },
        },
      });

      const connection = {
        send: (message: SessionServerMessage) => Effect.sync(() => client.receive(message)),
        close: () => Effect.void,
      };

      lease = session.attachConnection(connection);

      await vi.waitFor(() => expect(store.getRevision()).toBeGreaterThan(0));
      const initialRevision = store.getRevision();

      // Hydrate the complete document. React DOM owns all browser DOM updates.
      let eventWork: Promise<void> | undefined;

      const onEvent = (message: ClientEventMessage): void => {
        eventWork = runtime.runPromise(session.dispatchEvent(message, lease));
      };

      await act(async () => {
        root = hydrateRoot(
          document,
          createElement(HostTreeView, {
            store,
            serverSnapshot: initialSnapshot,
            bootstrapScriptContent,
            onEvent,
          })
        );
      });

      const button = document.querySelector('button');

      expect(button).not.toBeNull();
      expect(document.querySelector('[data-testid="count"]')?.textContent).toBe('0');

      // Dispatch a real DOM event. React's browser event handler serializes
      // it and forwards it through the in-memory connection to the Session.
      await act(async () => {
        button?.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          })
        );

        if (eventWork === undefined) {
          throw new Error('The browser click did not produce a remote event.');
        }

        await eventWork;
      });

      // The server-side useState update creates a Host Tree commit.
      // The connection delivers it to the browser store, which notifies
      // HostTreeView and lets React DOM update the existing document.
      expect(store.getRevision()).toBe(initialRevision + 1);
      expect(document.querySelector('[data-testid="count"]')?.textContent).toBe('1');
    } finally {
      if (root !== undefined) {
        await act(async () => {
          root?.unmount();
        });
      }

      await act(async () => {
        await runtime.dispose();
      });
    }
  });
});
