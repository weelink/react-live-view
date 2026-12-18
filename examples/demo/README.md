# React Live View demo

The demo demonstrates Session-scoped navigation alongside the three `useSyncReducer` sharing scopes using server-owned React components:

The application-scope chat composer is a browser Client Component. It owns its draft and form interaction locally, then calls the explicit `server.submit` capability to publish a message through the server-owned application-scoped reducer. The returned message ID is shown in the browser after the server commit completes. This demonstrates a real Client Component → server capability round trip without moving the shared chat state into the browser.

| Navigation feature | Demo behavior |
| --- | --- |
| `Link` | Navigate between Overview, Projects, and Settings without a full page reload. |
| `useLocation` | Select the server-rendered page from the current pathname. |
| `useNavigate` | The Overview page includes a server-side navigation button to Settings. |
| Browser history | Use back and forward, or reload `/projects` directly to verify the initial URL. |

This is a navigation primitive demo, not a route-matching library: the example switches on `pathname` directly.

| Scope | Demo feature | Expected behavior |
| --- | --- | --- |
| `browser` | Selected workspace | Independent for each Session/tab. |
| `user` | Timezone preference | Shared by tabs in the same browser profile. |
| `application` | Chat messages | Shared by every visitor to this application. |

## Run

From the repository root:

```bash
pnpm --filter @react-live-view/example-demo dev
```

Open the Vite URL in two tabs. Try the Overview, Projects, and Settings links, use browser back/forward, and open `/projects` directly. Then change the workspace in one tab (the other tab remains unchanged), change the timezone (both tabs converge), and send a chat message (both tabs receive it).

To see the difference between user and application scope, open the demo in a separate browser profile or a private/incognito window:

- A timezone change is shared between tabs in the same browser profile, but not with the other profile.
- A chat message is shared across both profiles.
- A workspace selection remains independent in every tab.

## Visitor identity

The Vite demo middleware issues a random visitor ID on the first HTML document request and stores it in an `HttpOnly`, `SameSite=Lax` cookie. The cookie value is signed with a process-local secret; invalid or missing cookies receive a new identity. The middleware overwrites the internal request header used by `resolveUser`, so a browser cannot choose another visitor ID by supplying that header.

This is an anonymous demo identity, not authentication. Clearing the cookie or restarting the dev server creates a new visitor identity. A real application should resolve an authenticated user ID from its trusted authentication/session layer and return `null` for anonymous requests. Do not treat a visitor cookie as proof of a real-world user identity.

## Implementation notes

- The workspace reducer uses the implicit browser identity generated for the hook in each Session.
- The timezone reducer uses the explicit `demo:timezone` ID in the user namespace.
- The chat reducer uses the explicit `demo:chat` ID in the application namespace.
- Reducers are pure and synchronous. Chat message IDs and timestamps are created by the event handler, not inside the reducer.
- Reducer state is in-memory and is not persisted across process restarts.
