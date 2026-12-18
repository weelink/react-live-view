import { readFile } from 'node:fs/promises';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { TLSSocket } from 'node:tls';
import { pathToFileURL } from 'node:url';
import { createDocumentHandler, type DocumentHandler } from '@react-live-view/runtime';
import type { ComponentType } from 'react';
import { WebSocketServer } from 'ws';
import { createWebSocketSocket } from './WebSocketTransport.js';
import { closeWebSocketServer } from './WebSocketServerLifecycle.js';

interface ManifestEntry {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
  readonly assets?: readonly string[];
}

type ClientManifest = Record<string, ManifestEntry>;

interface Asset {
  readonly file: string;
  readonly contentType: string;
}

const contentTypes: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/**
 * Configuration for the Node.js HTTP server adapter.
 */
export interface NodeServerAdapterOptions {
  /**
   * Existing Node.js HTTP server.
   *
   * The adapter attaches a WebSocket upgrade listener and removes it when
   * disposed. It does not start or close the HTTP server.
   */
  readonly server: Server;

  /**
   * Absolute path to the built server entry module.
   *
   * The module must have a default export containing the document component.
   */
  readonly serverEntry: string;

  /**
   * Absolute path to Vite's generated client manifest.
   *
   * This is normally `dist/client/.vite/manifest.json`.
   */
  readonly clientManifest: string;

  /**
   * Absolute directory containing the generated client assets.
   *
   * This is normally `dist/client`.
   */
  readonly clientAssetsDir: string;

  /**
   * WebSocket endpoint used by browser Sessions.
   *
   * @defaultValue `/__rlv/ws`
   */
  readonly webSocketPath?: string;

  /**
   * URL prefix under which generated client assets are served.
   *
   * @defaultValue `/`
   */
  readonly assetPrefix?: string;

  /**
   * Resolves the trusted authenticated user identity for each document
   * request. Return null for an unauthenticated Session.
   */
  readonly resolveUser?: (request: Request) => Promise<string | null> | string | null;

  /** Receives application, HTTP, WebSocket, and cleanup errors. */
  readonly onError?: (error: unknown) => void;
}

/**
 * A Node.js adapter for a production React Live View application.
 */
