import type { ReactEventPropName } from '../protocol/HostTreeSchema.js';

const supportedReactEventProps: ReadonlySet<string> = new Set([
  'onClick',
  'onInput',
  'onChange',
  'onSubmit',
  'onKeyDown',
  'onKeyUp',
]);

/**
 * Checks whether a React event prop is supported by the remote event protocol.
 *
 * This adapter deliberately does not map React props to native browser event
 * names. React DOM performs that mapping in the browser runtime.
 *
 * @param propName The React event prop name to check.
 * @returns Whether the prop is supported.
 */
export const isSupportedReactEventProp = (propName: string): propName is ReactEventPropName =>
  supportedReactEventProps.has(propName);
