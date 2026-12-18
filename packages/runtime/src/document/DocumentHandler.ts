import { Effect, Exit, ManagedRuntime, Option } from 'effect';
import type * as Socket from 'effect/socket/Socket';
import type { ComponentType } from 'react';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import { SessionFactory } from '../session/SessionFactory.js';
import type { SessionId } from '../session/SessionId.js';
import { SessionManager } from '../session/SessionManager.js';
import type { DispatchSyncReducerOptions } from '../sync-reducer/SyncReducerTypes.js';
import { createSessionConnectionHandler } from '../transport/SessionConnectionHandler.js';
import { renderDocument } from './DocumentRenderer.js';

/**
 * Retention periods for Sessions without an active browser connection.
 */
export interface SessionRetentionOptions {
  /**
   * Maximum time between document creation and the first WebSocket connection.
   *
   * @defaultValue `30_000`
   */
  readonly initialConnectionMs?: number;

  /**
   * Maximum time a Session remains alive after its active connection closes.
   *
   * @defaultValue `30_000`
   */
  readonly disconnectedMs?: number;
}

/**
 * Configuration for creating a document handler.
 */
export interface DocumentHandlerOptions {
  /** The application component that renders the complete HTML document. */
  readonly App: ComponentType;

  /**
   * Retention periods for Sessions without an active browser connection.
   *
   * Both periods default to 30 seconds. Set either value to `0` to expire
   * Sessions immediately when the corresponding period starts.
   */
  readonly sessionRetention?: SessionRetentionOptions;

  /**
   * Resolves the trusted authenticated user identity for each document
   * request. Return null for an unauthenticated Session. The returned ID is
   * never accepted from browser-controlled data.
   */
  readonly resolveUser?: (request: Request) => Promise<string | null> | string | null;

  /**
   * Called when document rendering, React rendering, event handling,
   * transport delivery, connection handling, or Session cleanup fails.
   *
   * The original error is not exposed in the HTTP response.
   */
  readonly onError?: (error: unknown) => void;
}

/**
 * A Web Standard document and Session connection handler.
 */
export interface DocumentHandler {
  /**
   * Handles an incoming document request.
   *
   * A bootstrap Session is created for each successful GET request. The
   * first browser runtime claims that Session; duplicated browser runtimes
   * receive independent Sessions while reusing the document bootstrap data.
   *
   * @param request The incoming Web Standard request.
   * @returns The HTTP response containing the rendered document.
   */
  readonly fetch: (request: Request) => Promise<Response>;

  /**
   * Attaches an Effect Socket directly to an existing Session.
   *
   * @param sessionId The Session identifier from the document bootstrap payload.
   * @param clientId The browser runtime identifier retained across reconnects.
   * @param socket The accepted Effect Socket.
   * @returns A Promise that resolves after the connection has been attached.
   * @internal
   */
  readonly connectSocket: (sessionId: string, clientId: string, socket: Socket.Socket) => Promise<void>;

  /**
   * Replaces the application component used by this handler.
   *
   * This internal operation updates the component used for subsequently
   * created Sessions. Existing Sessions are left untouched so development
   * integrations can update them through React Fast Refresh.
   *
   * @param App The replacement application component.
   * @returns A Promise that resolves when the application component is updated.
   *
   * @internal
   */
  readonly updateApp: (App: ComponentType) => Promise<void>;

  /** Dispatches an action to a reducer previously registered by useSyncReducer. */
  readonly dispatchReducer: <Action>(options: DispatchSyncReducerOptions<Action>) => Promise<void>;

  /**
   * Disposes the handler and closes its application runtime.
   * All Sessions still owned by the SessionManager are closed as part of application-scope cleanup.
   */
  readonly dispose: () => Promise<void>;
}

/**
 * Validates an optional retention duration.
 *
 * @param name The option name used in validation errors.
 * @param value The configured duration.
 */
const validateRetentionDuration = (name: string, value: number | undefined): void => {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
    throw new RangeError(`Session retention option "${name}" must be a finite non-negative number.`);
  }
};

/**
 * Creates a Web Standard document and Session connection handler.
 *
 * The handler owns one long-lived Effect ManagedRuntime. HTTP requests and
 * transport connections use the same SessionManager and application scope.
 *
 * Sessions are retained for a configurable period before their first
 * connection and after a connection is lost. A reconnect within that
 * period reuses the same Session and server-side React tree.
 *
 * @param options The application component and optional runtime settings.
 * @returns A document and connection handler with an explicit disposal lifecycle.
 */
