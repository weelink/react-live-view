# Document Rendering and Bootstrap Model

**Status:** Accepted  
**Milestone:** 0.1.0 – Interactive server rendering  
**Related issue:** Define document rendering and bootstrap model

## 1. Purpose

This document defines how a server-rendered application document is represented, serialized, delivered to the browser, and reconstructed for React hydration.

The design builds on the existing persistent server-side React renderer and Host Tree.

The primary goals are:

- Render a complete HTML document from the application component tree.
- Execute server components only in the server runtime.
- Provide the browser with enough information to reconstruct the rendered document.
- Preserve Host Tree node identity across bootstrap and subsequent updates.
- Keep server-side event handlers private to the server runtime.
- Use React DOM as the sole owner of browser DOM mutations.

This document defines the architectural model. It does not prescribe the complete implementation or wire protocol.

## 2. Runtime responsibilities

The rendering pipeline consists of three distinct representations.

### 2.1 Server React tree

The application component tree is executed by the persistent server-side React renderer.

React owns component lifecycle, reconciliation, state, and effects within this runtime.

Application components are not executed again in the browser.

### 2.2 Host Tree

The Host Tree contains the committed result of server-side React rendering.

It represents host elements, text nodes, properties, event bindings, and their relationships.

The Host Tree is an internal runtime model. It is not itself the transport format.

### 2.3 Host Tree snapshot

The Host Tree is converted into an explicit snapshot representation suitable for serialization.

The snapshot is independent of the internal Host Tree implementation. Changes to the internal representation must not automatically require changes to the snapshot contract.

The snapshot preserves node identity and contains only data that can cross the runtime boundary.

## 3. Bootstrap payload

The initial HTML response contains a serialized bootstrap payload.

Conceptually:

```ts
interface BootstrapPayload {
  protocolVersion: number;
  sessionId: string;
  hostTree: HostTreeSnapshot;
}
```

The protocol version identifies the serialization contract used by the payload.

The bootstrap Session identifier identifies the rendered document, not an exclusive
browser tab. Each browser runtime supplies a separate client-instance identifier
when it opens its WebSocket. The first client instance claims the Session created
for the document request. If the browser duplicates that document into another
tab, the new browser runtime receives its own server-side Session, React tree and
Host Tree even though it starts from the same bootstrap HTML and Session identifier.
A reconnect from the same browser runtime reuses its client-instance identifier
and therefore resumes that runtime's existing Session while it remains retained.

The client-instance identifier is generated in the browser runtime. It is not
embedded in the HTML, stored in a shared cookie, or used as an authenticated user
identity. User- and application-scoped state remains shared through their separate
execution contexts.

The bootstrap contains the committed application Host Tree snapshot. It does not contain React component definitions, component instances, Fiber data, or server-side handler functions.

## 4. Host Tree snapshot model

The snapshot represents the Host Tree as an explicit tree of element and text nodes.

Conceptually:

```ts
interface HostTreeSnapshot {
  root: readonly HostNodeSnapshot[];
}

type HostNodeSnapshot = ElementNodeSnapshot | TextNodeSnapshot;

interface ElementNodeSnapshot {
  id: string;
  type: 'element';
  tagName: string;
  props: SerializableProps;
  events: readonly EventBindingSnapshot[];
  children: readonly HostNodeSnapshot[];
}

interface TextNodeSnapshot {
  id: string;
  type: 'text';
  value: string;
}

interface EventBindingSnapshot {
  id: string;
  eventType: string;
}
```

These types describe the conceptual model. Exact public TypeScript types and naming are implementation decisions.

### 4.1 Node identity

Existing Host Tree node IDs are the only node identity used by the framework.

- Node IDs are preserved in the snapshot.
- Node IDs remain stable while the corresponding Host Tree instance exists.
- Removing a node permanently ends its identity.
- A newly created node receives a new ID.
- The browser uses these IDs to associate events and updates with the correct nodes.

The framework does not introduce separate browser node IDs.

Node IDs are internal framework metadata. They do not need to be emitted as HTML attributes.

### 4.2 Properties and serialization

The snapshot includes serializable host element properties.

The serialization boundary is explicit:

- JSON-compatible values are included.
- Event handlers are represented separately as event bindings.
- React refs and other runtime-specific values are excluded.
- Non-serializable values must produce an explicit error.
- Serialization must never silently discard unsupported values.

The exact validation rules and supported property types will be defined during implementation.

### 4.3 Event bindings

The snapshot contains event binding references and event types, but never handler functions.

Actual server-side handler functions remain exclusively in the server runtime.

The browser uses the event binding information to associate local event callbacks with the corresponding Host Tree node.

When an event occurs, the browser sends the relevant node ID, binding reference, event type, and event data to the server.

