import type { JsonValue } from "./json";

/**
 * Converts a browser Event into JSON-safe data for the server event facade.
 *
 * Keyboard, mouse, form-control, and form-data fields are selected explicitly;
 * native Event objects and DOM nodes never cross the protocol boundary. File
 * values are currently omitted from form data.
 */
export function normalizeBrowserEvent(event: Event): JsonValue {
  const normalized: Record<string, JsonValue> = {
    type: event.type,
    defaultPrevented: event.defaultPrevented,
    timeStamp: event.timeStamp,
  };
  const target = normalizeEventTarget(event.target);

  if (target !== undefined) {
    normalized.target = target;
  }

  if (event instanceof KeyboardEvent) {
    normalized.key = event.key;
    normalized.code = event.code;
    normalized.altKey = event.altKey;
    normalized.ctrlKey = event.ctrlKey;
    normalized.metaKey = event.metaKey;
    normalized.shiftKey = event.shiftKey;
  }

  if (event instanceof MouseEvent) {
    normalized.button = event.button;
    normalized.buttons = event.buttons;
    normalized.clientX = event.clientX;
    normalized.clientY = event.clientY;
    normalized.altKey = event.altKey;
    normalized.ctrlKey = event.ctrlKey;
    normalized.metaKey = event.metaKey;
    normalized.shiftKey = event.shiftKey;
  }

  if (event.type === "submit" && event.target instanceof HTMLFormElement) {
    normalized.formData = normalizeFormData(event.target);
  }

  return normalized;
}

function normalizeEventTarget(
  target: EventTarget | null,
): Record<string, JsonValue> | undefined {
  if (!(target instanceof Element)) {
    return undefined;
  }

  const normalized: Record<string, JsonValue> = {
    id: target.id,
    tagName: target.tagName,
  };

  if ("name" in target) {
    normalized.name = String(target.name);
  }

  if ("value" in target) {
    normalized.value = String(target.value);
  }

  if ("checked" in target) {
    normalized.checked = Boolean(target.checked);
  }

  return normalized;
}

function normalizeFormData(form: HTMLFormElement): Record<string, JsonValue> {
  const normalized: Record<string, JsonValue> = {};

  for (const [key, value] of new FormData(form).entries()) {
    if (typeof value !== "string") {
      continue;
    }

    const previous = normalized[key];

    if (previous === undefined) {
      normalized[key] = value;
    } else if (Array.isArray(previous)) {
      normalized[key] = [...previous, value];
    } else {
      normalized[key] = [previous, value];
    }
  }

  return normalized;
}
