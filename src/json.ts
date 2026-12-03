/** JSON-compatible values allowed in snapshots, mutations, and browser events. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * Validates and clones an unknown value into the protocol's JSON subset.
 *
 * Only finite numbers, plain objects, arrays, and primitive JSON values are
 * accepted. Undefined object properties are omitted. The path is included in
 * validation errors to identify the offending prop or event field.
 */
export function toJsonValue(value: unknown, path: string): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${path} must contain only finite numbers`);
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry, index) => toJsonValue(entry, `${path}[${index}]`));
  }

  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value) as object | null;

    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`${path} must contain only plain objects`);
    }

    const result: Record<string, JsonValue> = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        result[key] = toJsonValue(entry, `${path}.${key}`);
      }
    }

    return result;
  }

  throw new TypeError(`${path} is not JSON-serializable`);
}

/** Creates a detached copy so later mutations cannot alter a published snapshot. */
export function cloneJsonValue<T extends JsonValue>(value: T): T {
  return structuredClone(value);
}
