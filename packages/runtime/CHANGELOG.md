# @react-live-view/runtime

## 0.1.0

### Minor Changes

- 1328875: Add explicit asynchronous server capabilities to browser-side Client Components.
- 57693ed: Add Session-scoped URL synchronization with browser and server navigation hooks.

## 0.0.9

### Patch Changes

- 8ed8e75: Give duplicated browser tabs independent server-side Sessions while preserving Session state across reconnects from the same browser runtime.

## 0.0.8

No changes in this release.

## 0.0.7

### Patch Changes

- 8a8e986: Ignore superseded WebSocket connection attempts before they attach to a Session.

## 0.0.6

### Patch Changes

- c732d3c: Expose server-side dispatch for registered synchronized reducer bindings.
- 612dcd6: Bound WebSocket protocol messages and reducer dispatch queues, and release closed browser sockets.

## 0.0.5

### Patch Changes

- 9f0cd91: Implement application-scoped `useSyncReducer` bindings shared across all Sessions owned by a document handler.

## 0.0.4

### Patch Changes

- d191c58: Add synchronized state bindings between server and browser runtimes.

## 0.0.3

### Patch Changes

- fe8a331: Fix workspace dependency resolution in npm published packages

## 0.0.2

### Patch Changes

- 7fe6cae: Add Vite 8 support and ensure dispatched React event updates are flushed synchronously
