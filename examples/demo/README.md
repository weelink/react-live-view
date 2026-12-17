# React Live View demo

The demo demonstrates the three `useSyncReducer` sharing scopes using server-owned React components:

| Scope | Demo feature | Expected behavior |
| --- | --- | --- |
| `browser` | Selected workspace | Independent for each Session/tab. |
| `user` | Timezone preference | Shared by Sessions resolved to the same user ID. |
| `application` | Chat messages | Shared by all Sessions created by this document handler. |

## Run

From the repository root:

```bash
pnpm --filter @react-live-view/example-demo dev
```

Open the Vite URL in two tabs. Change the workspace in one tab (the other tab remains unchanged), change the timezone (both tabs converge), and send a chat message (both tabs receive it).

The demo deliberately resolves every visitor to the same `demo-user` identity so the user scope is easy to observe without introducing a pretend authentication system. This is demo configuration, not an authentication example. A real application must resolve the identity from a trusted authentication/session layer and return `null` for anonymous requests. Never derive the user ID directly from a browser-controlled query parameter or header.

The production Node adapter uses the same demo-only identity. Build and run it with:

```bash
pnpm --filter @react-live-view/example-demo build
pnpm --filter @react-live-view/example-demo start
```

## Implementation notes

- The workspace reducer uses the implicit browser identity generated for the hook in each Session.
- The timezone reducer uses the explicit `demo:timezone` ID in the user namespace.
- The chat reducer uses the explicit `demo:chat` ID in the application namespace.
- Reducers are pure and synchronous. Chat message IDs and timestamps are created by the event handler, not inside the reducer.
- Reducer state is in-memory and is not persisted across process restarts.
