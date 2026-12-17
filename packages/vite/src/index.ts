import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { TLSSocket } from 'node:tls';
import { createDocumentHandler, type DocumentHandler } from '@react-live-view/runtime';
import type { ComponentType } from 'react';
import type { HtmlTagDescriptor, Plugin, RunnableDevEnvironment, ViteDevServer } from 'vite';
import { WebSocketServer } from 'ws';
import { createClientComponentRegistrySource } from './ClientComponentRegistry.js';
import {
  type ClientComponentExport,
  type ClientComponentModuleAst,
  transformClientComponentModule,
} from './ClientComponentTransform.js';
import {
  initializeReactRefresh,
  performReactRefresh,
  transformClientReactRefreshModule,
  transformReactRefreshModule,
} from './ReactRefresh.js';
import { serverError, serverInfo, serverLifecycle, serverWarn } from './ServerLogger.js';
import { createWebSocketSocket } from './WebSocketTransport.js';
import { closeWebSocketServer } from './WebSocketServerLifecycle.js';

const virtualClientModuleId = 'virtual:react-live-view/client';
const resolvedVirtualClientModuleId = `\0${virtualClientModuleId}`;
const virtualClientModuleUrl = `/@id/__x00__${virtualClientModuleId}`;
const virtualClientComponentsModuleId = 'virtual:react-live-view/client-components';
const resolvedVirtualClientComponentsModuleId = `\0${virtualClientComponentsModuleId}`;

const normalizeModuleId = (id: string): string => id.split('?')[0]!.replaceAll('\\', '/');

/**
 * Options for the React Live View Vite plugin.
 */
export interface ReactLiveViewOptions {
  /**
   * Application entry module, relative to the Vite root.
   *
   * The module must have a default export containing the document component.
   */
  readonly entry: string;

  /**
   * WebSocket endpoint used by browser sessions.
   *
   * @defaultValue `/__rlv/ws`
   */
  readonly webSocketPath?: string;

  /**
   * Resolves the trusted authenticated user identity for each document
   * request. Return null for an unauthenticated Session.
   */
  readonly resolveUser?: (request: Request) => Promise<string | null> | string | null;

