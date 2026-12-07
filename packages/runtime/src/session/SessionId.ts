import { randomUUID } from 'node:crypto';

/**
 * Opaque identifier for a runtime session.
 *
 * Session identifiers are generated internally and should be treated
 * as opaque values by consumers.
 */
declare const SessionIdBrand: unique symbol;

export type SessionId = string & {
  readonly [SessionIdBrand]: 'SessionId';
};

/**
 * Generates a cryptographically random session identifier.
 *
 * @internal
 */
export const makeSessionId = (): SessionId => randomUUID() as SessionId;
