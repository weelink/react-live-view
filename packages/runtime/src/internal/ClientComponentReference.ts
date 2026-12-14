import { Component, type ComponentClass, createElement } from 'react';

/**
 * Host element used internally to represent a client component in the
 * server-rendered Host Tree.
 *
 * @internal
 */
export const CLIENT_COMPONENT_TAG = 'rlv-client-component';

type ClientComponentReferenceProps = Readonly<Record<string, unknown>>;

type ClientComponentReferenceClass = ComponentClass<ClientComponentReferenceProps> & {
  readonly componentId: string;
};

/**
 * Base class for server-side client component references.
 *
 * @internal
 */
class ClientComponentReferenceBase extends Component<ClientComponentReferenceProps> {
  static readonly componentId: string;

  override render() {
    return createElement(CLIENT_COMPONENT_TAG, {
      ...this.props,
      componentId: (this.constructor as typeof ClientComponentReferenceBase).componentId,
    });
  }
}

/**
 * Creates a server-side reference to a component that will be loaded
 * and rendered by the browser.
 *
 * The reference itself does not execute the client component. It emits
 * an internal Host Tree marker instead.
 *
 * @param componentId Stable browser-resolvable identifier for the module
 * and export.
 * @returns A component reference that can be used in the server React tree.
 * @internal
 */
export const createClientComponentReference = (componentId: string): ClientComponentReferenceClass => {
  class Reference extends ClientComponentReferenceBase {
    static override readonly componentId = componentId;
  }

  return Reference;
};
