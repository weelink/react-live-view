const browserEventsByHandler: Readonly<Record<string, string>> = {
  onChange: "change",
  onClick: "click",
  onInput: "input",
  onKeyDown: "keydown",
  onKeyUp: "keyup",
  onSubmit: "submit",
};

export function browserEventForHandler(handlerName: string): string {
  const browserEvent = browserEventsByHandler[handlerName];

  if (browserEvent === undefined) {
    throw new Error(`Unsupported React event handler: ${handlerName}`);
  }

  return browserEvent;
}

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
