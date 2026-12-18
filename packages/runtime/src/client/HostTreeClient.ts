import { Effect, Option } from 'effect';
import type {
  ClientCallMessage,
  ClientCallResultMessage,
  ClientEventMessage,
  ProtocolMessage,
  RequestHostTreeSnapshotMessage,
  SyncBindingProposeMessage,
  SyncBindingPublishMessage,
  SyncBindingReconcileMessage,
  SyncBindingRegisterMessage,
  SyncBindingUnregisterMessage,
} from '../protocol/MessageSchema.js';
import { decodeProtocolMessage, PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import { decodeProtocolMessageJson } from '../protocol/ProtocolCodec.js';
import { SyncBinding } from '../sync-state/SyncBinding.js';
import type { SyncBindingId } from '../sync-state/SyncBindingId.js';
import type { SyncBindingRegistryService } from '../sync-state/SyncBindingRegistry.js';
import type { HostTreeApplyResult, HostTreeStore } from './HostTreeStore.js';

/** Messages that the browser may send to the server. */
export type HostTreeClientOutboundMessage =
  | ClientCallMessage
  | ClientEventMessage
  | RequestHostTreeSnapshotMessage
  | SyncBindingRegisterMessage
  | SyncBindingUnregisterMessage
  | SyncBindingProposeMessage
  | SyncBindingPublishMessage
  | SyncBindingReconcileMessage;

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

  /** The browser Session's synchronized state binding registry. */
  readonly syncBindingRegistry: SyncBindingRegistryService;

  /** Handles validated asynchronous results for Client Component server calls. */
  readonly onServerCallResult?: (message: ClientCallResultMessage) => void;
}

/** Result of processing an incoming protocol message. */
export type HostTreeClientResult =
  | { readonly status: 'applied' }
  | { readonly status: 'ignored' }
  | { readonly status: 'snapshot-requested' }
  | { readonly status: 'invalid'; readonly error: Error };

/**
 * Coordinates server Host Tree and synchronized state messages with
 * a browser Host Tree store and binding registry.
 *
 * The client validates incoming protocol data, applies ordered Host Tree
 * commits, and updates browser-side synchronized state replicas.
 */
export class HostTreeClient {
  readonly store: HostTreeStore;

  private readonly transport: HostTreeClientTransport;
  private readonly onError: (error: Error) => void;
  private readonly syncBindingRegistry: SyncBindingRegistryService;
  private readonly onServerCallResult: (message: ClientCallResultMessage) => void;
  private snapshotRequestPending = false;

  /**
   * Creates a Host Tree client.
   *
   * @param options The store, transport, registry, and optional error callback.
   */
  constructor(options: HostTreeClientOptions) {
    this.store = options.store;
    this.transport = options.transport;
    this.onError = options.onError ?? (() => undefined);
    this.syncBindingRegistry = options.syncBindingRegistry;
    this.onServerCallResult = options.onServerCallResult ?? (() => undefined);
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

  /**
   * Sends a complete inventory of active browser-owned synchronized state
   * bindings to the server.
   *
   * This is used after reconnect so the server can restore current values
   * and remove replicas for bindings that are no longer mounted.
   */
  reconcileSyncBindings(): void {
    try {
      const bindings = Effect.runSync(this.syncBindingRegistry.getBindings());

      const message: SyncBindingReconcileMessage = {
        protocolVersion: PROTOCOL_VERSION,
        type: 'sync-binding-reconcile',
        bindings: bindings
          .filter((binding) => binding.role === 'owner')
          .map((binding) => {
            const snapshot = binding.getSnapshot();

            return {
              bindingId: binding.id,
              revision: snapshot.revision,
              value: snapshot.value as SyncBindingReconcileMessage['bindings'][number]['value'],
            };
          }),
      };

      this.transport.send(message);
    } catch (cause) {
      this.onError(toError(cause));
    }
  }

  private processMessage(message: ProtocolMessage): HostTreeClientResult {
    switch (message.type) {
      case 'client-call-result': {
        try {
          this.onServerCallResult(message);
          return { status: 'applied' };
        } catch (cause) {
          const error = toError(cause);
          this.onError(error);
          return { status: 'invalid', error };
        }
      }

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

      case 'sync-binding-register': {
        if (message.owner !== 'server') {
          return { status: 'ignored' };
        }

        try {
          const bindingId = message.bindingId as SyncBindingId;
          const existing = Effect.runSync(this.syncBindingRegistry.getBinding(bindingId));

          if (Option.isSome(existing)) {
            if (existing.value.role !== 'replica') {
              throw new Error(`Synchronized state binding "${message.bindingId}" is already owned by the browser.`);
            }

            const binding = existing.value as SyncBinding<unknown>;
            binding.applyPublication(message.revision, message.value);
          } else {
            const binding = new SyncBinding(bindingId, message.value, 'replica');

            binding.applyPublication(message.revision, message.value);
            Effect.runSync(this.syncBindingRegistry.activate(binding));
          }

          return { status: 'applied' };
        } catch (cause) {
          const error = toError(cause);
          this.onError(error);
          return { status: 'invalid', error };
        }
      }

      case 'sync-binding-unregister': {
        if (message.owner !== 'server') {
          return { status: 'ignored' };
        }

        try {
          const bindingId = message.bindingId as SyncBindingId;
          const existing = Effect.runSync(this.syncBindingRegistry.getBinding(bindingId));

          if (Option.isSome(existing) && existing.value.role === 'replica') {
            Effect.runSync(this.syncBindingRegistry.deactivate(bindingId));
          }

          return { status: 'applied' };
        } catch (cause) {
          const error = toError(cause);
          this.onError(error);
          return { status: 'invalid', error };
        }
      }

      case 'sync-binding-publish': {
        try {
          const bindingId = message.bindingId as SyncBindingId;
          const existing = Effect.runSync(this.syncBindingRegistry.getBinding(bindingId));

          if (Option.isNone(existing) || existing.value.role !== 'replica') {
            return { status: 'ignored' };
          }

          const binding = existing.value as SyncBinding<unknown>;
          const accepted = binding.applyPublication(message.revision, message.value);

          return accepted ? { status: 'applied' } : { status: 'ignored' };
        } catch (cause) {
          const error = toError(cause);
          this.onError(error);
          return { status: 'invalid', error };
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
