import type { JsonValue } from "./json";
import { toJsonValue } from "./json";

export type HostProps = Readonly<Record<string, JsonValue>>;
export type HostEventHandler = (event: unknown) => unknown;
export type HostEventHandlers = ReadonlyMap<string, HostEventHandler>;
export type ReactHostProps = Readonly<Record<string, unknown>>;

export interface NormalizedHostProps {
  readonly props: HostProps;
  readonly handlers: HostEventHandlers;
}

export function normalizeHostProps(input: ReactHostProps): NormalizedHostProps {
  const props: Record<string, JsonValue> = {};
  const handlers = new Map<string, HostEventHandler>();

  for (const [key, value] of Object.entries(input)) {
    if (key === "children" || key === "ref" || value === undefined) {
      continue;
    }

    if (isEventHandlerName(key)) {
      if (value === null) {
        continue;
      }

      if (typeof value !== "function") {
        throw new TypeError(`${key} must be an event handler function`);
      }

      handlers.set(key, value as HostEventHandler);
      continue;
    }

    props[key] = toJsonValue(value, key);
  }

  return { props, handlers };
}

function isEventHandlerName(name: string): boolean {
  return /^on[A-Z]/.test(name);
}
