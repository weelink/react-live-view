import type {
  HostTreeCommitMessage,
  HostTreeSnapshotMessage,
  SyncBindingPublishMessage,
  SyncBindingRegisterMessage,
  SyncBindingUnregisterMessage,
} from '../protocol/MessageSchema.js';

/** A server-to-client message sent through an active Session connection. */
export type SessionServerMessage =
  | HostTreeCommitMessage
  | HostTreeSnapshotMessage
  | SyncBindingPublishMessage
  | SyncBindingRegisterMessage
  | SyncBindingUnregisterMessage;

/**
 * Transport-independent interface for an active Session connection.
 *
 * The transport adapter is responsible for encoding messages and delivering
 * them to the connected client. Both methods are synchronous from the
 * Session's perspective; transport failures are reported by throwing.
 */
export interface SessionConnection {
  /**
   * Sends a protocol message to the connected client.
   *
   * @param message The message to send.
   */
  readonly send: (message: SessionServerMessage) => void;

  /**
   * Closes the underlying transport.
   *
   * Implementations should make this operation idempotent.
   */
  readonly close: () => void;
}

declare const SessionConnectionLeaseBrand: unique symbol;

/**
 * Opaque identity for one attachment of a Session connection.
 *
 * A lease becomes stale as soon as another connection replaces it.
 */
export interface SessionConnectionLease {
  readonly [SessionConnectionLeaseBrand]: true;
}

/**
 * Creates an opaque connection lease.
 *
 * @internal
 */
export const makeSessionConnectionLease = (): SessionConnectionLease => Object.freeze({}) as SessionConnectionLease;
