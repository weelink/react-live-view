import { Schema } from 'effect';

/**
 * A JSON-compatible value that can cross the runtime boundary.
 */
export type SerializableValue =
  | null
  | boolean
  | number
  | string
  | readonly SerializableValue[]
  | { readonly [key: string]: SerializableValue };

/**
 * Schema for recursively nested JSON-compatible values.
 */
export const SerializableValueSchema: Schema.Codec<SerializableValue> = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
  Schema.Array(Schema.suspend((): Schema.Codec<SerializableValue> => SerializableValueSchema)),
  Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<SerializableValue> => SerializableValueSchema)
  ),
]);

/** Serializable properties attached to a Host Tree element. */
export type SerializableProps = Readonly<Record<string, SerializableValue>>;

/**
 * Supported native browser event names in the protocol.
 */
export const NativeEventTypeSchema = Schema.Literals(['click', 'input', 'change', 'submit', 'keydown', 'keyup']);

/** A supported native browser event name. */
export type NativeEventType = typeof NativeEventTypeSchema.Type;

/**
 * A reference to an event binding associated with a Host Tree element.
 */
export const EventBindingSchema = Schema.Struct({
  id: Schema.String,
  eventType: NativeEventTypeSchema,
});

/** A serializable Host Tree event binding. */
export type EventBindingSnapshot = typeof EventBindingSchema.Type;

/** Snapshot of a Host Tree text node. */
export const TextNodeSnapshotSchema = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal('text'),
  value: Schema.String,
});

/** Snapshot of a Host Tree element node. */
export interface ElementNodeSnapshot {
  readonly id: string;
  readonly type: 'element';
  readonly tagName: string;
  readonly props: SerializableProps;
  readonly events: readonly EventBindingSnapshot[];
  readonly children: readonly HostNodeSnapshot[];
}

/** Snapshot of a Host Tree text node. */
export type TextNodeSnapshot = typeof TextNodeSnapshotSchema.Type;

/** A serializable Host Tree node. */
export type HostNodeSnapshot = ElementNodeSnapshot | TextNodeSnapshot;

/**
 * Schema for recursively nested Host Tree nodes.
 */
export const HostNodeSnapshotSchema: Schema.Codec<HostNodeSnapshot> = Schema.Union([
  TextNodeSnapshotSchema,
  Schema.Struct({
    id: Schema.String,
    type: Schema.Literal('element'),
    tagName: Schema.String,
    props: Schema.Record(Schema.String, SerializableValueSchema),
    events: Schema.Array(EventBindingSchema),
    children: Schema.Array(Schema.suspend((): Schema.Codec<HostNodeSnapshot> => HostNodeSnapshotSchema)),
  }),
]);

/**
 * Immutable snapshot of a Host Tree.
 */
export const HostTreeSnapshotSchema = Schema.Struct({
  root: Schema.Array(HostNodeSnapshotSchema),
});

/** A serializable snapshot of the complete Host Tree. */
export type HostTreeSnapshot = typeof HostTreeSnapshotSchema.Type;

/**
 * Decodes an unknown value as a Host Tree snapshot.
 *
 * Unknown properties on structural objects are rejected. Arbitrary keys
 * remain allowed inside serializable property records.
 */
export const decodeHostTreeSnapshot = Schema.decodeUnknownResult(HostTreeSnapshotSchema, {
  onExcessProperty: 'error',
});
