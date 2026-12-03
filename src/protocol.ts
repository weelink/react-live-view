import { Schema } from "effect";
import type {
  HostCommit,
  HostElementSnapshot,
  HostMutation,
  HostNodeSnapshot,
  HostRootSnapshot,
  HostSnapshot,
  HostTextSnapshot,
} from "./host-tree";
import type { HostProps } from "./props";

/** Current wire-format version. Incompatible versions must not share a connection. */
export const protocolVersion = 1;

const versionSchema = Schema.Literals([protocolVersion]);
const nodeIdSchema = Schema.Number;
const revisionSchema = Schema.Number;
const generationSchema = Schema.Number;
const propsSchema: Schema.Codec<HostProps> = Schema.Record(
  Schema.String,
  Schema.Json,
);

export const HostTextSnapshotSchema: Schema.Codec<HostTextSnapshot> =
  Schema.Struct({
    kind: Schema.Literals(["text"]),
    id: nodeIdSchema,
    text: Schema.String,
  });

export const HostElementSnapshotSchema: Schema.Codec<HostElementSnapshot> =
  Schema.Struct({
    kind: Schema.Literals(["element"]),
    id: nodeIdSchema,
    type: Schema.String,
    props: propsSchema,
    events: Schema.Array(Schema.String),
    children: Schema.Array(Schema.suspend(() => HostNodeSnapshotSchema)),
  });

export const HostNodeSnapshotSchema: Schema.Codec<HostNodeSnapshot> =
  Schema.Union([HostTextSnapshotSchema, HostElementSnapshotSchema]);

export const HostRootSnapshotSchema: Schema.Codec<HostRootSnapshot> =
  Schema.Struct({
    kind: Schema.Literals(["root"]),
    id: Schema.Literals([0]),
    children: Schema.Array(HostNodeSnapshotSchema),
  });

export const HostSnapshotSchema: Schema.Codec<HostSnapshot> = Schema.Struct({
  revision: revisionSchema,
  root: HostRootSnapshotSchema,
});

export const HostMutationSchema: Schema.Codec<HostMutation> = Schema.Union([
  Schema.Struct({
    type: Schema.Literals(["insert"]),
    parentId: nodeIdSchema,
    index: Schema.Number,
    node: HostNodeSnapshotSchema,
  }),
  Schema.Struct({
    type: Schema.Literals(["remove"]),
    parentId: nodeIdSchema,
    nodeId: nodeIdSchema,
  }),
  Schema.Struct({
    type: Schema.Literals(["update-props"]),
    nodeId: nodeIdSchema,
    set: propsSchema,
    remove: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literals(["update-text"]),
    nodeId: nodeIdSchema,
    text: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literals(["update-events"]),
    nodeId: nodeIdSchema,
    events: Schema.Array(Schema.String),
  }),
]);

export const HostCommitSchema: Schema.Codec<HostCommit> = Schema.Struct({
  baseRevision: revisionSchema,
  revision: revisionSchema,
  mutations: Schema.Array(HostMutationSchema),
});

const clientEventSchema = Schema.Struct({
  type: Schema.Literals(["event"]),
  protocolVersion: versionSchema,
  generation: generationSchema,
  eventId: Schema.String,
  sequence: Schema.Number,
  nodeId: nodeIdSchema,
  event: Schema.String,
  data: Schema.optionalKey(Schema.Json),
});

const clientSnapshotRequestSchema = Schema.Struct({
  type: Schema.Literals(["snapshot-request"]),
  protocolVersion: versionSchema,
  generation: generationSchema,
});

export const ClientWireMessageSchema = Schema.Union([
  clientEventSchema,
  clientSnapshotRequestSchema,
]);

const serverSnapshotSchema = Schema.Struct({
  type: Schema.Literals(["snapshot"]),
  protocolVersion: versionSchema,
  generation: generationSchema,
  sessionId: Schema.optionalKey(Schema.String),
  resumeToken: Schema.optionalKey(Schema.String),
  snapshot: HostSnapshotSchema,
});

