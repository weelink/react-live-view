# Client-to-Server Calls from Client Components

## Status

Implemented as a vertical slice in this pull request. The API is an explicit capability map on a server-rendered Client Component. It uses the existing Session WebSocket and does not introduce a second browser-side application runtime.

## Context

A `'use client'` module executes in the browser. Its hooks and event handlers therefore use ordinary browser React semantics, including real React synthetic events and `preventDefault()`.

The server still owns the application Session and server-side React tree. A Client Component needs an explicit way to request work from that existing Session without turning the browser into a second application runtime.

The existing `client-event` protocol addresses a server event handler attached to a regular Host Tree element. It does not provide asynchronous return values to Client Components. Synchronized state is also not a substitute: `useSyncState` replicates owner-authoritative state, while `useSyncReducer` dispatches pure synchronous reducer actions.

## Programming model

A server component explicitly grants a Client Component a small set of server capabilities through a dedicated `server` prop.

```tsx
// Server module
<ClientComposer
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
  const [draft, setDraft] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = await server.submit(draft);
    // Continue with the result in the browser.
  };

  return <form onSubmit={handleSubmit}>...</form>;
}
```

The `server` prop is not ordinary serialized data. The server retains the actual functions on the Client Component's Host Tree node. The browser receives callable proxies for only the declared method names. Successful return values must be JSON-serializable; an `undefined` return is represented as `null`.

This is deliberately not a general-purpose RPC registry:
- Capabilities are declared by the server component that renders the Client Component.
- Method names are own properties matching `[A-Za-z][A-Za-z0-9_]{0,63}`; accessor properties and non-function values are rejected.
- The browser cannot choose an arbitrary server function or module path.
- A call is valid only while its originating Client Component Host Tree node and capability are still present in that Session.
- The function executes in the owning Session's server-side application context.
- No capability is inferred from a client-supplied identity or user ID.

## Protocol

The browser sends a `client-call` request containing its call ID, originating Client Component node ID, granted method name and arguments. The server replies with a matching `client-call-result` containing exactly one of a serializable result or a sanitized error.

The protocol decoder validates message shape, method names, node/call ID bounds, and a maximum of 32 arguments. Each protocol message is limited to 1 MiB. The browser also limits the number of outstanding calls to 64. Server results are checked against the same 1 MiB message limit before they are queued for transport. Call arguments are untrusted browser input; server capability implementations must validate and authorize them rather than relying on TypeScript types.

The Session is selected by the WebSocket connection, as with `client-event`; a call does not carry a Session ID. The server resolves `nodeId + method` against the current committed Host Tree. Missing nodes, non-client-component nodes, unknown methods, malformed arguments, and stale connection leases cannot invoke application code.

The response is sent only to the active connection lease that originated the call. A handler rejection becomes a bounded, sanitized error result and does not terminate the Session. The original error is reported through the normal server error reporter.

## Host Tree representation

Client Component snapshots carry the names of their server capabilities, never the function bodies. The optional `serverMethods` field is omitted when the component has no server capabilities.

The server renderer retains the method implementations against the client-component node. Host Tree commits update the method-name list along with the component's serializable props. The browser projection injects proxies bound to that node ID and method list. Function-valued props outside the explicit `server` capability map remain invalid; ordinary server-rendered DOM event bindings retain their existing `client-event` semantics.

## Lifecycle and concurrency

- Calls are invoked in the order received by the Session connection loop.
- As with existing server event handlers, asynchronous application work may overlap; the framework does not silently serialize, debounce, retry, or cancel it.
- A call result is delivered only if the originating connection lease is still active.
- Pending browser promises reject when their connection closes or is replaced. Calls are not replayed after reconnect.
- Pending browser promises also reject when the originating component or granted method is removed from the current Host Tree.
- If the component is removed while application work is still running, that work is not cancelled; its result is discarded and the browser receives no successful result.
- The browser rejects locally when its 64-call pending limit is reached or when the message cannot be serialized/sent.
- Server call work is supervised by the Session scope and does not block processing of subsequent incoming WebSocket messages.

## Vertical acceptance test

The Vite/Chromium integration test exercises the complete path:

1. A server-rendered page includes a Client Component with one `server.submit` capability.
2. The Client Component loads and its local form handler receives a real browser React event.
3. The handler calls `preventDefault()` and invokes `await server.submit('hello from client')`.
4. The browser sends one validated `client-call` message with the component node ID, method name, call ID and serializable arguments.
5. The Session resolves the method from the current Host Tree and invokes the original server function.
6. The server function awaits asynchronous work, updates server-owned React state and returns a serializable result.
7. The browser receives the matching result, and the normal Host Tree commit updates the page.

Runtime tests also cover server-side method retention, method replacement, unknown methods, removed nodes, asynchronous result delivery, stale connection leases, capability removal while work is pending, and malformed protocol envelopes.

## Explicit non-goals

This feature does not:
- Change the meaning or ownership rules of `useSyncState` or `useSyncReducer`.
- Make every Client Component event a server event.
- Serialize arbitrary functions or callbacks into Host Tree props.
- Add a second React application or server runtime in the browser.
- Add durable delivery, retries, offline queues, cancellation, or implicit concurrency control.
- Replace ordinary server-side React event handlers.
