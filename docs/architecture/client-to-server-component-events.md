# Client-to-Server Calls from Client Components

## Status

Proposed design. This document records the smallest end-to-end contract to review before implementing the protocol and public API.

## Context

A `'use client'` module executes in the browser. Its hooks and event handlers therefore use ordinary browser React semantics, including real React synthetic events and `preventDefault()`.

The server still owns the application Session and server-side React tree. A Client Component needs an explicit way to request work from that existing Session without turning the browser into a second application runtime.

The current `client-event` protocol is not that API:

- It addresses a server event handler attached to a regular Host Tree element.
- Client Component references cannot currently carry function-valued event props.
- Server event dispatch does not return an asynchronous handler result to the browser.

Synchronized state is also not a substitute. `useSyncState` replicates owner-authoritative state; `useSyncReducer` dispatches pure synchronous reducer actions. Neither represents an explicit asynchronous call to application code.

## Proposed programming model

A server component explicitly grants a Client Component a small set of server capabilities through a dedicated `server` prop.

```tsx
// Server module
<ClientComposer
  initialDraft=""
  server={{
    submit: async (draft: string) => {
      const message = await saveMessage(draft);
      return { id: message.id };
    },
  }}
/>
```

```tsx
// 'use client' module
export function ClientComposer({ server }: {
  server: { submit: (draft: string) => Promise<{ id: string }> };
}) {
  const [draft, setDraft] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = await server.submit(draft);
    // Continue with the result in the browser.
  };

  return <form onSubmit={handleSubmit}>...</form>;
}
```

The `server` prop is a capability map, not ordinary serialized data. The server retains the actual functions. The browser receives callable proxies for only the declared method names. Arguments and successful return values must be JSON-compatible and bounded by the existing protocol message size limit.

This is deliberately not a general-purpose RPC registry:
- Capabilities are declared by the server component that renders the Client Component.
- The browser cannot choose an arbitrary server function or module path.
- A call is valid only while its originating Client Component Host Tree node and capability are still present in that Session.
- The function executes in the owning Session's server-side application context.
- No capability is inferred from a client-supplied identity or user ID.

## Protocol shape

Add two protocol messages:

```ts
interface ClientCallMessage {
  protocolVersion: 1;
  type: 'client-call';
  callId: string;
  nodeId: string;
  method: string;
  args: SerializableValue[];
}

interface ClientCallResultMessage {
  protocolVersion: 1;
  type: 'client-call-result';
  callId: string;
  result?: SerializableValue;
  error?: { message: string };
}
```

The exact schema should enforce an exclusive success/error result shape. The Session is selected by the WebSocket connection, as with `client-event`; the message must not carry a Session ID.

The server resolves `nodeId + method` against the current committed Host Tree. It rejects missing nodes, non-client-component nodes, unknown methods, invalid arguments, and stale connection leases. It then invokes the retained function. Promise-returning functions are supported.

The response is sent only to the active connection lease that originated the call. A handler rejection becomes a bounded, sanitized error result; it must not terminate the Session. The server reports the original error through its normal error reporter.

## Lifecycle and concurrency

- Calls are independent messages, processed in received order at the Session connection boundary.
- As with existing server event handlers, asynchronous application work may overlap; the framework does not silently serialize, cancel, debounce, or retry it.
- A call result is delivered only if the originating connection lease is still active.
- Pending browser promises reject when their transport is closed or replaced. Calls are not replayed after reconnect.
- A stale call after a component unmount or capability removal is rejected.
- The server validates message size and serializability before invoking application code.
- The browser limits outstanding calls and rejects locally when that limit is reached; the exact limit should be shared with the existing bounded transport policy.

## Host Tree representation

The Client Component snapshot needs to carry the names of its server capabilities, never function bodies:

```ts
interface ClientComponentNodeSnapshot {
  id: string;
  type: 'client-component';
  componentId: string;
  props: SerializableProps;
  serverMethods: readonly string[];
  children: readonly HostNodeSnapshot[];
}
```

The server renderer retains the method implementations against the client-component node. Host Tree commits must update the method-name list atomically with the component's serializable props. The browser projection injects proxies bound to that node ID and method list.

Function-valued props outside this explicit `server` capability map remain invalid. Ordinary server-rendered DOM event bindings retain their existing `client-event` semantics.

## Vertical acceptance test

The first implementation should prove one complete path, rather than introducing a broad API surface:

1. A server-rendered page includes a Client Component with one `server.submit` capability.
2. The Client Component loads and its local form handler receives a real browser React event.
3. The handler calls `preventDefault()` and invokes `await server.submit('hello')`.
4. The browser sends one validated `client-call` message with the component node ID, method name, call ID, and serializable arguments.
5. The Session resolves the method from the current Host Tree and invokes the original server function.
6. The server function awaits asynchronous work, updates server-owned React state, and returns a serializable result.
7. The browser receives the matching result; the normal Host Tree commit updates the rendered page.
8. Tests prove that an unknown method, removed component node, malformed arguments, and obsolete connection lease cannot invoke the function.

The test must run through the real Vite Client Component transform, browser projection, WebSocket protocol, Session dispatch, React renderer, and Host Tree update path. A mock-only protocol test is not sufficient.

## Explicit non-goals

This proposal does not:
- Change the meaning or ownership rules of `useSyncState` or `useSyncReducer`.
- Make every Client Component event a server event.
- Serialize arbitrary functions or callbacks into Host Tree props.
- Add a second React application or server runtime in the browser.
- Add durable delivery, retries, offline queues, cancellation, or implicit concurrency control.
- Replace ordinary server-side React event handlers.

## Open implementation checks

Before implementation, inspect and test the exact integration points for:
- Retaining and updating capability functions on client-component Host Tree nodes.
- Including method names in snapshots and Host Tree diffs.
- Dispatching calls under the current Session connection lease.
- Returning results without blocking subsequent incoming messages.
- Rejecting pending browser promises on close/reconnect.
- Preserving the existing 1 MiB protocol message limit and bounded queue/backpressure guarantees.
