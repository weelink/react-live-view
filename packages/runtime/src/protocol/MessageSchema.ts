import { Result, Schema } from 'effect';

import {
  EventBindingSchema,
  HostNodeSnapshotSchema,
  HostTreeSnapshotSchema,
  SerializableValueSchema,
} from './HostTreeSchema.js';
import { RemoteEventSchema } from './RemoteEventSchema.js';

/**
 * Protocol version used by the initial client-server protocol.
 */
export const PROTOCOL_VERSION = 1;

/**
 * Shared fields present on every protocol message.
 */
const ProtocolFields = {
  protocolVersion: Schema.Literal(PROTOCOL_VERSION),
};

/** Reports the browser's current pathname and query string to its Session. */
export const NavigationLocationMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('navigation-location'),
  pathname: Schema.String,
  search: Schema.String,
});

/** Asks the browser to update its URL through the History API. */
export const NavigationCommandMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('navigation-command'),
  to: Schema.String,
  replace: Schema.Boolean,
});

/** A browser event forwarded to its server-side event binding. */
export const ClientEventMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('client-event'),
  bindingId: Schema.String,
  event: RemoteEventSchema,
});

/** Requests one explicitly granted server capability from a Client Component. */
export const ClientCallMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('client-call'),
  callId: Schema.String,
  nodeId: Schema.String,
  method: Schema.String,
  args: Schema.Array(SerializableValueSchema),
});

/** Successful result of a Client Component server capability call. */
const ClientCallSuccessMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('client-call-result'),
  callId: Schema.String,
  result: SerializableValueSchema,
});

/** Sanitized failure result of a Client Component server capability call. */
const ClientCallErrorMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('client-call-result'),
  callId: Schema.String,
  error: Schema.Struct({
    message: Schema.String,
  }),
});

/** A server-to-browser result for a previously issued client call. */
export const ClientCallResultMessageSchema = Schema.Union([
  ClientCallSuccessMessageSchema,
  ClientCallErrorMessageSchema,
]);

/** A complete Host Tree snapshot sent by the server. */
export const HostTreeSnapshotMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('host-tree-snapshot'),
  hostRevision: Schema.Finite,
  snapshot: HostTreeSnapshotSchema,
});

/** Informs the browser that its server-side Session no longer exists. */
export const SessionExpiredMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('session-expired'),
});

/** Inserts a node and its complete subtree. */
export const InsertMutationSchema = Schema.Struct({
  type: Schema.Literal('insert'),
  parentId: Schema.String,
  beforeNodeId: Schema.NullOr(Schema.String),
  node: HostNodeSnapshotSchema,
});

/** Removes a node and its complete subtree. */
export const RemoveMutationSchema = Schema.Struct({
  type: Schema.Literal('remove'),
  nodeId: Schema.String,
});

/** Moves an existing node to another parent or position. */
export const MoveMutationSchema = Schema.Struct({
  type: Schema.Literal('move'),
  nodeId: Schema.String,
  parentId: Schema.String,
  beforeNodeId: Schema.NullOr(Schema.String),
});

/** Updates properties and optionally replaces event bindings. */
export const UpdateMutationSchema = Schema.Struct({
  type: Schema.Literal('update'),
  nodeId: Schema.String,
  set: Schema.Record(Schema.String, SerializableValueSchema),
  remove: Schema.Array(Schema.String),
  events: Schema.optionalKey(Schema.Array(EventBindingSchema)),
  serverMethods: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** Replaces the value of an existing text node. */
export const UpdateTextMutationSchema = Schema.Struct({
  type: Schema.Literal('update-text'),
  nodeId: Schema.String,
  value: Schema.String,
});

/** A mutation applied to the browser's Host Tree projection. */
export const HostTreeMutationSchema = Schema.Union([
  InsertMutationSchema,
  RemoveMutationSchema,
  MoveMutationSchema,
  UpdateMutationSchema,
  UpdateTextMutationSchema,
]);

/** A serializable Host Tree mutation. */
export type HostTreeMutation = typeof HostTreeMutationSchema.Type;

/** A commit containing all mutations from one React commit. */
export const HostTreeCommitMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('host-tree-commit'),
  commitId: Schema.String,
  hostRevision: Schema.Finite,
  mutations: Schema.Array(HostTreeMutationSchema),
});

