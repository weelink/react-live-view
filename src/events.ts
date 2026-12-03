/**
 * Central mapping between React handler props and browser event names.
 *
 * Only events in this map are currently supported by the server renderer.
 */
const browserEventsByHandler: Readonly<Record<string, string>> = {
  onChange: "change",
  onClick: "click",
  onInput: "input",
  onKeyDown: "keydown",
  onKeyUp: "keyup",
  onSubmit: "submit",
};

/** Returns the browser event for a React handler, or rejects unsupported handlers. */
export function browserEventForHandler(handlerName: string): string {
  const browserEvent = browserEventsByHandler[handlerName];

  if (browserEvent === undefined) {
    throw new Error(`Unsupported React event handler: ${handlerName}`);
  }

  return browserEvent;
}

/** Finds the React handler prop registered for a browser event name. */
export function handlerForBrowserEvent(
  browserEvent: string,
): string | undefined {
  for (const [handlerName, eventName] of Object.entries(
    browserEventsByHandler,
  )) {
    if (eventName === browserEvent) {
      return handlerName;
    }
  }

  return undefined;
}