export interface NodeServerAdapter {
  /**
   * Handles a document or generated-asset request.
   *
   * Requests outside the adapter's document and asset routes are left
   * untouched so the host application can handle them.
   *
   * @param request Incoming Node.js request.
   * @param response Outgoing Node.js response.
   * @returns Whether the adapter handled the request.
   */
  readonly handleRequest: (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;

  /**
   * Disposes the document runtime and WebSocket resources.
   *
   * Concurrent calls share the same cleanup operation. The HTTP server
   * itself remains owned by the application.
   *
   * @returns A Promise that resolves when adapter cleanup has completed.
   */
  readonly dispose: () => Promise<void>;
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
 * Loads the built application component.
 *
 * @param serverEntry Absolute path to the built server entry.
 * @returns The default-exported application component.
 */
const loadApplication = async (serverEntry: string): Promise<ComponentType> => {
  const absolutePath = resolve(serverEntry);
  const loaded: unknown = await import(pathToFileURL(absolutePath).href);

  if (loaded === null || typeof loaded !== 'object' || !('default' in loaded) || !isComponentType(loaded.default)) {
    throw new Error(`The server entry "${absolutePath}" must have a default React component export.`);
  }

  return loaded.default;
};

/**
 * Loads and validates the Vite client manifest.
 *
 * @param manifestPath Absolute path to the generated manifest.
 * @returns The parsed client manifest.
 */
const loadClientManifest = async (manifestPath: string): Promise<ClientManifest> => {
  const source = await readFile(resolve(manifestPath), 'utf8');
  const parsed: unknown = JSON.parse(source);

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The Vite client manifest must contain an object.');
  }

  const manifest = parsed as Record<string, unknown>;
  const entries = Object.entries(manifest).filter(
    (entry): entry is [string, ManifestEntry] =>
      entry[1] !== null && typeof entry[1] === 'object' && 'file' in entry[1] && typeof entry[1].file === 'string'
  );

  const entryPoints = entries.filter(([, entry]) => entry.isEntry === true);

  if (entryPoints.length !== 1) {
    throw new Error(`Expected exactly one browser entry in the Vite client manifest, found ${entryPoints.length}.`);
  }

  return Object.fromEntries(entries);
};

/**
 * Resolves the browser entry and its stylesheets from the client manifest.
 *
 * @param manifest The parsed client manifest.
 * @returns The browser entry file and its stylesheet files.
 */
const resolveClientEntry = (
  manifest: ClientManifest
): { readonly file: string; readonly stylesheets: readonly string[] } => {
  const entry = Object.values(manifest).find((candidate) => candidate.isEntry === true);

  if (entry === undefined) {
    throw new Error('The Vite client manifest does not contain a browser entry.');
  }

  const stylesheets = new Set<string>();
  const visited = new Set<string>();

  const collectStylesheets = (key: string): void => {
    if (visited.has(key)) {
      return;
    }

    visited.add(key);

    const imported = manifest[key];

    if (imported === undefined) {
      return;
    }

    for (const dependency of imported.imports ?? []) {
      collectStylesheets(dependency);
    }

    for (const stylesheet of imported.css ?? []) {
      stylesheets.add(stylesheet);
    }
  };

  const entryKey = Object.entries(manifest).find(([, candidate]) => candidate === entry)?.[0];

  if (entryKey === undefined) {
    throw new Error('Could not resolve the browser entry in the Vite client manifest.');
  }

  collectStylesheets(entryKey);

  return {
    file: entry.file,
    stylesheets: [...stylesheets],
  };
};

/**
 * Creates a lookup of generated files that the adapter is allowed to serve.
 *
 * @param manifest The parsed client manifest.
 * @returns A map keyed by the generated asset's URL path.
 */
const createAssetMap = (manifest: ClientManifest, assetPrefix: string): ReadonlyMap<string, Asset> => {
  const assets = new Map<string, Asset>();
  const prefix = assetPrefix.endsWith('/') ? assetPrefix : `${assetPrefix}/`;

  const addAsset = (file: string): void => {
    const extension = file.slice(file.lastIndexOf('.')).toLowerCase();
    const contentType = contentTypes[extension] ?? 'application/octet-stream';

    assets.set(`${prefix}${file}`, {
      file,
      contentType,
    });
  };

  for (const entry of Object.values(manifest)) {
    addAsset(entry.file);

    for (const stylesheet of entry.css ?? []) {
      addAsset(stylesheet);
    }

    for (const asset of entry.assets ?? []) {
      addAsset(asset);
    }
  }

  return assets;
};

const escapeAttribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const injectClientEntry = (
  html: string,
  entry: string,
  stylesheets: readonly string[],
  assetPrefix: string
): string => {
  const prefix = assetPrefix.endsWith('/') ? assetPrefix : `${assetPrefix}/`;
  const tags = [
    ...stylesheets.map((stylesheet) => `<link rel="stylesheet" href="${escapeAttribute(`${prefix}${stylesheet}`)}">`),
    `<script type="module" src="${escapeAttribute(`${prefix}${entry}`)}"></script>`,
  ].join('');

  const bodyEnd = html.search(/<\/body\s*>/i);

  if (bodyEnd !== -1) {
    return `${html.slice(0, bodyEnd)}${tags}${html.slice(bodyEnd)}`;
  }

  const htmlEnd = html.search(/<\/html\s*>/i);

  if (htmlEnd !== -1) {
    return `${html.slice(0, htmlEnd)}${tags}${html.slice(htmlEnd)}`;
  }

  return `${html}${tags}`;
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

  // Non-browser clients may omit the Origin header.
  if (origin === undefined) {
    return true;
  }

  const host = request.headers.host;

  if (host === undefined) {
    return false;
  }

  try {
    const protocol = request.socket instanceof TLSSocket ? 'https:' : 'http:';
    const expectedOrigin = new URL(`${protocol}//${host}`).origin;
    const parsedOrigin = new URL(origin);

    // An Origin header must contain only a serialized origin.
    if (
      parsedOrigin.username !== '' ||
      parsedOrigin.password !== '' ||
      parsedOrigin.pathname !== '/' ||
      parsedOrigin.search !== '' ||
      parsedOrigin.hash !== ''
    ) {
      return false;
    }

    return parsedOrigin.origin === expectedOrigin;
  } catch {
    return false;
  }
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
  const body = Buffer.from(await response.arrayBuffer());
  const headers: Record<string, string> = {};

  response.headers.forEach((value, name) => {
    headers[name] = value;
  });

  target.writeHead(response.status, headers);
  target.end(body);
};

const isDocumentRequest = (request: IncomingMessage): boolean => {
  if (request.method !== 'GET') {
    return false;
  }

  const accept = request.headers.accept;

  return accept === undefined || accept.includes('text/html');
};

/**
 * Creates a production adapter for an existing Node.js HTTP server.
 *
 * The adapter loads the built server entry, creates the Effect-backed
 * DocumentHandler, serves files referenced by the Vite client manifest,
 * and handles browser WebSocket connections.
 *
 * The host application remains responsible for starting and closing the
 * HTTP server and for routing requests not handled by this adapter.
 *
 * @param options Server, build output, and optional runtime configuration.
 * @returns An adapter with an HTTP request handler and disposal lifecycle.
 */
export const createNodeServerAdapter = async (options: NodeServerAdapterOptions): Promise<NodeServerAdapter> => {
  const webSocketPath = options.webSocketPath ?? '/__rlv/ws';
  const assetPrefix = options.assetPrefix ?? '/';

  if (!assetPrefix.startsWith('/')) {
    throw new Error('The asset prefix must start with "/".');
  }

  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch (reportingError) {
      console.error('[react-live-view] The error handler failed.', reportingError);
    }
  };