export const createDocumentHandler = (options: DocumentHandlerOptions): DocumentHandler => {
  validateRetentionDuration('initialConnectionMs', options.sessionRetention?.initialConnectionMs);
  validateRetentionDuration('disconnectedMs', options.sessionRetention?.disconnectedMs);

  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      // Error reporting must not prevent runtime cleanup.
    }
  };

  const runtime = ManagedRuntime.make(
    SessionManager.layerWithFactory(
      SessionFactory.layerWithErrorReporter((_message, error) => reportError(error)),
      options.sessionRetention,
      options.App
    )
  );

  const connectionHandler = createSessionConnectionHandler({
    getSession: (id: SessionId) =>
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        return yield* manager.get(id);
      }),

    onConnect: (id, token) =>
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        return yield* manager.connect(id, token);
      }),

    isCurrentConnection: (id, token) =>
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        return yield* manager.isCurrentConnection(id, token);
      }),

    onDisconnect: (id, token) =>
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        yield* manager.disconnect(id, token);
      }),

    onError: reportError,
  });

  const fetch = (request: Request): Promise<Response> => {
    if (request.method !== 'GET') {
      return Promise.resolve(
        new Response('Method Not Allowed', {
          status: 405,
          headers: {
            allow: 'GET',
            'content-type': 'text/plain; charset=utf-8',
          },
        })
      );
    }

    const program = Effect.gen(function* () {
      const manager = yield* SessionManager;
      const userId =
        options.resolveUser === undefined
          ? null
          : yield* Effect.tryPromise({
              try: () => Promise.resolve(options.resolveUser!(request)),
              catch: (error) => error,
            });

      if (userId !== null && (typeof userId !== 'string' || userId.length === 0)) {
        return yield* Effect.fail(new Error('resolveUser must return a non-empty string or null.'));
      }

      const requestUrl = new URL(request.url);
      const sessionId = yield* manager.create(userId, {
        pathname: requestUrl.pathname,
        search: requestUrl.search,
      });

      return yield* Effect.onExit(
        Effect.gen(function* () {
          yield* manager.render(sessionId);

          const result = yield* manager.get(sessionId);

          if (Option.isNone(result)) {
            return yield* Effect.fail(new Error('The newly created Session could not be retrieved.'));
          }

          return yield* Effect.try({
            try: () => {
              const snapshot = createHostTreeSnapshot(result.value.renderer.getHostTree());
              const html = renderDocument(snapshot, sessionId);

              return new Response(html, {
                status: 200,
                headers: {
                  'content-type': 'text/html; charset=utf-8',
                },
              });
            },
            catch: (error) => error,
          });
        }),
        (exit) =>
          Exit.isFailure(exit)
            ? manager.close(sessionId).pipe(
                Effect.catch((cleanupError) =>
                  Effect.sync(() => {
                    reportError(cleanupError);
                  })
                )
              )
            : Effect.void
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          reportError(error);

          return new Response('Internal Server Error', {
            status: 500,
            headers: {
              'content-type': 'text/plain; charset=utf-8',
            },
          });
        })
      )
    );

    return runtime.runPromise(program);
  };

  const connectSocket = (sessionId: string, clientId: string, socket: Socket.Socket): Promise<void> =>
    runtime.runPromise(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        const clientSessionId = yield* manager.resolveClientSession(sessionId as SessionId, clientId);

        const targetSessionId = Option.isSome(clientSessionId)
          ? clientSessionId.value
          : (sessionId as SessionId);

        yield* connectionHandler.connectSocket(targetSessionId, socket);
      })
    );

  const updateApp = (App: ComponentType): Promise<void> =>
    runtime.runPromise(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        yield* manager.updateApp(App);
      })
    );

  const dispatchReducer = (options: DispatchSyncReducerOptions<unknown>): Promise<void> =>
    runtime.runPromise(
      Effect.gen(function* () {
        const manager = yield* SessionManager;
        yield* manager.dispatchReducer(options);
      })
    );

  return {
    fetch,
    connectSocket,
    updateApp,
    dispatchReducer,
    dispose: () => runtime.dispose(),
  };
};
