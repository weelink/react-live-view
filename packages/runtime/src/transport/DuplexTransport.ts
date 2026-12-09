/**
 * Transport-independent interface for a bidirectional text connection.
 *
 * A concrete adapter translates its transport API into this interface.
 * The runtime only exchanges JSON-encoded protocol messages.
 */
export interface DuplexTransport {
  /**
   * Sends a text message to the remote peer.
   *
   * @param data The JSON-encoded protocol message.
   */
  readonly send: (data: string) => void;

  /**
   * Closes the transport.
   *
   * Implementations should make this operation idempotent.
   */
  readonly close: () => void;

  /**
   * Registers a handler for incoming text messages.
   *
   * @param handler The callback receiving an incoming message.
   * @returns A function that unregisters the callback.
   */
  readonly onMessage: (handler: (data: string) => void) => () => void;

  /**
   * Registers a handler for transport closure.
   *
   * @param handler The callback invoked when the transport closes.
   * @returns A function that unregisters the callback.
   */
  readonly onClose: (handler: () => void) => () => void;

  /**
   * Registers a handler for transport errors.
   *
   * @param handler The callback receiving the transport error.
   * @returns A function that unregisters the callback.
   */
  readonly onError: (handler: (error: Error) => void) => () => void;
}