/** A request for a complete Host Tree snapshot. */
export const RequestHostTreeSnapshotMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('request-host-tree-snapshot'),
});

/**
 * Registers an owner binding on the opposite runtime.
 *
 * The `owner` field identifies which runtime owns the authoritative value.
 * The receiver creates or updates a replica for this binding.
 */
export const SyncBindingRegisterMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('sync-binding-register'),
  bindingId: Schema.String,
  owner: Schema.Literals(['server', 'browser']),
  revision: Schema.Finite,
  value: SerializableValueSchema,
});

/** Proposes a new value to the authoritative binding owner. */
export const SyncBindingProposeMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('sync-binding-propose'),
  bindingId: Schema.String,
  revision: Schema.Finite,
  value: SerializableValueSchema,
});

/** Publishes an authoritative value to the remote replica. */
export const SyncBindingPublishMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('sync-binding-publish'),
  bindingId: Schema.String,
  revision: Schema.Finite,
  value: SerializableValueSchema,
});

/**
 * Removes a previously registered remote binding.
 */
export const SyncBindingUnregisterMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('sync-binding-unregister'),
  bindingId: Schema.String,
  owner: Schema.Literals(['server', 'browser']),
});

/**
 * Reconciles all browser-owned synchronized state bindings after reconnect.
 *
 * The list is authoritative: browser-owned bindings not included in this
 * message are removed from the server Session.
 */
export const SyncBindingReconcileMessageSchema = Schema.Struct({
  ...ProtocolFields,
  type: Schema.Literal('sync-binding-reconcile'),
  bindings: Schema.Array(
    Schema.Struct({
      bindingId: Schema.String,
      revision: Schema.Finite,
      value: SerializableValueSchema,
    })
  ),
});

/**
 * Union of all messages supported by the initial protocol.
 */
export const ProtocolMessageSchema = Schema.Union([
  ClientEventMessageSchema,
  ClientCallMessageSchema,
  ClientCallResultMessageSchema,
  NavigationCommandMessageSchema,
  NavigationLocationMessageSchema,
  HostTreeSnapshotMessageSchema,
  SessionExpiredMessageSchema,
  HostTreeCommitMessageSchema,
  RequestHostTreeSnapshotMessageSchema,
  SyncBindingRegisterMessageSchema,
  SyncBindingProposeMessageSchema,
  SyncBindingPublishMessageSchema,
  SyncBindingUnregisterMessageSchema,
  SyncBindingReconcileMessageSchema,
]);

/** A message supported by the initial client-server protocol. */
export type ProtocolMessage = typeof ProtocolMessageSchema.Type;

/** A server-to-browser navigation command message. */
export type NavigationCommandMessage = typeof NavigationCommandMessageSchema.Type;

/** A browser-to-server location update message. */
export type NavigationLocationMessage = typeof NavigationLocationMessageSchema.Type;

/** A browser-to-server event message. */
export type ClientEventMessage = typeof ClientEventMessageSchema.Type;

/** A browser-to-server request for a server capability. */
export type ClientCallMessage = typeof ClientCallMessageSchema.Type;

/** A server-to-browser result for a server capability call. */
export type ClientCallResultMessage = typeof ClientCallResultMessageSchema.Type;

/** A server-to-browser Host Tree snapshot message. */
export type HostTreeSnapshotMessage = typeof HostTreeSnapshotMessageSchema.Type;

/** A server-to-browser terminal Session message. */
export type SessionExpiredMessage = typeof SessionExpiredMessageSchema.Type;

/** A server-to-browser Host Tree commit message. */
export type HostTreeCommitMessage = typeof HostTreeCommitMessageSchema.Type;

