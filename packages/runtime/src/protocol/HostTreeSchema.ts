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
 * React event props supported by the initial remote event protocol.
 *
 * Each prop has its own binding. React DOM remains responsible for mapping
 * native browser events to the corresponding React event prop.
 */
export const ReactEventPropNameSchema = Schema.Literals([
  'onClick',
  'onInput',
  'onChange',
  'onSubmit',
  'onKeyDown',
  'onKeyUp',
]);

/** A supported React event prop name. */
export type ReactEventPropName = typeof ReactEventPropNameSchema.Type;

/**
 * A reference to one React event prop on a Host Tree element.
 */
export const EventBindingSchema = Schema.Struct({
  id: Schema.String,
  propName: ReactEventPropNameSchema,
});

/** A serializable Host Tree event binding. */
export type EventBindingSnapshot = typeof EventBindingSchema.Type;

/** Snapshot of a Host Tree text node. */
export const TextNodeSnapshotSchema = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal('text'),
  value: Schema.String,
});

/** Snapshot of a Host Tree text node. */
export type TextNodeSnapshot = typeof TextNodeSnapshotSchema.Type;

/** Snapshot of a regular Host Tree element node. */
export interface ElementNodeSnapshot {
  readonly id: string;
  readonly type: 'element';
  readonly tagName: string;
  readonly props: SerializableProps;
  readonly events: readonly EventBindingSnapshot[];
  readonly children: readonly HostNodeSnapshot[];
}

/**
 * Snapshot of a client component reference.
 *
 * The component is loaded in the browser. Its children remain part of the
 * server-rendered Host Tree and are supplied as its React children.
 */
export interface ClientComponentNodeSnapshot {
  readonly id: string;
  readonly type: 'client-component';
  readonly componentId: string;
  readonly props: SerializableProps;
  /** Names of the server capabilities granted by the rendering server component. */
  readonly serverMethods?: readonly string[];
  readonly children: readonly HostNodeSnapshot[];
}

/** A serializable Host Tree node. */
export type HostNodeSnapshot = ElementNodeSnapshot | ClientComponentNodeSnapshot | TextNodeSnapshot;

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
  Schema.Struct({
    id: Schema.String,
    type: Schema.Literal('client-component'),
    componentId: Schema.String,
    props: Schema.Record(Schema.String, SerializableValueSchema),
    serverMethods: Schema.optionalKey(Schema.Array(Schema.String)),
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
