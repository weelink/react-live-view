import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createNodeServerAdapter } from '@react-live-view/vite/node';

const root = import.meta.dirname;
const server = createServer();

const adapter = await createNodeServerAdapter({
  server,
  serverEntry: resolve(root, 'dist/server/App.js'),
  clientManifest: resolve(root, 'dist/client/.vite/manifest.json'),
  clientAssetsDir: resolve(root, 'dist/client'),
  // The demo intentionally treats all visitors as one demo user.
  // Real applications should resolve this from their trusted auth layer.
  resolveUser: () => 'demo-user',
  onError(error) {
    console.error('[react-live-view]', error);
  },
});

server.on('request', (request, response) => {
  void adapter
    .handleRequest(request, response)
    .then((handled) => {
      if (!handled && !response.writableEnded && !response.destroyed) {
        response.writeHead(404, {
          'content-type': 'text/plain; charset=utf-8',
        });
        response.end('Not Found');
      }
    })
    .catch((error) => {
      console.error('Request handling failed:', error);

      if (response.destroyed || response.writableEnded) {
        return;
      }

      if (!response.headersSent) {
        response.writeHead(500, {
          'content-type': 'text/plain; charset=utf-8',
        });
        response.end('Internal Server Error');
      } else {
        response.destroy();
      }
    });
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

server.listen(port, host, () => {
  console.info(`React Live View listening on http://${host}:${port}`);
});

let shutdownPromise;

const shutdown = () => {
  if (shutdownPromise !== undefined) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    // Stop accepting new connections while existing resources are cleaned up.
    const closeServer = new Promise((resolveClose, rejectClose) => {
      server.close((error) => {
        if (error) {
          rejectClose(error);
        } else {
          resolveClose();
        }
      });
    });

    await Promise.all([adapter.dispose(), closeServer]);
  })();

  return shutdownPromise;
};

const handleSignal = (signal) => {
  console.info(`Received ${signal}, shutting down...`);

  void shutdown().catch((error) => {
    console.error('Shutdown failed:', error);
    process.exitCode = 1;
  });
};

process.once('SIGINT', () => handleSignal('SIGINT'));
process.once('SIGTERM', () => handleSignal('SIGTERM'));
