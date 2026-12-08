import { Schema } from 'effect';

/**
 * Serializable information about a browser event target.
 */
export const RemoteEventTargetSchema = Schema.Struct({
  nodeId: Schema.String,
  tagName: Schema.String,
  name: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  checked: Schema.optionalKey(Schema.Boolean),
  multiple: Schema.optionalKey(Schema.Boolean),
  selectedValues: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** A browser event target snapshot. */
export type RemoteEventTarget = typeof RemoteEventTargetSchema.Type;

/**
 * Shared fields of a remote browser event.
 */
const RemoteEventFields = {
  target: RemoteEventTargetSchema,
  currentTarget: RemoteEventTargetSchema,
};

/**
 * Serializable representation of a native browser click event.
 */
export const RemoteMouseEventSchema = Schema.Struct({
  type: Schema.Literal('click'),
  ...RemoteEventFields,
  button: Schema.Finite,
  buttons: Schema.Finite,
  clientX: Schema.Finite,
  clientY: Schema.Finite,
  altKey: Schema.Boolean,
  ctrlKey: Schema.Boolean,
  metaKey: Schema.Boolean,
  shiftKey: Schema.Boolean,
});

/**
 * Serializable representation of a native browser input event.
 */
export const RemoteInputEventSchema = Schema.Struct({
  type: Schema.Literal('input'),
  ...RemoteEventFields,
  data: Schema.NullOr(Schema.String),
  inputType: Schema.String,
  isComposing: Schema.Boolean,
});

/**
 * Serializable representation of a native browser change event.
 */
export const RemoteChangeEventSchema = Schema.Struct({
  type: Schema.Literal('change'),
  ...RemoteEventFields,
});

/**
 * Serializable representation of a native browser submit event.
 */
export const RemoteSubmitEventSchema = Schema.Struct({
  type: Schema.Literal('submit'),
  ...RemoteEventFields,
  submitter: Schema.NullOr(RemoteEventTargetSchema),
});

/**
 * Serializable representation of a native browser keyboard event.
 */
export const RemoteKeyboardEventSchema = Schema.Struct({
  type: Schema.Literals(['keydown', 'keyup']),
  ...RemoteEventFields,
  key: Schema.String,
  code: Schema.String,
  repeat: Schema.Boolean,
  altKey: Schema.Boolean,
  ctrlKey: Schema.Boolean,
  metaKey: Schema.Boolean,
  shiftKey: Schema.Boolean,
});

/**
 * Schema for all supported remote browser event payloads.
 */
export const RemoteEventSchema = Schema.Union([
  RemoteMouseEventSchema,
  RemoteInputEventSchema,
  RemoteChangeEventSchema,
  RemoteSubmitEventSchema,
  RemoteKeyboardEventSchema,
]);

/** A serializable browser event payload. */
export type RemoteEventPayload = typeof RemoteEventSchema.Type;

/**
 * Decodes an unknown value as a remote browser event.
 *
 * Unknown object properties are rejected instead of silently discarded.
 */
export const decodeRemoteEvent = Schema.decodeUnknownResult(RemoteEventSchema, {
  onExcessProperty: 'error',
});

/** A serializable browser click event. */
export type RemoteMouseEvent = typeof RemoteMouseEventSchema.Type;

/** A serializable browser input event. */
export type RemoteInputEvent = typeof RemoteInputEventSchema.Type;

/** A serializable browser change event. */
export type RemoteChangeEvent = typeof RemoteChangeEventSchema.Type;

/** A serializable browser submit event. */
export type RemoteSubmitEvent = typeof RemoteSubmitEventSchema.Type;

/** A serializable browser keyboard event. */
export type RemoteKeyboardEvent = typeof RemoteKeyboardEventSchema.Type;
