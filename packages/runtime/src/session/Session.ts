import type { ReactRenderer } from '../renderer/ReactRenderer.js';
import type { SessionId } from './SessionId.js';

/**
 * Represents one isolated application session.
 *
 * A session owns its persistent React renderer and application state.
 * Its lifetime is independent of any individual transport connection.
 */
export interface Session {
  /** The unique identifier of this session. */
  readonly id: SessionId;

  /** The persistent React renderer owned by this session. */
  readonly renderer: ReactRenderer;
}
