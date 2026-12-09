import { Effect, ManagedRuntime, Option } from 'effect';
import { type ComponentType, createElement } from 'react';
import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { createHostTreeSnapshot } from '../renderer/HostTreeSnapshot.js';
import type { Session } from '../session/Session.js';
import type { SessionConnectionLease } from '../session/SessionConnection.js';
import type { SessionId } from '../session/SessionId.js';
import { SessionManager } from '../session/SessionManager.js';
import type { DuplexTransport } from '../transport/DuplexTransport.js';
import { createSessionConnectionHandler } from '../transport/SessionConnectionHandler.js';
import { renderDocument } from './DocumentRenderer.js';

/**
 * Configuration for creating a document handler.
 */
export interface DocumentHandlerOptions {
  /** The application component that renders the complete HTML document. */
  readonly App: ComponentType;

  /**
   * Called when document rendering, connection handling, or Session cleanup fails.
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
   * A new Session is created for each successful GET request.
   *
   * @param request The incoming Web Standard request.
   * @returns The HTTP response containing the rendered document.
   */
  readonly fetch: (request: Request) => Promise<Response>;

  /**
   * Attaches a transport to an existing Session.
   *
   * @param sessionId The Session identifier from the document bootstrap payload.
   * @param transport The bidirectional text transport.
   */
  readonly connect: (sessionId: string, transport: DuplexTransport) => Promise<void>;

  /**
   * Disposes the handler and closes its application runtime.
   *
   * All Sessions still owned by the SessionManager are closed as part of
   * application-scope cleanup.
   */
  readonly dispose: () => Promise<void>;
}

/**
 * Creates a Web Standard document and Session connection handler.
 *
 * The handler owns one long-lived Effect ManagedRuntime. HTTP requests and
 * transport connections use the same SessionManager and application scope.
 *
 * Sessions created by incoming requests remain alive independently of those
 * requests and their transport connections until explicitly closed or the
 * handler is disposed.
 *
 * @param options The application component and optional error callback.
 * @returns A document and connection handler with an explicit disposal lifecycle.
 */
export const createDocumentHandler = (options: DocumentHandlerOptions): DocumentHandler => {
  const runtime = ManagedRuntime.make(SessionManager.layer);

  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      // Error reporting must not prevent runtime cleanup.
    }
  };

  const connectionHandler = createSessionConnectionHandler({
    getSession: async (id: SessionId): Promise<Session | undefined> =>
      runtime.runPromise(
        Effect.gen(function* () {
          const manager = yield* SessionManager;
          const result = yield* manager.get(id);

          return Option.isSome(result) ? result.value : undefined;
        })
      ),

    dispatchEvent: async (
      session: Session,
      message: ClientEventMessage,
      lease: SessionConnectionLease
    ): Promise<void> => {
      await runtime.runPromise(session.dispatchEvent(message, lease));
    },

    onError: reportError,
  });

  const fetch = async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: {
          allow: 'GET',
          'content-type': 'text/plain; charset=utf-8',
        },
      });
    }

    let sessionId: SessionId | undefined;

    try {
      const created = await runtime.runPromise(
        Effect.gen(function* () {
          const manager = yield* SessionManager;
          const id = yield* manager.create();
          const result = yield* manager.get(id);

          if (Option.isNone(result)) {
            yield* manager.close(id);
            return yield* Effect.fail(new Error('The newly created Session could not be retrieved.'));
          }

          return {
            id,
            session: result.value,
          };
        })
      );

      sessionId = created.id;

      created.session.renderer.render(createElement(options.App));

      const snapshot = createHostTreeSnapshot(created.session.renderer.getHostTree());
      const html = renderDocument(snapshot, created.id);

      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
        },
      });
    } catch (error) {
      reportError(error);

      const failedSessionId = sessionId;

      if (failedSessionId !== undefined) {
        try {
          await runtime.runPromise(
            Effect.gen(function* () {
              const manager = yield* SessionManager;
              yield* manager.close(failedSessionId);
            })
          );
        } catch (cleanupError) {
          reportError(cleanupError);
        }
      }

      return new Response('Internal Server Error', {
        status: 500,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
        },
      });
    }
  };

  const connect = async (sessionId: string, transport: DuplexTransport): Promise<void> => {
    await connectionHandler.connect(sessionId as SessionId, transport);
  };

  return {
    fetch,
    connect,
    dispose: () => runtime.dispose(),
  };
};
