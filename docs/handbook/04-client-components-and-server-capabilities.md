# 04 — Client Components and server capabilities

## 1. Purpose of the client boundary

The server-first model should not force every interaction to make a network round trip. Some UI needs browser APIs, immediate local state, focus management, file selection, rich text editing or other client-only behavior.

A module marked with the use client directive becomes an explicit browser execution boundary. Its component code and the transitive modules it imports execute in the browser module graph. The rest of the application remains server-rendered by default.

This boundary is about execution location, not merely about where an event handler happens to run.

## 2. Directive semantics

The directive must appear in the module directive prologue, before imports and ordinary statements:

~~~tsx
'use client';

import { useState } from 'react';

export function SearchBox() {
  const [query, setQuery] = useState('');
  return <input value={query} onChange={(event) => setQuery(event.currentTarget.value)} />;
}
~~~

The Vite SSR transform detects the directive from the parsed module AST. The server-side module is replaced with references for its runtime exports. The original component module is not evaluated in the SSR runtime.

Current supported export behavior:

- Default exports and explicitly named runtime exports are supported.
- Type-only exports do not become component references.
- Export-star syntax is rejected; list runtime exports explicitly.
- The source module must be within the Vite project root and use a supported JS/TS module extension.
- The transform creates stable component identifiers from a project-relative module path and export name.

The server renderer receives a component-reference type, not the actual browser component function. A Server Component can import and render that reference like an ordinary component.

## 3. Transitive imports

A module imported by a Client Component is part of that component's browser dependency graph and executes in the browser when loaded through that graph. This includes hooks and helper functions imported by the Client Component.

The directive is not a magic annotation on an arbitrary hook that moves its caller to the browser. If a Server Component imports a hook module directly, the Server Component and that import path still execute on the server. To make a component and its local event handler browser-side, mark the component module with use client.

Vite builds distinct SSR and browser module graphs. A shared source module can be evaluated in different environments through different import paths. Authors should keep environment-specific dependencies inside the correct graph and avoid importing browser-only APIs into Server Components.

## 4. Server render and browser load

A Client Component node is represented in the server Host Tree with:

- Stable Host Tree node identity.
- Stable component ID.
- Serializable ordinary props.
- An optional list of granted server method names.
- Server-rendered children.

The browser receives this data in the Host Tree snapshot. During initial document projection and hydration, those children remain visible while the browser asynchronously loads the actual Client Component export. Once loaded, the browser renders the component and passes the projected server children through as its children.

This avoids requiring the browser to rerun the Server Component parent and prevents the initial HTML from disappearing while a component module is loading.

Client Components own their own React root subtrees and local browser hooks/events. They are not additional server renderer roots.

## 5. Props and boundary rules

Ordinary props crossing the server/browser boundary must be serializable using the runtime's snapshot rules: primitives, finite numbers, dense arrays and plain objects without cycles.

Server-rendered children are preserved by the projection and passed through. Do not pass server event handler functions as ordinary props to a Client Component. Function-valued event props on Client Component references are rejected by snapshot creation; define the browser event handler inside the Client Component.

The special server prop is a framework capability channel, not an ordinary serializable prop. It is injected by the browser projection and is not copied into serialized ordinary props.

## 6. Explicit server capabilities

A Client Component may need to ask the server to perform a business operation. That should be an explicit, narrow capability declared by its Server Component parent.

~~~tsx
// Server Component
<ClientComposer
  server={{
    submit: async (draft: string) => {
      const message = await saveMessage(draft);
      return { id: message.id };
    },
  }}
/>
~~~

~~~tsx
// Client Component
'use client';

interface Props {
  server: {
    submit: (draft: string) => Promise<{ id: string }>;
  };
}

export function ClientComposer({ server }: Props) {
  async function submit(draft: string) {
    const saved = await server.submit(draft);
    // Update local UI using the server result.
  }

  return null;
}
~~~

The object passed as server is interpreted specially by the runtime:

1. The real server functions are retained by the server Host Tree node.
2. Only the declared method names are written to the serializable snapshot.
3. The browser creates proxy functions scoped to that Client Component node.
4. Calling a proxy sends a client-call message containing call ID, node ID, method name and JSON-compatible arguments.
5. The Session checks its active connection lease and asks the current renderer to resolve the current committed Client Component node and method.
6. The retained server function is invoked.
7. Its result or sanitized failure is sent back to the originating current connection, if the call is still valid.

It is not a generic RPC system. The browser cannot select an arbitrary server module, path or function. A node ID and method name must refer to a currently committed Client Component node in that Session.

## 7. Capability call semantics

- Calls may be asynchronous.
- Multiple application calls may be in flight concurrently; invocation order does not imply completion order.
- The ordered WebSocket ingress loop does not wait for application Promises to finish.
- A result is returned only while the original connection is still current and the node/method is still available.
- If the connection closes, outstanding browser Promises are rejected and are not replayed after reconnect.
- If the component unmounts or its method is removed while work is pending, the result is rejected rather than delivered to a stale caller.
- A rejected server operation returns a sanitized error message. The server logs/reports the original failure; application stack traces are not sent over the protocol.
- Undefined successful results are normalized to null for protocol serialization.

Current safeguards include a maximum of 64 pending browser capability calls, a maximum argument count of 32, and the protocol's 1 MiB message limit. The current runtime does not provide cancellation, retries, deduplication, timeout policy or implicit serialization of capability operations.

## 8. Security and application responsibility

A capability is authority to invoke a function, not proof that the current user may perform its business operation. The function itself must validate arguments, authenticate/authorize the action using trusted server context, enforce domain invariants and handle persistence safely.

Do not expose a generic database handle or broad privileged service as a capability. Prefer narrow application verbs such as saveDraft, addReaction or requestExport, with bounded arguments and small return values.

Never include secrets, server objects, request objects, database connections or functions in ordinary props.

## 9. Error and loading UX

The framework provides transport/protocol failure signals, but the Client Component owns its interaction UX:

- Pending state while a call is in progress.
- Local input validation before sending.
- Displaying application errors.
- Handling rejected Promises.
- Deciding whether to preserve or clear a draft after success/failure.
- Debouncing or preventing duplicate user submissions.
- Any optimistic presentation and rollback.

The server capability API deliberately does not choose these user-interface policies.

## 10. Compatibility rules

Changing a Client Component identifier, export shape, ordinary prop structure or server method set affects the browser/server boundary. Vite's component registry must include every referenced export in production builds. Server snapshots and browser modules must be deployed compatibly.

A capability method may be added or removed through a new Host Tree commit. Browser proxies are checked against the current snapshot before a call and again before a result is resolved. A stale browser closure must never grant access to a removed server method.