/** A browser-to-server snapshot request message. */
export type RequestHostTreeSnapshotMessage = typeof RequestHostTreeSnapshotMessageSchema.Type;

/** A synchronized state binding registration message. */
export type SyncBindingRegisterMessage = typeof SyncBindingRegisterMessageSchema.Type;

export type SyncBindingProposeMessage = typeof SyncBindingProposeMessageSchema.Type;
export type SyncBindingPublishMessage = typeof SyncBindingPublishMessageSchema.Type;

/** A complete inventory of browser-owned synchronized state bindings. */
export type SyncBindingReconcileMessage = typeof SyncBindingReconcileMessageSchema.Type;

/** A synchronized state binding unregistration message. */
export type SyncBindingUnregisterMessage = typeof SyncBindingUnregisterMessageSchema.Type;

/**
 * Result of decoding an untrusted protocol message.
 */
export type ProtocolDecodeResult<T> =
  | {
      readonly ok: true;
      readonly value: T;
    }
  | {
      readonly ok: false;
      readonly error: Error;
    };

/**
 * Decodes and validates an unknown protocol message.
 *
 * In addition to structural schema validation, this checks mutation
 * invariants that involve more than one field.
 *
 * @param input The untrusted message value.
 * @returns The decoded message or a validation error.
 */
export const decodeProtocolMessage = (input: unknown): ProtocolDecodeResult<ProtocolMessage> => {
  const decoded = Schema.decodeUnknownResult(ProtocolMessageSchema, {
    onExcessProperty: 'error',
  })(input);

  if (Result.isFailure(decoded)) {
    return {
      ok: false,
      error: decoded.failure,
    };
  }

  const message = decoded.success;

  if (message.type === 'client-call') {
    if (
      message.callId.length === 0 ||
      message.callId.length > 128 ||
      message.nodeId.length === 0 ||
      message.nodeId.length > 128 ||
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(message.method) ||
      message.args.length > 32
    ) {
      return {
        ok: false,
        error: new Error('Invalid client call envelope.'),
      };
    }
  }

  if (message.type === 'client-call-result') {
    if (
      message.callId.length === 0 ||
      message.callId.length > 128 ||
      ('error' in message && message.error.message.length > 512)
    ) {
      return {
        ok: false,
        error: new Error('Invalid client call result envelope.'),
      };
    }
  }

  if (message.type === 'host-tree-commit') {
    for (const mutation of message.mutations) {
      if (mutation.type !== 'update') {
        continue;
      }

      const removedProperties = new Set(mutation.remove);

      for (const property of Object.keys(mutation.set)) {
        if (removedProperties.has(property)) {
          return {
            ok: false,
            error: new Error(`Invalid update mutation: property "${property}" appears in both "set" and "remove".`),
          };
        }
      }
    }
  }

  if (
    (message.type === 'sync-binding-register' && message.revision < 0) ||
    (message.type === 'host-tree-snapshot' && message.hostRevision < 0) ||
    (message.type === 'host-tree-commit' && message.hostRevision < 0)
  ) {
    return {
      ok: false,
      error: new Error('Protocol revisions must be non-negative.'),
    };
  }

  if (
    (message.type === 'sync-binding-register' ||
      message.type === 'sync-binding-propose' ||
      message.type === 'sync-binding-publish') &&
    message.revision < 0
  ) {
    return {
      ok: false,
      error: new Error('Protocol revisions must be non-negative.'),
    };
  }

  if (
    (message.type === 'host-tree-snapshot' && message.hostRevision < 0) ||
    (message.type === 'host-tree-commit' && message.hostRevision < 0)
  ) {
    return {
      ok: false,
      error: new Error('Protocol revisions must be non-negative.'),
    };
  }

  if (message.type === 'sync-binding-reconcile' && message.bindings.some((binding) => binding.revision < 0)) {
    return {
      ok: false,
      error: new Error('Protocol revisions must be non-negative.'),
    };
  }

  return {
    ok: true,
    value: message,
  };
};
