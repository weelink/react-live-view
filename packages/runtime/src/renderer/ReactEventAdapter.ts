import type { NativeEventType } from '../protocol/HostTreeSchema.js';

type HostProps = Readonly<Record<string, unknown>>;

/**
 * Maps a React event prop to the corresponding native browser event.
 *
 * The mapping is intentionally limited to the event types supported by
 * the initial client-server protocol.
 *
 * @param tagName The host element tag name.
 * @param props The host element properties.
 * @param propName The React event prop name.
 * @returns The native event type, or undefined for unsupported props.
 */
export const getNativeEventType = (
  tagName: string,
  props: HostProps,
  propName: string
): NativeEventType | undefined => {
  switch (propName) {
    case 'onClick':
      return 'click';
    case 'onInput':
      return 'input';
    case 'onSubmit':
      return 'submit';
    case 'onKeyDown':
      return 'keydown';
    case 'onKeyUp':
      return 'keyup';
    case 'onChange':
      return getChangeEventType(tagName, props);
    default:
      return undefined;
  }
};

/**
 * Maps React's onChange behavior to the native event used by the element.
 *
 * Text inputs and textareas use input events. Checkbox and radio inputs
 * use click events. Select elements and other input types use change.
 *
 * @param tagName The host element tag name.
 * @param props The host element properties.
 * @returns The corresponding native event type.
 */
const getChangeEventType = (tagName: string, props: HostProps): NativeEventType => {
  const normalizedTagName = tagName.toLowerCase();

  if (normalizedTagName === 'textarea') {
    return 'input';
  }

  if (normalizedTagName === 'input') {
    const inputType = typeof props.type === 'string' ? props.type.toLowerCase() : 'text';

    if (inputType === 'checkbox' || inputType === 'radio') {
      return 'click';
    }

    if (
      inputType !== 'file' &&
      inputType !== 'button' &&
      inputType !== 'submit' &&
      inputType !== 'reset' &&
      inputType !== 'image' &&
      inputType !== 'hidden'
    ) {
      return 'input';
    }
  }

  return 'change';
};
