export type {
  DocumentHandler,
  DocumentHandlerOptions,
} from './document/DocumentHandler.js';
export { createDocumentHandler } from './document/DocumentHandler.js';
export type { BootstrapPayload } from './document/DocumentRenderer.js';
export {
  DOCUMENT_PROTOCOL_VERSION,
  DocumentStructureError,
  renderDocument,
  serializeBootstrapPayload,
} from './document/DocumentRenderer.js';

export { projectHostTreeSnapshot } from './renderer/HostTreeProjection.js';
export type {
  ElementNodeSnapshot,
  EventBindingSnapshot,
  HostNodeSnapshot,
  HostTreeSnapshot,
  SerializableProps,
  SerializableValue,
  TextNodeSnapshot,
} from './renderer/HostTreeSnapshot.js';
export { createHostTreeSnapshot, HostTreeSnapshotError } from './renderer/HostTreeSnapshot.js';
export type {
  ReactRenderer,
  ReactRendererOptions,
} from './renderer/ReactRenderer.js';
export { createReactRenderer } from './renderer/ReactRenderer.js';

export type { Session } from './session/Session.js';
export type { SessionId } from './session/SessionId.js';
export { SessionManager } from './session/SessionManager.js';
