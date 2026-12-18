import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import reactLiveView from '../src/index.js';
import { createIsolatedViteTestServer } from './createIsolatedViteTestServer.js';

interface SnapshotNode {
  readonly id: string;
  readonly type: string;
  readonly tagName?: string;
  readonly componentId?: string;
  readonly props?: Readonly<Record<string, unknown>>;
  readonly children?: readonly SnapshotNode[];
}

interface BootstrapPayload {
  readonly hostTree: {
    readonly root: readonly SnapshotNode[];
  };
}

const fixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));

const findClientComponents = (nodes: readonly SnapshotNode[]): readonly SnapshotNode[] =>
  nodes.flatMap((node) => [
    ...(node.type === 'client-component' ? [node] : []),
    ...findClientComponents(node.children ?? []),
  ]);

describe('Client component integration', () => {
  it('serializes client component references and serves their original browser module', async () => {
    const server = await createIsolatedViteTestServer({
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

    try {
      await server.listen();

      const address = server.httpServer?.address();

      if (address === null || address === undefined || typeof address === 'string') {
        throw new Error('The Vite test server did not expose a TCP address.');
      }

      const baseUrl = `http://127.0.0.1:${address.port}`;
      const response = await fetch(`${baseUrl}/`, {
        headers: { accept: 'text/html' },
      });

      expect(response.status).toBe(200);

      const html = await response.text();
      const document = new JSDOM(html).window.document;
      const bootstrapElement = document.getElementById('rlv-bootstrap');

      expect(bootstrapElement?.textContent).toBeTruthy();

      const bootstrap = JSON.parse(bootstrapElement?.textContent ?? '') as BootstrapPayload;
      const clientComponents = findClientComponents(bootstrap.hostTree.root);

      const defaultComponent = clientComponents.find(
        (node) => node.componentId === 'rlv-client:ClientComponents.tsx#default'
      );
      const namedComponent = clientComponents.find(
        (node) => node.componentId === 'rlv-client:ClientComponents.tsx#ClientBadge'
      );

      expect(defaultComponent).toBeDefined();
      expect(defaultComponent?.props).toMatchObject({
        initialCount: 7,
        label: 'Counter',
      });
      expect(defaultComponent?.children).toHaveLength(1);
      expect(defaultComponent?.children?.[0]).toMatchObject({
        type: 'element',
        tagName: 'strong',
      });

      expect(namedComponent).toBeDefined();
      expect(namedComponent?.props).toMatchObject({
        label: 'Named export',
      });

      // The client component itself is not rendered on the server.
      // Its server-rendered child slot remains in the initial HTML.
      expect(document.querySelector('strong')?.textContent).toBe('Server-rendered slot');
      expect(document.querySelector('button')).toBeNull();
      expect(document.querySelector('aside')).toBeNull();

      // The browser receives the original module, not the SSR proxy module.
      const moduleResponse = await fetch(`${baseUrl}/ClientComponents.tsx`, {
        headers: { accept: 'text/javascript' },
      });

      expect(moduleResponse.status).toBe(200);

      const browserModule = await moduleResponse.text();

      expect(browserModule).toContain('ClientCounter');
      expect(browserModule).toContain('ClientBadge');
      expect(browserModule).toContain('clientMarker');
    } finally {
      await server.close();
    }
  }, 30_000);
});
