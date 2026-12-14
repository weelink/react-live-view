import type {
  ClientEventMessage,
  HostTreeCommitMessage,
  HostTreeSnapshotMessage,
  RequestHostTreeSnapshotMessage,
} from '../protocol/MessageSchema.js';
import { decodeProtocolMessage, PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { decodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import type { HostTreeApplyResult, HostTreeStore } from './HostTreeStore.js';

/** Messages that the browser may send to the server. */
export type HostTreeClientOutboundMessage = ClientEventMessage | RequestHostTreeSnapshotMessage;

/** Transport capability required by the Host Tree client. */
export interface HostTreeClientTransport {
  /**
   * Sends a browser-to-server protocol message.
   *
   * @param message The message to send.
   */
  readonly send: (message: HostTreeClientOutboundMessage) => void;
}

/** Options used to create a Host Tree client. */
export interface HostTreeClientOptions {
  /** The store receiving server snapshots and commits. */
  readonly store: HostTreeStore;

  /** The transport used for browser-to-server messages. */
  readonly transport: HostTreeClientTransport;

  /** Optional callback for protocol, transport, and application errors. */
  readonly onError?: (error: Error) => void;
}

/** Result of processing an incoming protocol message. */
export type HostTreeClientResult =
  | { readonly status: 'applied' }
  | { readonly status: 'ignored' }
  | { readonly status: 'snapshot-requested' }
  | { readonly status: 'invalid'; readonly error: Error };

/**
 * Coordinates server Host Tree messages with a browser Host Tree store.
 *
 * The client validates incoming protocol data, applies ordered commits,
 * and requests a complete snapshot when incremental recovery is unsafe.
 * It does not create or mutate DOM nodes.
 */
export class HostTreeClient {
  readonly store: HostTreeStore;

  private readonly transport: HostTreeClientTransport;
  private readonly onError: (error: Error) => void;
  private snapshotRequestPending = false;

  /**
   * Creates a Host Tree client.
   *
   * @param options The store, transport, and optional error callback.
   */
  constructor(options: HostTreeClientOptions) {
    this.store = options.store;
    this.transport = options.transport;
    this.onError = options.onError ?? (() => undefined);
  }

  /**
   * Receives an untrusted, already parsed protocol message.
   *
   * @param input The value received from the transport.
   * @returns The result of processing the message.
   */
  receive(input: unknown): HostTreeClientResult {
    const decoded = decodeProtocolMessage(input);

    if (!decoded.ok) {
      this.onError(decoded.error);
      return { status: 'invalid', error: decoded.error };
    }

    return this.processMessage(decoded.value);
  }

  /**
   * Receives and validates a JSON-encoded protocol message.
   *
   * @param input The JSON text received from the transport.
   * @returns The result of processing the message.
   */
  receiveJson(input: string): HostTreeClientResult {
    const decoded = decodeProtocolMessageJson(input);

    if (!decoded.ok) {
      this.onError(decoded.error);
      return { status: 'invalid', error: decoded.error };
    }

    return this.processMessage(decoded.value);
  }

  private processMessage(
    message:
      | HostTreeSnapshotMessage
      | HostTreeCommitMessage
      | { readonly type: 'client-event' }
      | { readonly type: 'request-host-tree-snapshot' }
      | { readonly type: 'session-expired' }
  ): HostTreeClientResult {
    switch (message.type) {
      case 'host-tree-snapshot': {
        try {
          const result = this.store.applySnapshot(message);

          if (result.status === 'applied') {
            this.snapshotRequestPending = false;
          }

          return toClientResult(result);
        } catch (cause) {
          const error = toError(cause);
          this.onError(error);
          return this.requestSnapshot();
        }
      }

      case 'host-tree-commit': {
        try {
          const result = this.store.applyCommit(message);

          if (result.status === 'revision-gap') {
            return this.requestSnapshot();
          }

          return toClientResult(result);
        } catch (cause) {
          this.onError(toError(cause));
          return this.requestSnapshot();
        }
      }

      default:
        return { status: 'ignored' };
    }
  }

  private requestSnapshot(): HostTreeClientResult {
    if (this.snapshotRequestPending) {
      return { status: 'snapshot-requested' };
    }

    this.snapshotRequestPending = true;

    const message: RequestHostTreeSnapshotMessage = {
      protocolVersion: PROTOCOL_VERSION,
      type: 'request-host-tree-snapshot',
    };

    try {
      this.transport.send(message);
    } catch (cause) {
      this.snapshotRequestPending = false;
      this.onError(toError(cause));
    }

    return { status: 'snapshot-requested' };
  }
}

/**
 * Converts a store result to the public client result.
 *
 * @param result The result returned by the store.
 * @returns The corresponding public client result.
 */
const toClientResult = (result: HostTreeApplyResult): HostTreeClientResult => {
  switch (result.status) {
    case 'applied':
      return { status: 'applied' };
    case 'ignored':
      return { status: 'ignored' };
    case 'revision-gap':
      return { status: 'snapshot-requested' };
  }
};

/**
 * Converts an unknown thrown value into an Error instance.
 *
 * @param cause The thrown value.
 * @returns An Error instance.
 */
const toError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error('An unexpected Host Tree client error occurred.', { cause });
