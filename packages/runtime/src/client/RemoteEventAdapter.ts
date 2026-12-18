import type { SyntheticEvent } from 'react';

import type { ReactEventPropName } from '../protocol/HostTreeSchema.js';
import { type ClientEventMessage, PROTOCOL_VERSION } from '../protocol/MessageSchema.js';
import type { RemoteEventPayload, RemoteEventTarget } from '../protocol/RemoteEventSchema.js';

/**
 * Sends a serialized browser event to the server runtime.
 */
export type RemoteEventSender = (message: ClientEventMessage) => void;

interface EventTargetLike {
  readonly tagName?: string;
  readonly value?: unknown;
  readonly checked?: unknown;
  readonly multiple?: unknown;
  readonly name?: unknown;
  readonly type?: unknown;
  readonly selectedOptions?: ArrayLike<{ readonly value: string }>;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
}

interface MouseEventLike {
  readonly button?: number;
  readonly buttons?: number;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

interface InputEventLike {
  readonly data?: string | null;
  readonly inputType?: string;
  readonly isComposing?: boolean;
}

interface SubmitEventLike {
  readonly submitter?: EventTargetLike | null;
}

interface KeyboardEventLike {
  readonly key?: string;
  readonly code?: string;
  readonly repeat?: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

/**
 * Creates a browser event handler for one server-side React event binding.
 *
 * @param bindingId The Host Tree event binding identifier.
 * @param propName The React event prop represented by the binding.
 * @param send Sends the serialized event to the server.
 * @returns A React event handler that forwards the browser event.
 */
export const createRemoteEventHandler = (
  bindingId: string,
  propName: ReactEventPropName,
  send: RemoteEventSender
): ((event: SyntheticEvent) => void) => {
  return (event) => {
    // A server-handled form submission must never trigger a native document navigation.
    if (propName === 'onSubmit') {
      event.preventDefault();
    }

    const payload = serializeRemoteEvent(propName, event);

    send({
      protocolVersion: PROTOCOL_VERSION,
      type: 'client-event',
      bindingId,
      event: payload,
    });
  };
};

/**
 * Converts a React synthetic event into the corresponding protocol payload.
 *
 * @param propName The React event prop.
 * @param event The browser event wrapped by React.
 * @returns The serializable remote event.
 */
const serializeRemoteEvent = (propName: ReactEventPropName, event: SyntheticEvent): RemoteEventPayload => {
  const target = serializeTarget(event.target);
  const currentTarget = serializeTarget(event.currentTarget);
  const nativeEvent: unknown = event.nativeEvent;

  switch (propName) {
    case 'onClick': {
      const mouse = nativeEvent as MouseEventLike;

      return {
        type: 'click',
        target,
        currentTarget,
        button: mouse.button ?? 0,
        buttons: mouse.buttons ?? 0,
        clientX: mouse.clientX ?? 0,
        clientY: mouse.clientY ?? 0,
        altKey: mouse.altKey ?? false,
        ctrlKey: mouse.ctrlKey ?? false,
        metaKey: mouse.metaKey ?? false,
        shiftKey: mouse.shiftKey ?? false,
      };
    }

    case 'onInput': {
      const input = nativeEvent as InputEventLike;

      return {
        type: 'input',
        target,
        currentTarget,
        data: input.data ?? null,
        inputType: input.inputType ?? '',
        isComposing: input.isComposing ?? false,
      };
    }

    case 'onChange':
      return {
        type: 'change',
        target,
        currentTarget,
      };

    case 'onSubmit': {
      const submit = nativeEvent as SubmitEventLike;

      return {
        type: 'submit',
        target,
        currentTarget,
        submitter: serializeOptionalTarget(submit.submitter),
      };
    }

    case 'onKeyDown':
    case 'onKeyUp': {
      const keyboard = nativeEvent as KeyboardEventLike;

      return {
        type: propName === 'onKeyDown' ? 'keydown' : 'keyup',
        target,
        currentTarget,
        key: keyboard.key ?? '',
        code: keyboard.code ?? '',
        repeat: keyboard.repeat ?? false,
        altKey: keyboard.altKey ?? false,
        ctrlKey: keyboard.ctrlKey ?? false,
        metaKey: keyboard.metaKey ?? false,
        shiftKey: keyboard.shiftKey ?? false,
      };
    }
  }
};

/**
 * Extracts serializable information from a DOM event target.
 *
 * Uses structural inspection instead of DOM global types, so this module
 * can be type-checked without including the DOM library in the runtime
 * TypeScript configuration.
 *
 * @param input The event target.
 * @returns The target snapshot used by the remote event protocol.
 */
const serializeTarget = (input: unknown): RemoteEventTarget => {
  if (input === null || typeof input !== 'object') {
    throw new Error('A remote event target must be an object.');
  }

  const value = input as EventTargetLike;

  const nodeId = value.getAttribute?.('data-rlv-node-id');

  if (nodeId === null || nodeId === undefined) {
    throw new Error('A remote event target is missing its Host Tree node identifier.');
  }

  const tagName = value.tagName;

  if (typeof tagName !== 'string') {
    throw new Error('A remote event target is missing its tag name.');
  }

  const selectedValues =
    tagName.toLowerCase() === 'select' && value.multiple === true && value.selectedOptions !== undefined
      ? Array.from(value.selectedOptions, (option) => option.value)
      : undefined;

  return {
    nodeId,
    tagName: tagName.toLowerCase(),
    ...(value.hasAttribute?.('name') ? { name: String(value.name ?? '') } : {}),
    ...(typeof value.type === 'string' ? { type: value.type } : {}),
    ...(typeof value.value === 'string' ? { value: value.value } : {}),
    ...(typeof value.checked === 'boolean' ? { checked: value.checked } : {}),
    ...(typeof value.multiple === 'boolean' ? { multiple: value.multiple } : {}),
    ...(selectedValues === undefined ? {} : { selectedValues }),
  };
};

/**
 * Serializes an optional event target when it belongs to the Host Tree.
 * Native submit buttons do not need their own event binding, so they may not
 * have a Host Tree node identifier. In that case the submitter is omitted.
 *
 * @param input The optional native event target.
 * @returns The serialized target, or null when it is not represented in the Host Tree.
 */
const serializeOptionalTarget = (input: unknown): RemoteEventTarget | null => {
  if (input === null || typeof input !== 'object') {
    return null;
  }

  const value = input as EventTargetLike;

  if (value.getAttribute?.('data-rlv-node-id') == null) {
    return null;
  }

  return serializeTarget(input);
};
