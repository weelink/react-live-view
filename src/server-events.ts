/**
 * Adds React-compatible event methods to normalized JSON event data.
 *
 * This is not a full SyntheticEvent. Browser defaults must already have been
 * handled declaratively: the browser runtime prevents registered submit events
 * before queueing them, so calling preventDefault in a submit handler is safe.
 * For other event types it cannot retroactively undo the browser default.
 */
export function createServerEvent(data: unknown): unknown {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }

  let defaultPrevented =
    "defaultPrevented" in data && Boolean(data.defaultPrevented);
  let propagationStopped = false;

  return {
    ...data,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault() {
      defaultPrevented = true;
    },
    isDefaultPrevented() {
      return defaultPrevented;
    },
    stopPropagation() {
      propagationStopped = true;
    },
    isPropagationStopped() {
      return propagationStopped;
    },
    persist() {
      // Server event facades are not pooled.
    },
  };
}
