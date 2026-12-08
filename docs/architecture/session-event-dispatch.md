# Session Event Dispatch

## Purpose

Integrate browser events with the Session's persistent server-side React tree while preserving React's event-handler programming model.

The framework should make the runtime boundary explicit rather than hiding network communication behind local React semantics.

## 1. Event handler model

Server-side React event handlers are represented in the browser by remote proxy handlers.

For example:

```tsx
<button onClick={handleClick} />;
```

Conceptually becomes:

```tsx
<button
  onClick={(event) => {
    websocket.send('click', serializeClickEvent(event));
  }}
/>;
```

The browser uses React DOM for normal event detection and dispatch. The framework does not reimplement React's event system on the server.

Each React event handler is represented independently. For example, `onClick` and `onChange` remain separate events, even when React DOM detects both in response to the same native browser event.

The server receives the corresponding remote event and invokes the original server-side handler.

## 2. Event delivery

- Each remote event is sent immediately through the WebSocket.
- No automatic event batching.
- No hidden queues or event coalescing.
- Every event is an independent protocol message.
- Events sent over the same connection are processed in their received order.

The framework does not guarantee that multiple handlers originating from one browser event are processed as one React batch or produce one React commit.

## 3. Handler execution and concurrency

- The Session starts event handlers in message-reception order.
- Asynchronous handlers may overlap.
- The Session event dispatcher must not wait for an asynchronous handler to finish before processing subsequent events.
- The framework does not automatically serialize, cancel, debounce or otherwise coordinate handlers.
- Developers decide which concurrency semantics their application requires.

React reconciliation and Host Tree commits remain internally consistent and serialized by the renderer.

## 4. Handler identity and updates

Event bindings are associated with stable Host Tree node identities and event types.

- A React rerender does not require a new event binding when the Host Tree node remains the same.
- After a successful React commit, the binding references the latest committed handler.
- Incoming events invoke the latest committed handler, not a stale closure.
- Removing a Host Tree node removes its event bindings.

## 5. Removed nodes

An incoming event references its original Host Tree node.

When processing an event, the Session checks whether the node and corresponding handler still exist.

If the node has already been removed, the event is ignored. The framework does not recreate removed component instances or invoke handlers belonging to unmounted components.

## 6. Errors

- Synchronous exceptions and rejected asynchronous handlers are handled by the framework infrastructure.
- An individual handler failure must not silently terminate the Session.
- Infrastructure-level errors are reported.
- Application-level error handling remains the developer's responsibility.
- The framework does not automatically retry handlers, reset application state or introduce an application-level error state.

## 7. Runtime and lifecycle

- Event handlers execute in the Session's server-side React tree.
- Handler execution is owned by the Session lifecycle, not the temporary WebSocket connection lifecycle.
- Disconnecting a connection does not automatically cancel already-running handlers.
- Ending the Session disposes its remaining Session-owned work.

## 8. Explicit non-goals

The initial implementation does not provide:

- Automatic batching of remote event handlers.
- Automatic handler cancellation.
- Automatic concurrency control.
- Event retries or offline event queues.
- Distributed React event propagation.
- Automatic application-level error recovery.

These capabilities may be introduced later as explicit higher-level abstractions.

## 9. Technical details still to resolve

Before implementation, the following details need to be checked against the existing protocol and renderer:

- The exact relationship between React event props, remote event types and binding IDs.
- How the browser projection installs remote proxy handlers without invoking server handlers locally.
- Which event fields are serialized for each supported React event.
- How event propagation, including capture handlers, is represented.
- How the Session resolves a binding and invokes its current handler.
- How handler execution is integrated with the Session's Effect Scope.
- How errors and defects are reported without terminating the Session.

The implementation must preserve the agreed event semantics and must not introduce additional implicit concurrency policies.