const serverMutationsSchema = Schema.Struct({
  type: Schema.Literals(["mutations"]),
  protocolVersion: versionSchema,
  generation: generationSchema,
  commit: HostCommitSchema,
});

const serverEventAckSchema = Schema.Struct({
  type: Schema.Literals(["event-ack"]),
  protocolVersion: versionSchema,
  generation: generationSchema,
  eventId: Schema.String,
  handled: Schema.Boolean,
});

const serverErrorSchema = Schema.Struct({
  type: Schema.Literals(["error"]),
  protocolVersion: versionSchema,
  generation: Schema.optionalKey(generationSchema),
  code: Schema.String,
  message: Schema.String,
  retryable: Schema.Boolean,
  eventId: Schema.optionalKey(Schema.String),
});

export const ServerWireMessageSchema = Schema.Union([
  serverSnapshotSchema,
  serverMutationsSchema,
  serverEventAckSchema,
  serverErrorSchema,
]);

export const ServerWireMessageBatchSchema = Schema.Array(
  ServerWireMessageSchema,
);
export const ServerWireMessageBatchJsonSchema = Schema.fromJsonString(
  ServerWireMessageBatchSchema,
);
export const decodeServerWireBatch = Schema.decodeUnknownEffect(
  ServerWireMessageBatchSchema,
);
export const decodeServerWireBatchJson = Schema.decodeUnknownEffect(
  ServerWireMessageBatchJsonSchema,
);
export const decodeServerWireBatchJsonSync = Schema.decodeUnknownSync(
  ServerWireMessageBatchJsonSchema,
);
export const encodeServerWireBatchJsonSync = Schema.encodeSync(
  ServerWireMessageBatchJsonSchema,
);

export type ClientWireMessage = typeof ClientWireMessageSchema.Type;
export type ServerWireMessage = typeof ServerWireMessageSchema.Type;
export type ServerWireMessageBatch = typeof ServerWireMessageBatchSchema.Type;

export const ClientWireMessageJsonSchema = Schema.fromJsonString(
  ClientWireMessageSchema,
);
export const ServerWireMessageJsonSchema = Schema.fromJsonString(
  ServerWireMessageSchema,
);

/** Validates one already-parsed client message. */
export const decodeClientWireMessage = Schema.decodeUnknownEffect(
  ClientWireMessageSchema,
);
/** Validates one already-parsed server message. */
export const decodeServerWireMessage = Schema.decodeUnknownEffect(
  ServerWireMessageSchema,
);
/** Parses and validates a JSON text frame received from a client. */
export const decodeClientWireJson = Schema.decodeUnknownEffect(
  ClientWireMessageJsonSchema,
);
/** Parses and validates a JSON text frame received from a server. */
export const decodeServerWireJson = Schema.decodeUnknownEffect(
  ServerWireMessageJsonSchema,
);
/** Encodes a client message as a JSON text frame. */
export const encodeClientWireJson = Schema.encodeEffect(
  ClientWireMessageJsonSchema,
);
/** Encodes a server message as a JSON text frame. */
export const encodeServerWireJson = Schema.encodeEffect(
  ServerWireMessageJsonSchema,
);

/** Synchronously parses and validates a client JSON frame at a socket callback boundary. */
export const decodeClientWireJsonSync = Schema.decodeUnknownSync(
  ClientWireMessageJsonSchema,
);
/** Synchronously parses and validates a server JSON frame at a socket callback boundary. */
export const decodeServerWireJsonSync = Schema.decodeUnknownSync(
  ServerWireMessageJsonSchema,
);
/** Synchronously encodes a client message for an open socket. */
export const encodeClientWireJsonSync = Schema.encodeSync(
  ClientWireMessageJsonSchema,
);
/** Synchronously encodes a server message for an open socket. */
export const encodeServerWireJsonSync = Schema.encodeSync(
  ServerWireMessageJsonSchema,
);
