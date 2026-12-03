# 8. Separate server-DOM and client-island rendering responsibilities

- Status: Accepted
- Date: 2026-12-03

## Context

Server components execute in the custom server renderer, so the browser receives a projection of their Host Tree rather than their component code or React fibers. Client islands, by contrast, intentionally ship real component code to the browser. These regions need different rendering responsibilities.

## Decision

Use a lightweight browser runtime without React or React DOM for server-owned regions. This runtime indexes protocol node IDs, applies snapshots and mutations directly to the DOM, registers server-event listeners, and sends normalized events to the server.

Use React DOM only inside client islands, where a real browser-side React tree exists. The server mutation runtime owns an island's outer mount node; React DOM owns its interior. Server mutations must not modify the island's interior. Updated serializable props rerender the existing island root, and removing the boundary unmounts that root.

The base runtime must not require React DOM on pages without client islands. React and React DOM may be loaded as shared optional chunks when islands are present.

Initial HTML rendering for first paint or SEO remains a separate capability. It does not imply hydrating the whole server application into a browser-owned React tree.

## Consequences

- Server-only pages avoid shipping React and React DOM and avoid a second browser reconciliation pass.
- Server component code and closures remain on the server.
- DOM ownership between the mutation runtime and client roots is explicit.
- The base runtime must implement required DOM behavior itself, including prop mapping, controlled inputs, event normalization, and focus considerations.
- Client islands can use normal DOM refs and browser-compatible React libraries.

## Alternatives considered

### Render the server projection through React DOM

This would add another React runtime and reconciliation pass without giving the browser the actual server component tree.

### Hydrate the complete application with React DOM

Hydration requires matching client component code and props and would transfer application execution to the browser. It cannot reconstruct a persistent server React tree from HTML alone.
