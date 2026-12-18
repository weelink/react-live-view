# Session-scoped server actions

Status: proposed design

## Purpose

Client Components execute in the browser. Their hooks and event handlers receive real browser React events and manage local interaction state. A Client Component must be able to request server work without turning its browser event handler into a remote event handler.

A server action is an explicit, allowlisted call from a browser Session to application code on the server. It is not a serialized React event and it does not move a Client Component or its imports back to the server.

## Goals

- Call an explicitly registered server operation from a Client Component.
- Preserve the browser/server execution boundary established by the "use client" directive.
- Keep calls scoped to the calling browser Session and its active connection.
- Support typed input and result values that cross the existing JSON protocol.
- Make failures observable as rejected promises in the browser.
- Keep authorization, validation, side effects, and persistence in application code.
- Reuse the existing WebSocket, protocol validation, Session lifecycle, and Effect supervision.

## Non-goals for the first version

- Automatic "use server" module transformation or compiler-generated references.
- Arbitrary closure serialization, captured variables, or passing functions across the wire.
- Server Components/RSC semantics.
- Durable jobs, exactly-once execution, or replay after a browser disconnect.
- Automatic authorization inferred from the action ID.
- Streaming results, progress events, or subscriptions.

## Proposed public API

A Client Component obtains a typed remote function through a hook:

~~~tsx
'use client';

import { useServerAction } from '@react-live-view/runtime/client';

type SendMessageInput = { text: string };
type SendMessageResult = { messageId: string };

export function Composer() {
  const sendMessage = useServerAction<SendMessageInput, SendMessageResult>('chat.send');

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = await sendMessage({ text: 'Hello' });
    console.log(result.messageId);
  }

  return <form onSubmit={handleSubmit}>{/* local client UI */}</form>;
}
~~~

The server registers the implementation when creating the document handler:

~~~ts
const handler = createDocumentHandler({
  App,
  serverActions: {
    'chat.send': async (input, context) => {
      // Validate input and authorize this operation.
      // context contains trusted server-side Session identity.
      return { messageId: await saveMessage(input, context.userId) };
    },
  },
});
~~~

The Vite integration exposes the same serverActions option and passes it to createDocumentHandler. Action IDs are stable application-defined strings. Only IDs present in the server registry are callable.

The hook is intentionally the browser API: it is only usable inside the Client Component React tree, and it returns a promise-based function. It does not expose a server event or a browser event object to server code.

## Protocol

Add two protocol messages:

- server-action-call: callId, actionId, and JSON-compatible input.
- server-action-result: callId and either a JSON-compatible result or a sanitized error.

The server validates every message with the same strict protocol decoder used by existing messages. Unknown fields are rejected. The existing one-megabyte protocol-message limit applies to both inputs and results.

The server must look up actionId in the configured registry. It must never resolve arbitrary module paths, property paths, or function names supplied by the browser.

The browser maintains a pending-call map keyed by a random call ID. Results settle only the matching pending promise. Unknown, duplicate, or late results are ignored and reported diagnostically rather than being dispatched to application code.

## Session and execution semantics

- A call is accepted only from the currently attached connection lease for that Session.
- The action executes with the trusted userId resolved from the original HTTP request, plus the Session ID. Neither identity is accepted from the browser message.
- The action runs in the owning Session's Effect scope, so Session disposal interrupts/cleans up supervised work according to the action's async behavior.
- Each call is independent of React rendering. A call does not implicitly trigger a render; server React state changes made by the action or by application-owned state mechanisms can render as usual.
- A disconnected browser rejects its outstanding promises. The first version does not automatically retry calls after reconnect because the server may already have performed a side effect before the connection was lost.
- Calls are not exactly-once. Applications must use idempotency keys when retrying a business operation at the application layer.

## Input, result, and error contract

Inputs and results must be finite JSON-compatible values: null, booleans, finite numbers, strings, arrays, and plain records composed recursively from those values. Functions, symbols, BigInts, class instances, cyclic values, and undefined are not supported as top-level or nested protocol values.

The generic TypeScript parameters on useServerAction<Input, Output>() provide compile-time ergonomics only. They are not runtime validation. Applications must validate untrusted input at the action boundary before using it.

Successful actions return their result to the matching browser promise. Failures are logged through the configured runtime error reporter and returned as a generic serializable error envelope. Internal exception messages and stack traces must not be sent to the browser by default.

## Security requirements

- The action registry is the server-side allowlist; a client-provided action ID is never sufficient authorization.
- Every action must authorize the current user and validate its input.
- The server derives user identity from resolveUser; the browser cannot override it.
- Session lease validation prevents stale/replaced sockets from dispatching calls.
- Enforce bounded message sizes, bounded concurrent calls, and a bounded pending-call count.
- Never expose server action implementations or their transitive imports in the client bundle.
- Treat all call inputs as untrusted, even when TypeScript types match.

## Open implementation decisions

1. **Concurrency limit:** choose a small per-Session in-flight limit and reject excess calls with a stable error code. Do not silently drop calls.
2. **Disconnect race:** if a call completes after the connection is replaced, discard its result; the browser has already rejected the old pending promise. Do not send the result to the replacement connection unless a future request-correlation/recovery protocol explicitly supports it.
3. **Error codes:** define a small stable set (unknown action, invalid input, too many in-flight calls, action failed, connection lost) while keeping server exception details private.
4. **Context shape:** start with trusted sessionId and userId. Do not pass mutable renderer internals or raw transport objects to actions.
5. **Registry mutability:** treat the action registry as immutable for a handler lifetime. Development HMR can replace it only through a deliberate handler update path.

## Implementation sequence

1. Add protocol schemas and round-trip/negative validation tests.
2. Add the typed browser hook and pending-call lifecycle tests, including disconnect and stale-result behavior.
3. Add a Session-scoped server registry/dispatcher with lease validation, concurrency limits, and sanitized failures.
4. Wire serverActions through createDocumentHandler and the Vite plugin.
5. Add a browser integration test that submits a Client Component form, invokes a server action, receives a result, and confirms the form event itself never crosses the remote-event protocol.
6. Document authorization, validation, idempotency, and disconnect semantics in the public API docs.

## Relationship to remote React events

Remote React events remain the mechanism for Server Component event handlers. A Client Component's local handler is not forwarded as a client-event. When it needs server work, it explicitly calls a server action. This keeps the two execution models separate and prevents preventDefault() or other browser-only event methods from crossing the network boundary.