The Session resolves the reference and invokes the corresponding server-side handler.

## 5. Document structure

The application owns the complete HTML document.

A document-rendering application must render exactly one root `<html>` element containing exactly one `<head>` and one `<body>` element.

Conceptually:

```tsx
function App() {
  return (
    <html lang="en">
      <head>
        <title>My application</title>
      </head>
      <body>
        <main>Application content</main>
      </body>
    </html>
  );
}
```

Although HTML permits certain document elements to be omitted and implicitly created by the browser parser, the framework requires an explicit document structure.

The framework validates this structure before generating the response.

Missing, duplicate, or invalid document elements result in a clear rendering error.

## 6. Bootstrap script injection

The framework, not the application, owns bootstrap script injection.

The framework appends a script element to the end of `<body>`:

```html
<script
  id="rlv-bootstrap"
  type="application/json"
>
  {"protocolVersion":1,"hostTree":{...}}
</script>
```

The application does not need to include framework bootstrap infrastructure in its JSX.

The JSON payload is safely encoded before insertion. In particular, encoding must prevent payload content from prematurely terminating the script element.

The bootstrap script is part of the framework's document projection. It is not an application-owned Host Tree node.

## 7. Document projection

The Host Tree snapshot is projected into a React element tree consisting exclusively of host elements and text.

This projection does not execute application components. It reconstructs the already committed server-rendered output.

The rendering pipeline is:

1. The server executes the application through its persistent custom React renderer.
2. The renderer commits changes to the Host Tree.
3. The Host Tree is converted into a snapshot.
4. The snapshot is projected into a React element tree.
5. The framework adds the bootstrap script to the document projection.
6. React DOM Server generates the initial HTML document.

The browser performs the corresponding reconstruction:

1. Read the bootstrap payload from the HTML document.
2. Validate the protocol version and payload.
3. Reconstruct the same host-element and text-node projection.
4. Add the framework bootstrap script to the document projection.
5. Hydrate the existing document using `hydrateRoot(document, ...)`.

The server and browser must follow compatible projection rules so that the React tree used for hydration corresponds to the generated HTML document.

## 8. Runtime-specific event handlers

The server and browser projections share the same underlying Host Tree structure and node IDs, but their event handling responsibilities differ.

### Server projection

The server projection does not need browser event callbacks.

The server retains the actual application event handlers in its own runtime.

### Browser projection

The browser projection attaches local event callbacks to the corresponding React host elements.

These callbacks capture browser events and send them to the server through the active connection.

The browser never receives or executes the server-side application handler functions.

This distinction keeps the server runtime authoritative for server component behavior while allowing React DOM to manage browser interactions normally.

## 9. Hydration and DOM ownership

The browser uses `hydrateRoot(document, ...)` to hydrate the complete document.

React DOM is the sole owner of browser DOM mutations.

The framework must not introduce a second DOM renderer or independently mutate the DOM alongside React DOM.

The initial browser React element tree is reconstructed from the bootstrap payload. The original application component definitions are not required in the browser for server-rendered components.

The framework bootstrap script must also be represented consistently in the React tree used for hydration.

## 10. Architectural boundaries

The following responsibilities remain separate:

| Responsibility                  | Owner                       |
| ------------------------------- | --------------------------- |
| Application component execution | Server React renderer       |
| Component state and lifecycle   | Server React runtime        |
| Committed rendered structure    | Host Tree                   |
| Transport representation        | Host Tree snapshot          |
| Initial document generation     | React DOM Server projection |
| Bootstrap serialization         | Framework                   |
| Browser element reconstruction  | Browser runtime             |
| Browser DOM mutations           | React DOM                   |
| Application event handling      | Server runtime              |
| Browser event capture           | Browser runtime             |

The Host Tree remains independent of the transport protocol. The bootstrap snapshot is a transport representation, not a replacement for the internal Host Tree.

## 11. Out of scope

The following topics are intentionally not specified here:

- The complete client-server message protocol.
- Incremental Host Tree mutation messages.
- Connection and reconnect lifecycle.
- Client Components and remote component boundaries.
- Synchronized state bindings.
- Suspense and streaming.
- Advanced serialization formats or compression.
- Multiple simultaneous connections per Session.

These topics are addressed by separate architectural decisions and implementation issues.

## 12. Design principles

The implementation must preserve these principles:

1. Server application components execute only in the server runtime.
2. The browser reconstructs rendered output; it does not rerun server components.
3. Host Tree node IDs are stable across bootstrap and subsequent updates.
4. Server handler functions never cross the runtime boundary.
5. Serialization failures are explicit.
6. The application owns the document structure.
7. The framework owns bootstrap injection.
8. React DOM is the sole owner of browser DOM mutations.
9. Internal Host Tree implementation details do not define the public transport contract.
