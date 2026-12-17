import type { TimeZone } from './timeZones.js';

export const workspaces = ['Inbox', 'Projects', 'Reports'] as const;
export type Workspace = (typeof workspaces)[number];

export interface TimezoneUpdate {
  readonly id: string;
  readonly timeZone: TimeZone;
}

export interface ChatSubmission {
  readonly id: string;
  readonly body: string;
  readonly kind: 'chat' | 'question';
}

export interface ChatSubmissionResult {
  readonly id: string;
  readonly status: 'accepted' | 'rejected';
  readonly message?: string;
}

export interface ChatMessage {
  readonly id: string;
  readonly author: string;
  readonly body: string;
  readonly kind: ChatSubmission['kind'];
  readonly createdAt: string;
}

export type TimezoneAction = {
  readonly type: 'set';
  readonly timeZone: TimeZone;
};

export const timezoneReducer = (state: TimeZone, action: TimezoneAction): TimeZone =>
  state === action.timeZone ? state : action.timeZone;

export type WorkspaceAction = {
  readonly type: 'select';
  readonly workspace: Workspace;
};

export const workspaceReducer = (state: Workspace, action: WorkspaceAction): Workspace =>
  state === action.workspace ? state : action.workspace;

export type ChatAction = {
  readonly type: 'message-added';
  readonly message: ChatMessage;
};

const MAX_CHAT_MESSAGES = 100;

export const chatReducer = (state: readonly ChatMessage[], action: ChatAction): readonly ChatMessage[] => {
  if (state.some((message) => message.id === action.message.id)) {
    return state;
  }

  return [...state, action.message].slice(-MAX_CHAT_MESSAGES);
};