  const [App, manifest] = await Promise.all([
    loadApplication(options.serverEntry),
    loadClientManifest(options.clientManifest),
  ]);

  const clientEntry = resolveClientEntry(manifest);
  const assets = createAssetMap(manifest, assetPrefix);
  const assetsRoot = resolve(options.clientAssetsDir);

  const handler: DocumentHandler = createDocumentHandler({
    App,
    resolveUser: options.resolveUser,
    onError: reportError,
  });

  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1_048_576 });

  let disposed = false;
  let disposePromise: Promise<void> | undefined;

  const dispose = (): Promise<void> => {
    if (disposePromise !== undefined) {
      return disposePromise;
    }

    disposed = true;

    options.server.off('upgrade', handleUpgrade);
    options.server.off('close', onServerClose);

    disposePromise = (async () => {
      try {
        await closeWebSocketServer(webSocketServer, { onError: reportError });
      } catch (error) {
        reportError(error);
      } finally {
        try {
          await handler.dispose();
        } catch (error) {
          reportError(error);
        }
      }
    })();

    return disposePromise;
  };

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let url: URL;

    try {
      url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    } catch {
      return;
    }

    if (url.pathname !== webSocketPath) {
      return;
    }

    if (!isSameOrigin(request)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const sessionId = url.searchParams.get('sessionId');
    const clientId = url.searchParams.get('clientId');

    if (sessionId === null || sessionId.length === 0) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (clientId === null || clientId.length === 0 || clientId.length > 128) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (disposed) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      // Effect must attach its reader before the WebSocket starts flowing.
      webSocket.pause();
      webSocketServer.emit('connection', webSocket, request);

      const socket = createWebSocketSocket(webSocket);

      void handler
        .connectSocket(sessionId, clientId, socket)
        .then(() => {
          // connectSocket resolves after the Session connection Fiber has
          // acquired the Effect reader, so it is now safe to resume ws input.
          webSocket.resume();
        })
        .catch((error: unknown) => {
          reportError(error);
          webSocket.close();
        });
    });
  };

  const onServerClose = (): void => {
    void dispose();
  };

  options.server.on('upgrade', handleUpgrade);
  options.server.once('close', onServerClose);

  const handleAssetRequest = async (url: URL, request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    const asset = assets.get(url.pathname);

    if (asset === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) {
      return false;
    }

    const assetPath = resolve(assetsRoot, asset.file);
    const relativeAssetPath = relative(assetsRoot, assetPath);

    if (isAbsolute(relativeAssetPath) || relativeAssetPath === '..' || relativeAssetPath.startsWith(`..${sep}`)) {
      response.writeHead(400);
      response.end();
      return true;
    }

    try {
      const content = await readFile(assetPath);

      response.writeHead(200, {
        'content-type': asset.contentType,
        'content-length': content.byteLength,
        'cache-control': 'public, max-age=31536000, immutable',
      });

      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      reportError(error);
      response.writeHead(404, {
        'content-type': 'text/plain; charset=utf-8',
      });
      response.end('Not Found');
    }

    return true;
  };

  const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    if (disposed) {
      return false;
    }

    let url: URL;

    try {
      const protocol = request.socket instanceof TLSSocket ? 'https:' : 'http:';
      url = new URL(request.url ?? '/', `${protocol}//${request.headers.host ?? 'localhost'}`);
    } catch {
      return false;
    }

    if (await handleAssetRequest(url, request, response)) {
      return true;
    }

    if (!isDocumentRequest(request)) {
      return false;
    }

    try {
      const webResponse = await handler.fetch(toWebRequest(request));
      const html = await webResponse.text();

      const transformedHtml =
        webResponse.status === 200
          ? injectClientEntry(html, clientEntry.file, clientEntry.stylesheets, assetPrefix)
          : html;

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

      if (response.destroyed || response.writableEnded) {
        return true;
      }

      if (response.headersSent) {
        response.destroy();
        return true;
      }

      response.writeHead(500, {
        'content-type': 'text/plain; charset=utf-8',
      });
      response.end('Internal Server Error');
    }

    return true;
  };

  return {
    handleRequest,
    dispose,
  };
};
