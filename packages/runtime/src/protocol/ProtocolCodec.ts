import { decodeProtocolMessage, type ProtocolMessage } from './MessageSchema.js';

/**
 * Result of decoding or encoding a protocol message.
 */
export type ProtocolCodecResult<T> =
  | {
      readonly ok: true;
      readonly value: T;
    }
  | {
      readonly ok: false;
      readonly error: Error;
    };

/**
 * Parses and validates a protocol message received as JSON text.
 *
 * JSON parsing and protocol validation are deliberately kept together
 * so callers cannot accidentally process unvalidated message data.
 *
 * @param input The JSON text received from the transport.
 * @returns The validated protocol message or an error.
 */
export const decodeProtocolMessageJson = (input: string): ProtocolCodecResult<ProtocolMessage> => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(input);
  } catch (error) {
    return {
      ok: false,
      error: new Error('Invalid protocol JSON.', { cause: error }),
    };
  }

  return decodeProtocolMessage(parsed);
};

/**
 * Validates and serializes a protocol message as JSON text.
 *
 * Validation is performed even though the input is statically typed.
 * This protects the transport boundary against invalid runtime values
 * and unsafe type assertions.
 *
 * @param message The protocol message to serialize.
 * @returns JSON text or a validation/serialization error.
 */
export const encodeProtocolMessageJson = (message: ProtocolMessage): ProtocolCodecResult<string> => {
  const validated = decodeProtocolMessage(message);

  if (!validated.ok) {
    return validated;
  }

  try {
    const serialized = JSON.stringify(validated.value);

    if (serialized === undefined) {
      return {
        ok: false,
        error: new Error('Protocol message could not be serialized as JSON.'),
      };
    }

    return {
      ok: true,
      value: serialized,
    };
  } catch (error) {
    return {
      ok: false,
      error: new Error('Protocol message could not be serialized as JSON.', {
        cause: error,
      }),
    };
  }
};
