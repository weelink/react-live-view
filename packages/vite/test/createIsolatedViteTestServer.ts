import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type InlineConfig, type ViteDevServer } from 'vite';

/**
 * Starts a Vite test server with a private dependency cache.
 *
 * Several Vite integration tests use the same fixture root and run in
 * parallel. Vite's default cacheDir is rooted at the project, so those
 * servers otherwise share and can invalidate one another's optimized
 * dependency files.
 */
export const createIsolatedViteTestServer = async (config: InlineConfig): Promise<ViteDevServer> => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'react-live-view-vite-'));

  let server: ViteDevServer;

  try {
    server = await createServer({
      ...config,
      cacheDir,
    });
  } catch (error) {
    await rm(cacheDir, { recursive: true, force: true });
    throw error;
  }

  const closeServer = server.close.bind(server);
  let closePromise: Promise<void> | undefined;

  server.close = async () => {
    closePromise ??= (async () => {
      try {
        await closeServer();
      } finally {
        await rm(cacheDir, { recursive: true, force: true });
      }
    })();

    await closePromise;
  };

  return server;
};
