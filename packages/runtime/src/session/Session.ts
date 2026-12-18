import type { Effect, Scope } from 'effect';

import type {
  ClientCallMessage,
  ClientEventMessage,
  SyncBindingProposeMessage,
  SyncBindingPublishMessage,
  SyncBindingReconcileMessage,
  SyncBindingRegisterMessage,
  SyncBindingUnregisterMessage,
} from '../protocol/MessageSchema.js';
import type { ReactRenderer } from '../renderer/ReactRenderer.js';
import type { SyncBindingRegistryService } from '../sync-state/SyncBindingRegistry.js';
import type { SessionConnection, SessionConnectionLease } from './SessionConnection.js';
import type { SessionId } from './SessionId.js';
import type { LocationStore } from '../navigation/LocationStore.js';

/**
 * Represents one isolated application session.
 *
 * A Session owns its persistent React renderer, application state, Host Tree
 * revision, synchronized state bindings and currently attached client
 * connection. Its lifetime is independent of any individual transport
 * connection.
 */
export interface Session {
  /** The unique identifier of this session. */
  readonly id: SessionId;

  /** The persistent React renderer owned by this session. */
  readonly renderer: ReactRenderer;

  /** The registry managing synchronized state bindings owned by this Session. */
  readonly syncBindings: SyncBindingRegistryService;

  /** The browser location store owned exclusively by this Session. */
  readonly location: LocationStore;
  /**
   * The Effect scope that owns this Session's resources.
   *
   * Connection fibers and synchronized state binding scopes are attached
   * to this scope so they are released automatically when the Session closes.
   */
  readonly scope: Scope.Scope;

  /**
   * Attaches a client connection and sends the current Host Tree snapshot.
   *
   * Any previously attached connection is replaced. The returned lease
   * identifies this particular attachment.
   *
   * @param connection The transport adapter to attach.
   * @returns The lease identifying this attachment.
   */
  readonly attachConnection: (connection: SessionConnection) => SessionConnectionLease;

  /**
   * Detaches a connection if its lease still identifies the active attachment.
   *
   * Detaching an obsolete lease has no effect.
   *
   * @param lease The lease returned by `attachConnection`.
   */
  readonly detachConnection: (lease: SessionConnectionLease) => void;

  /**
   * Sends the current complete Host Tree snapshot to the active connection.
   *
   * This is used when the client requests recovery after detecting a revision
   * gap. Requests associated with obsolete connections are ignored.
   *
   * @param lease The lease of the requesting connection.
   */
  readonly sendSnapshot: (lease: SessionConnectionLease) => void;

  /**
   * Applies a state proposal received from a browser replica.
   *
   * The Session validates the connection lease and binding ownership before
   * applying the proposal. The authoritative snapshot is published afterwards.
   *
   * @param message The validated state proposal.
   * @param lease The lease of the connection that supplied the proposal.
   */
  readonly proposeSyncBindingValue?: (message: SyncBindingProposeMessage, lease: SessionConnectionLease) => void;

  /**
   * Applies an authoritative publication received from a browser owner.
   *
   * @param message The validated state publication.
   * @param lease The lease of the connection that supplied the publication.
   */
  readonly publishRemoteSyncBindingValue?: (message: SyncBindingPublishMessage, lease: SessionConnectionLease) => void;

  /**
   * Reconciles all browser-owned synchronized state bindings after reconnect.
   *
   * Bindings absent from the supplied inventory are removed. Existing
   * bindings are updated to the browser's latest authoritative snapshots.
   *
   * @param message The complete browser-owned binding inventory.
   * @param lease The lease of the connection that supplied the inventory.
   */
  readonly reconcileRemoteSyncBindings?: (message: SyncBindingReconcileMessage, lease: SessionConnectionLease) => void;

  /**
   * Dispatches a browser event only if its connection is still active.
   *
   * @param message The validated client event message.
   * @param lease The lease of the connection that supplied the event.
   * @returns An Effect that performs the dispatch and starts any asynchronous
   * handler work in the Session scope.
   */
  readonly dispatchEvent: (message: ClientEventMessage, lease: SessionConnectionLease) => Effect.Effect<void>;

  /**
   * Invokes a server capability granted to a Client Component in this Session.
   * The call's asynchronous work is started in the Session scope and does not
   * block processing of subsequent transport messages.
   */
  readonly dispatchServerCall: (message: ClientCallMessage, lease: SessionConnectionLease) => Effect.Effect<void>;

  /**
   * Registers a browser-owned binding as a replica in this Session.
   *
   * @param message The validated browser-owned binding registration.
   * @param lease The lease of the connection that supplied the registration.
   */
  readonly registerRemoteSyncBinding?: (message: SyncBindingRegisterMessage, lease: SessionConnectionLease) => void;

  /**
   * Removes a browser-owned replica from this Session.
   *
   * @param message The validated browser-owned binding unregistration.
   * @param lease The lease of the connection that supplied the unregistration.
   */
  readonly unregisterRemoteSyncBinding?: (message: SyncBindingUnregisterMessage, lease: SessionConnectionLease) => void;
}