  /** Receives application, HTTP, WebSocket, and cleanup errors. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Checks whether a value can be used as a React component type.
 *
 * Supports function components, class components, and React exotic
 * component types such as memo and forwardRef.
 *
 * @param value The module's default export.
 * @returns Whether the value is a React component type.
 */
const isComponentType = (value: unknown): value is ComponentType => {
  if (typeof value === 'function') {
    return true;
  }

  return typeof value === 'object' && value !== null && '$$typeof' in value && typeof value.$$typeof === 'symbol';
};

/**
 * Creates the React Live View Vite plugin.
 *
 * The plugin supports both Vite's development server and its multi-environment
 * production build.
 *
 * @param options Plugin configuration.
 * @returns A Vite plugin.
 */
export const reactLiveView = (options: ReactLiveViewOptions): Plugin => {
  const webSocketPath = options.webSocketPath ?? '/__rlv/ws';

  let documentHandler: DocumentHandler | undefined;
  let webSocketServer: WebSocketServer | undefined;
  let upgradeServer: NonNullable<ViteDevServer['httpServer']> | undefined;
  let disposePromise: Promise<void> | undefined;
  let disposed = false;
  const wrappedServers = new WeakSet<ViteDevServer>();

  const clientComponentModuleFiles = new Set<string>();
  const clientComponentExports = new Map<string, Map<string, ClientComponentExport>>();

  const reportError = (error: unknown): void => {
    serverError('Development server error.', error);

    try {
      options.onError?.(error);
    } catch (reportingError) {
      serverError('Error handler failed.', reportingError);
    }
  };

  const resolveEntry = (server: ViteDevServer): string => {
    const absoluteEntry = resolve(server.config.root, options.entry);
    const relativeEntry = relative(server.config.root, absoluteEntry);

    if (isAbsolute(relativeEntry) || relativeEntry === '..' || relativeEntry.startsWith(`..${sep}`)) {
      throw new Error('The React Live View entry must be inside the Vite root.');
    }

    return `/${relativeEntry.split(sep).join('/')}`;
  };

  const loadDocumentHandler = async (server: ViteDevServer): Promise<DocumentHandler> => {
    initializeReactRefresh();

    const environment = server.environments.ssr;

    if (!('runner' in environment)) {
      throw new Error('The React Live View Vite plugin requires a runnable Vite SSR environment.');
    }

    const runnableEnvironment = environment as RunnableDevEnvironment;

    const entry = resolveEntry(server);
    const loaded = await runnableEnvironment.runner.import(entry);

    if (!isComponentType(loaded.default)) {
      throw new Error(`The React Live View entry "${options.entry}" must have a default React component export.`);
    }

    return createDocumentHandler({
      App: loaded.default,
      resolveUser: options.resolveUser,
      onError: reportError,
    });
  };

  const dispose = (): Promise<void> => {
    if (disposePromise !== undefined) {
      return disposePromise;
    }

    disposed = true;
    serverLifecycle('Stopping development server integration.');

    upgradeServer?.off('upgrade', handleUpgrade);

    const socketServer = webSocketServer;
    webSocketServer = undefined;

    const handler = documentHandler;
    documentHandler = undefined;

    disposePromise = (async () => {
      if (socketServer !== undefined) {
        try {
          await closeWebSocketServer(socketServer, { onError: reportError });
        } catch (error) {
          reportError(error);
        }
      }

      if (handler !== undefined) {
        try {
          await handler.dispose();
        } catch (error) {
          reportError(error);
        }
      }
    })();

    return disposePromise;
  };

  const rejectUpgrade = (socket: Duplex, status: number, message: string): void => {
    if (socket.destroyed) {
      return;
    }

    socket.write(
      `HTTP/1.1 ${status} ${message}\r\n` +
        'Connection: close\r\n' +
        'Content-Type: text/plain; charset=utf-8\r\n' +
        'Content-Length: 0\r\n\r\n'
    );

    socket.destroy();
  };

  const isSameOrigin = (request: IncomingMessage): boolean => {
    const origin = request.headers.origin;

    // Non-browser WebSocket clients do not necessarily send an Origin header.
    if (origin === undefined) {
      return true;
    }

    const host = request.headers.host;

    if (host === undefined) {
      return false;
    }

    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  };

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let url: URL;

    try {
      url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    } catch {
      return;
    }

    // Leave all other upgrade requests, including Vite HMR, untouched.
    if (url.pathname !== webSocketPath) {
      return;
    }

    if (!isSameOrigin(request)) {
      serverError('Rejected WebSocket connection due to an origin mismatch.');
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const sessionId = url.searchParams.get('sessionId');
    const clientId = url.searchParams.get('clientId');

    if (sessionId === null || sessionId.length === 0) {
      serverWarn('Rejected WebSocket connection without a Session ID.');
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (clientId === null || clientId.length === 0 || clientId.length > 128) {
      serverWarn('Rejected WebSocket connection without a browser client ID.');
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    const socketServer = webSocketServer;
    const handler = documentHandler;

    if (disposed || socketServer === undefined || handler === undefined) {
      serverWarn('Rejected WebSocket connection because the server is shutting down.');
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    socketServer.handleUpgrade(request, socket, head, (webSocket) => {
      // Effect must attach its reader before the WebSocket starts flowing.
      webSocket.pause();
      socketServer.emit('connection', webSocket, request);

      serverInfo('WebSocket connection accepted.', { sessionId, clientId });

      const socket = createWebSocketSocket(webSocket);

      void handler
        .connectSocket(sessionId, clientId, socket)
        .then(() => {
          // connectSocket resolves after the Session connection Fiber has
          // acquired the Effect reader, so it is now safe to resume ws input.
          webSocket.resume();
          serverInfo('Session connected.', { sessionId, clientId });
        })
        .catch((error: unknown) => {
          reportError(error);
          webSocket.close();
        });
    });
  };

  const toWebRequest = (request: IncomingMessage): Request => {
    const protocol = request.socket instanceof TLSSocket ? 'https:' : 'http:';
    const host = request.headers.host ?? 'localhost';
    const url = new URL(request.url ?? '/', `${protocol}//${host}`);
    const headers = new Headers();

    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) {
        continue;
      }

      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }

    return new Request(url, {
      method: request.method ?? 'GET',
      headers,
    });
  };

  const sendWebResponse = async (response: Response, target: ServerResponse): Promise<void> => {
    const headers: Record<string, string> = {};

    response.headers.forEach((value, name) => {
      headers[name] = value;
    });

    target.writeHead(response.status, headers);
    target.end(Buffer.from(await response.arrayBuffer()));
  };

  const isDocumentRequest = (request: IncomingMessage): boolean => {
    if (request.method !== 'GET') {
      return false;
    }

    const accept = request.headers.accept;

    if (accept !== undefined && !accept.includes('text/html')) {
      return false;
    }

    return true;
  };

  return {
    name: '@react-live-view/vite',
    sharedDuringBuild: true,

    config(config, { command }) {
      if (command === 'serve') {
        return {
          appType: 'custom',
        };
      }

      return {
        appType: 'custom',
        builder: config.builder ?? {},
        environments: {
          ssr: {
            build: {
              ssr: options.entry,
              outDir: 'dist/server',
            },
          },
          client: {
            build: {
              outDir: 'dist/client',
              manifest: true,
              rolldownOptions: {
                input: virtualClientModuleId,
              },
            },
          },
        },
      };
    },

    buildApp: {
      order: 'pre',

      async handler(builder) {
        const serverEnvironment = builder.environments.ssr;
        const clientEnvironment = builder.environments.client;

        if (serverEnvironment === undefined) {
          throw new Error('The React Live View production build requires an SSR environment.');
        }

        if (clientEnvironment === undefined) {
          throw new Error('The React Live View production build requires a client environment.');
        }

        // Discover client components while building the server environment.
        if (!serverEnvironment.isBuilt) {
          await builder.build(serverEnvironment);
        }

        // Build the browser registry after discovery has completed.
        if (!clientEnvironment.isBuilt) {
          await builder.build(clientEnvironment);
        }
      },
    },

    resolveId(id) {
      if (id === virtualClientModuleId) {
        return resolvedVirtualClientModuleId;
      }

      if (id === virtualClientComponentsModuleId) {
        return resolvedVirtualClientComponentsModuleId;
      }

      return null;
    },

    load(id) {
      if (id === resolvedVirtualClientComponentsModuleId) {
        return createClientComponentRegistrySource(
          [...clientComponentExports.values()].flatMap((moduleExports) => [...moduleExports.values()])
        );
      }

      if (id !== resolvedVirtualClientModuleId) {
        return null;
      }

      if (this.environment.config.isProduction) {
        return [
          "import { startBrowserSession } from '@react-live-view/vite/client';",
          "import { resolveClientComponent } from 'virtual:react-live-view/client-components';",
          'void startBrowserSession({ clientComponentResolver: resolveClientComponent }).catch((error) => {',
          "  console.error('[react-live-view] Failed to start browser session.', error);",
          '});',
        ].join('\n');
      }

      return [
        `import RefreshRuntime from 'react-refresh/runtime';`,
        `import { resolveClientComponent } from 'virtual:react-live-view/client-components';`,
        `RefreshRuntime.injectIntoGlobalHook(window);`,
        'window.$RefreshReg$ = () => {};',
        `window.$RefreshSig$ = () => (type) => type;`,
        `void import('@react-live-view/vite/client')`,
        '  .then(({ startBrowserSession }) => startBrowserSession({ clientComponentResolver: resolveClientComponent }))',
        `  .catch((error) => {`,
        `    console.error('%c❌ [react-live-view] %cFailed to start browser session.', 'font-weight: bold; color: #2563eb;', 'color: inherit', error);`,
        `  });`,
      ].join('\n');
    },

    transform: {
      order: 'pre',

      async handler(code, id) {
        const environment = this.environment;

        if (environment.name === 'client') {
          if (environment.config.isProduction) {
            return null;
          }

          return transformClientReactRefreshModule(code, id, environment.config);
        }

        if (environment.name !== 'ssr') {
          return null;
        }

        const clientModule = transformClientComponentModule(
          code,
          id,
          environment.config.root,
          (source, lang) => this.parse(source, { lang }) as unknown as ClientComponentModuleAst,
          (component) => {
            let moduleExports = clientComponentExports.get(component.moduleId);

            if (moduleExports === undefined) {
              moduleExports = new Map();
              clientComponentExports.set(component.moduleId, moduleExports);
            }

            moduleExports.set(component.exportName, component);
          }
        );

        if (clientModule !== null) {
          clientComponentModuleFiles.add(normalizeModuleId(id));
          return clientModule;
        }

        if (environment.config.isProduction) {
          return null;
        }

        return transformReactRefreshModule(code, id, environment.config);
      },
    },

    transformIndexHtml: {
      order: 'post',

      handler(): HtmlTagDescriptor[] {
        return [
          {
            tag: 'script',
            attrs: {
              type: 'module',
              src: virtualClientModuleUrl,
            },
            injectTo: 'body',
          },
        ];
      },
    },

    async configureServer(server) {
      // Vite can reuse this plugin instance after a dev-server restart.
      disposed = false;
      disposePromise = undefined;
      upgradeServer = undefined;

      const httpServer = server.httpServer;

      if (httpServer === null) {
        throw new Error('The React Live View Vite plugin requires a regular Vite development server.');
      }

      upgradeServer = httpServer;

      // Vite's server.close() is the awaitable shutdown boundary exposed to
      // callers. Close our WebSocket clients before Vite tears down the HTTP
      // server so the close handshake can finish while the runtime is alive.
      if (!wrappedServers.has(server)) {
        const close = server.close.bind(server);
        server.close = async () => {
          await dispose();
          await close();
        };
        wrappedServers.add(server);
      }

      documentHandler = await loadDocumentHandler(server);
      webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1_048_576 });

      serverInfo('Development server integration ready.', {
        entry: options.entry,
        webSocketPath,
      });

      httpServer.on('upgrade', handleUpgrade);
      httpServer.once('close', () => {
        void dispose();
      });

      return () => {
        server.middlewares.use(
          (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => {
            if (disposed || documentHandler === undefined || !isDocumentRequest(request)) {
              next();
              return;
            }

            const handler = documentHandler;

            void (async () => {
              try {
                const webRequest = toWebRequest(request);
                const webResponse = await handler.fetch(webRequest);
                const html = await webResponse.text();

                const transformedHtml = await server.transformIndexHtml(request.url ?? '/', html);

                const headers = new Headers(webResponse.headers);

                headers.delete('content-length');
                headers.delete('content-encoding');
                headers.delete('etag');

                await sendWebResponse(
                  new Response(transformedHtml, {
                    status: webResponse.status,
                    headers,
                  }),
                  response
                );
              } catch (error) {
                reportError(error);

                if (!response.headersSent) {
                  response.writeHead(500, {
                    'content-type': 'text/plain; charset=utf-8',
                  });
                }

                response.end('Internal Server Error');
              }
            })();
          }
        );
      };
    },

    hotUpdate: {
      order: 'post',

      async handler({ modules, server, timestamp }) {
        if (this.environment.name !== 'ssr' || !('runner' in this.environment) || disposed) {
          return;
        }

        if (
          modules.length > 0 &&
          modules.every(
            (module) => module.file !== null && clientComponentModuleFiles.has(normalizeModuleId(module.file))
          )
        ) {
          return [];
        }

        const invalidatedModules = new Set<(typeof modules)[number]>();

        for (const module of modules) {
          if (module.file === null) {
            continue;
          }

          this.environment.moduleGraph.invalidateModule(module, invalidatedModules, timestamp, true);
        }

        if (invalidatedModules.size === 0) {
          return;
        }

        try {
          const environment = this.environment as RunnableDevEnvironment;
          const entry = resolveEntry(server);
          const loaded = await environment.runner.import(entry);

          if (!isComponentType(loaded.default)) {
            throw new Error(`The React Live View entry "${options.entry}" must have a default React component export.`);
          }

          const handler = documentHandler;

          if (handler === undefined) {
            return [];
          }

          await handler.updateApp(loaded.default);
          const refreshed = performReactRefresh();

          if (refreshed) {
            serverLifecycle('Application updated through React Fast Refresh.');
          } else {
            serverLifecycle('Application updated; reloading browser sessions.');
            server.hot.send({ type: 'full-reload' });
          }

          return [];
        } catch (error) {
          reportError(error);
          return [];
        }
      },
    },

    async closeServer() {
      // Vite awaits this hook when its development server is closing. The
      // HTTP server's close event may already have started the same cleanup.
      await dispose();
    },

    async closeBundle() {
      if (disposePromise !== undefined || documentHandler !== undefined || webSocketServer !== undefined) {
        await dispose();
      }
    },
  };
};

export default reactLiveView;
