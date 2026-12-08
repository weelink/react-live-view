import type { Effect } from 'effect';

import type { ClientEventMessage } from '../protocol/MessageSchema.js';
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

  /**
   * Dispatches a validated browser event to the corresponding server handler.
   *
   * The handler is started without waiting for its asynchronous completion.
   * Any Promise returned by the handler is supervised by the Session scope.
   *
   * @param message The validated client event message.
   * @returns An Effect that performs the dispatch and starts any asynchronous
   * handler work in the Session scope.
   */
  readonly dispatchEvent: (message: ClientEventMessage) => Effect.Effect<void>;
}
