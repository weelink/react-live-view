# 07 — Vite, builds and HMR

## 1. Vite's role

The Vite integration joins the runtime to a concrete development/build environment. It must not redefine Session semantics, React event semantics, state ownership or the wire protocol.

The plugin has four major responsibilities:

1. Transform application modules differently in the server and browser environments.
2. Discover Client Component exports and provide a browser-side resolver.
3. Inject and serve the browser runtime entry.
4. Adapt Vite/Node HTTP and WebSocket lifecycle to the runtime's Web Standard and Effect interfaces.

The default development WebSocket path is /__rlv/ws. The Vite HMR WebSocket is separate and must remain owned by Vite.

## 2. Development startup

At development-server configuration time, the plugin:

- Requires a regular Vite HTTP development server and a runnable SSR environment.
- Resolves the configured application entry inside the Vite project root.
- Initializes the React Refresh runtime before Session renderer roots are created.
- Imports the application entry through Vite's SSR module runner and validates its default export as a React component.
- Creates one long-lived DocumentHandler for the development server.
- Creates a WebSocket server in no-server mode and attaches an upgrade listener only for the configured Live View path.
- Wraps Vite server shutdown so Live View WebSocket and runtime cleanup is awaited before the underlying server closes.

The application module should be imported by the SSR runner, not by an ad hoc Node import, so Vite's dependency graph, transforms and HMR invalidation apply.

## 3. Development document request flow

~~~mermaid
sequenceDiagram
  participant B as Browser
  participant V as Vite dev server
  participant P as React Live View plugin
  participant D as DocumentHandler
  participant C as Browser client entry

  B->>V: GET document
  V->>P: document middleware
  P->>D: handler.fetch(Web Request)
  D-->>P: rendered HTML + bootstrap
  P->>V: transformIndexHtml
  V-->>B: HTML + virtual client entry
  B->>C: import virtual module
  C->>B: startBrowserSession()
~~~

The plugin handles document requests through Vite middleware. It adapts the Node request to a Web Request, calls DocumentHandler.fetch, then runs the HTML through Vite's transformIndexHtml pipeline. The plugin injects a virtual module script into the body. The browser entry imports the browser runtime and a generated Client Component resolver, then starts the browser Session.

The plugin must not accidentally intercept unrelated API requests or non-document requests. The host application may continue to handle them.

## 4. Module transformation and Client Component discovery

The plugin uses Vite's environment-specific transform hooks.

### SSR environment

For application modules in the SSR environment:

- The plugin parses JS/JSX/TS/TSX modules.
- If the module has a top-level use client directive, it replaces the module with server-side Client Component references.
- Every explicit runtime export is registered as a stable project-relative component ID.
- The original module is not evaluated in the SSR environment.
- Other development JSX/TSX modules receive server-side React Refresh instrumentation.

This discovery step records the browser module path and export name for each Client Component.

### Browser environment

For browser modules:

- Production uses the normal Vite build output.
- Development applies React Refresh instrumentation and HMR boundary checks.
- The actual Client Component source and its transitive dependencies are executed in the browser.

The generated virtual Client Component registry contains statically analyzable dynamic imports. That lets Vite include discovered modules in production browser builds without requiring the server runtime to execute them.

## 5. Production build

The production integration builds separate server and client environments.

~~~mermaid
flowchart TD
  A["Configured application entry"] --> B["Build server environment"]
  B --> C["Discover use client modules and exports"]
  C --> D["Generate virtual browser registry"]
  D --> E["Build client environment"]
  E --> F["Vite client manifest and assets"]
  B --> G["Server application bundle"]
  F --> H["Node server adapter"]
  G --> H
~~~

The server build produces the application entry for Node execution. During this build the plugin discovers the Client Component exports and constructs the virtual registry. The browser build then includes the browser runtime, discovered Client Component module graph and generated registry.

The Vite manifest is the contract used by the production Node adapter to locate the browser entry, imported CSS and referenced assets. Avoid guessing generated asset names.

## 6. Production Node adapter

The Node adapter attaches to an existing Node HTTP server; it does not start or close the host server.

It:

- Loads the built server application entry.
- Reads and validates the Vite client manifest.
- Creates a DocumentHandler.
- Serves only assets referenced by the manifest, with immutable cache headers.
- Handles eligible document GET requests and injects the built browser entry and stylesheets.
- Accepts WebSocket upgrades for the configured Live View path.
- Leaves unhandled requests to the host application.
- Disposes the WebSocket server and DocumentHandler when the adapter is disposed or the host server closes.

Applications should register API routes and any host routes that must take precedence before using the adapter as a document fallback. The adapter is not a general route matcher.

## 7. React Refresh model

React Refresh requires instrumentation in both execution environments.

The development plugin initializes the React Refresh runtime's global hook before the Session renderer roots are constructed. Server-side and browser-side JSX transforms register component families and hook signatures.

### Browser updates

Browser modules are instrumented as HMR boundaries. On update, the transform compares previous and next exports:

- Removed or added exports invalidate the boundary.
- A changed non-component export is considered incompatible.
- Compatible component exports are registered and React Refresh is scheduled.

The browser's React DOM root and Client Component state can therefore be preserved when the update is compatible.

### Server updates

The server-side update path runs in Vite's SSR HMR hook:

1. It ignores updates handled exclusively by Client Component source modules; the browser module graph can update those through its own HMR boundary.
2. For other updates it invalidates changed modules in the SSR module graph.
3. It re-imports the configured application entry through the SSR runner.
4. It updates the DocumentHandler's application component reference for new Sessions.
5. It invokes React Refresh so existing Session renderer roots can update compatible component families.
6. If React Refresh cannot apply a compatible update, the plugin requests a full browser reload.

Updating the app reference and refreshing existing roots are distinct operations. A new component reference is used for future Sessions; existing Sessions are updated through the registered React Refresh renderer roots when the update is compatible.

A hook signature or component-family incompatibility may reset some state or force a reload. State preservation is conditional, not an unconditional guarantee for every source edit.

## 8. HMR and Session invariants

- Editing a Client Component must not cause the server to execute its module.
- Editing a shared module imported by Client Components must update the browser graph as Vite determines.
- Editing Server Component code must refresh existing server Session roots when compatible.
- A full reload creates new browser runtime and a new document Session; in-memory component state is not expected to survive it.
- A transport reconnect within the same page reuses the Window client ID and can retain the server Session.
- HMR and Live View use different WebSocket connections and must not consume each other's upgrade requests.
- Closing Vite must await cleanup of the plugin's WebSocket server and DocumentHandler.

## 9. Development versus production parity

The same application should preserve the same execution model in both modes:

- Server Components execute only in the server environment.
- Client Component references resolve to the same module/export identity.
- Props and server capability methods obey the same boundary rules.
- The browser entry starts the same runtime.
- The wire protocol is unchanged by the build mode.

Development may load modules through Vite's runtime module server. Production must resolve the same stable component identifiers through the generated browser registry. A feature that works only through development module URLs is incomplete.
