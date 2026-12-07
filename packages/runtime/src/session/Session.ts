import type { SessionId } from './SessionId.js';

/**
 * Represents one isolated application session.
 *
 * A session owns its persistent React tree and application state.
 * Its lifetime is independent of any individual transport connection.
 */
export interface Session {
  /** The unique identifier of this session. */
  readonly id: SessionId;
}
