import type { ClientEventMessage } from '../protocol/MessageSchema.js';
import { decodeProtocolMessageJson, encodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { Session } from '../session/Session.js';
import type { SessionConnection, SessionConnectionLease } from '../session/SessionConnection.js';
import type { SessionId } from '../session/SessionId.js';
import type { DuplexTransport } from './DuplexTransport.js';

/**
 * Dependencies required by the Session connection handler.
 */
export interface SessionConnectionHandlerOptions {
  /**
   * Retrieves an active Session.
   *
   * @param sessionId The identifier of the Session.
   * @returns The Session, or undefined if it does not exist.
   */
  readonly getSession: (sessionId: SessionId) => Promise<Session | undefined>;

  /**
   * Dispatches a validated browser event through the application runtime.
   *
   * @param session The target Session.
   * @param message The validated browser event.
   * @param lease The connection attachment that supplied the event.
   */
  readonly dispatchEvent: (
    session: Session,
    message: ClientEventMessage,
    lease: SessionConnectionLease
  ) => Promise<void>;

  /** Reports unexpected connection or transport errors. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Handles transport connections associated with application Sessions.
 */
export interface SessionConnectionHandler {
  /**
   * Connects a transport to an existing Session.
   *
   * Unknown Session identifiers cause the transport to be closed.
   *
   * @param sessionId The identifier of the target Session.
   * @param transport The bidirectional transport.
   */
  readonly connect: (sessionId: SessionId, transport: DuplexTransport) => Promise<void>;
}

/**
 * Creates a transport-independent Session connection handler.
 *
 * @param options The Session lookup, event dispatch, and error callbacks.
 * @returns A handler that attaches transports to Sessions.
 */
export const createSessionConnectionHandler = (options: SessionConnectionHandlerOptions): SessionConnectionHandler => {
  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      // Error reporting must not interrupt connection cleanup.
    }
  };

  const connect = async (sessionId: SessionId, transport: DuplexTransport): Promise<void> => {
    let session: Session | undefined;

    try {
      session = await options.getSession(sessionId);
    } catch (error) {
      reportError(error);
      closeTransport(transport, reportError);
      return;
    }

    if (session === undefined) {
      closeTransport(transport, reportError);
      return;
    }

    let lease: SessionConnectionLease | undefined;
    let closed = false;
    const unsubscribe: Array<() => void> = [];

    const cleanup = (): void => {
      if (closed) {
        return;
      }

      closed = true;

      for (const removeListener of unsubscribe.splice(0)) {
        try {
          removeListener();
        } catch (error) {
          reportError(error);
        }
      }

      if (lease !== undefined) {
        session!.detachConnection(lease);
      }
    };

    const close = (): void => {
      cleanup();
      closeTransport(transport, reportError);
    };

    const connection: SessionConnection = {
      send: (message) => {
        const encoded = encodeProtocolMessageJson(message);

        if (!encoded.ok) {
          throw encoded.error;
        }

        transport.send(encoded.value);
      },
      close,
    };

    try {
      unsubscribe.push(transport.onClose(cleanup));

      unsubscribe.push(
        transport.onError((error) => {
          reportError(error);
          close();
        })
      );

      unsubscribe.push(
        transport.onMessage((data) => {
          if (closed || lease === undefined) {
            return;
          }

          const decoded = decodeProtocolMessageJson(data);

          if (!decoded.ok) {
            reportError(decoded.error);
            close();
            return;
          }

          const message = decoded.value;

          switch (message.type) {
            case 'client-event': {
              const activeLease = lease;

              void options.dispatchEvent(session!, message, activeLease).catch(reportError);
              return;
            }

            case 'request-host-tree-snapshot': {
              try {
                session!.sendSnapshot(lease);
              } catch (error) {
                reportError(error);
                close();
              }
              return;
            }

            default: {
              reportError(new Error(`Unexpected client-to-server protocol message: "${message.type}".`));
              close();
            }
          }
        })
      );

      if (closed) {
        return;
      }

      lease = session.attachConnection(connection);
    } catch (error) {
      reportError(error);
      close();
    }
  };

  return { connect };
};

/**
 * Closes a transport without allowing close failures to escape.
 *
 * @param transport The transport to close.
 * @param reportError The error reporter.
 */
const closeTransport = (transport: DuplexTransport, reportError: (error: unknown) => void): void => {
  try {
    transport.close();
  } catch (error) {
    reportError(error);
  }
};
