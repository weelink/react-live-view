# URL synchronization and routing

React Live View provides Session-scoped URL synchronization and navigation primitives, but it does not include a route matcher. Use useLocation, useNavigate, and Link when the server-rendered React tree needs to respond to browser navigation. A browser-side router can still be used inside a Client Component.

The navigation primitives synchronize the pathname and query string. Hash fragments are not included in the initial implementation.

## Runtime model

The Vite integration loads one document component. A successful document GET creates a new, independent React Live View Session. The requested pathname and query string are available to the first server render. Each browser tab has its own Session and location store; reconnecting reuses the same Session.

The browser owns the actual URL and History API. The Session owns the current location snapshot and re-renders its existing React root when the browser reports a change. Server-initiated navigation asks the browser to update history and waits for the browser to report the resulting location. Navigation does not create another Session or React root.

## Session-aware navigation

Read the current pathname and query string from a Server Component:

```tsx
import { useLocation } from '@react-live-view/runtime';

export default function App() {
  const { pathname, search } = useLocation();

  if (pathname === '/inbox') return <InboxPage search={search} />;
  if (pathname === '/settings') return <SettingsPage />;
  return <HomePage />;
}
```

Use the Link component for server-rendered links. It renders a normal anchor and the browser runtime enhances eligible same-origin clicks:

```tsx
import { Link } from '@react-live-view/runtime';

export function Navigation() {
  return <nav><Link to="/">Home</Link><Link to="/inbox?unread=1">Unread inbox</Link></nav>;
}
```

A server event handler can initiate navigation with useNavigate:

```tsx
import { useNavigate } from '@react-live-view/runtime';

export function OpenSettingsButton() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/settings')}>Settings</button>;
}
```

Pass `{ replace: true }` as the second argument to replace the current history entry. Browser back/forward and eligible Link clicks are synchronized automatically. Modified clicks, downloads, external links, and links targeting another browsing context retain native browser behavior.

Route matching remains application code in this first version. There are no nested route definitions, loaders, actions, or file-based routing yet.
## React Router

React Router's Declarative Mode is sufficient for matching paths and navigating between components. Use Data Mode when browser-side route loaders, actions, pending states, or fetchers are useful. Both fit inside a Client Component.

### Declarative Mode

Install React Router:

```bash
pnpm add react-router
```

Create `src/AppRouter.tsx`:

```tsx
'use client';

import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { HomePage } from './routes/HomePage.js';
import { ProjectsPage } from './routes/ProjectsPage.js';
import { NotFoundPage } from './routes/NotFoundPage.js';

export default function AppRouter() {
  return (
    <BrowserRouter>
      <nav>
        <Link to="/">Home</Link>
        <Link to="/projects">Projects</Link>
      </nav>

      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
```

Render it from the document component:

```tsx
import AppRouter from './AppRouter.js';

export default function App() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>My application</title>
      </head>
      <body>
        <AppRouter />
      </body>
    </html>
  );
}
```

### Data Mode

For route-level data loading, create the data router once at module scope in the Client Component module. Keep loaders browser-oriented; for example, load data from an application API:

```tsx
'use client';

import { createBrowserRouter, RouterProvider } from 'react-router';
import { HomePage } from './routes/HomePage.js';
import { ProjectPage } from './routes/ProjectPage.js';

const router = createBrowserRouter([
  {
    path: '/',
    Component: HomePage,
  },
  {
    path: '/projects/:projectId',
    loader: async ({ params, request }) => {
      const response = await fetch(`/api/projects/${params.projectId}`, {
        signal: request.signal,
      });

      if (!response.ok) {
        throw response;
      }

      return response.json();
    },
    Component: ProjectPage,
  },
]);

export default function AppRouter() {
  return <RouterProvider router={router} />;
}
```

The example uses React Router Data Mode, not React Router Framework Mode. The latter brings its own Vite plugin, server rendering and route-module build conventions. Those responsibilities overlap with the document and browser runtimes already provided by React Live View. The React Router documentation describes [Declarative, Data and Framework modes](https://reactrouter.com/start/modes) and [using Data Mode in a custom framework](https://reactrouter.com/start/data/custom).

## TanStack Router

TanStack Router can also run as a browser router inside a Client Component. The following code-based route tree avoids requiring an additional Vite route-generation plugin:

```tsx
'use client';

import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { HomePage } from './routes/HomePage.js';
import { ProjectPage } from './routes/ProjectPage.js';

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
});

const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  component: ProjectPage,
});

const routeTree = rootRoute.addChildren([homeRoute, projectRoute]);
const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export default function AppRouter() {
  return <RouterProvider router={router} />;
}
```

Create the router once per browser document, not during component rendering. TanStack Router's loaders and route components in this setup execute in the browser. Use API endpoints for server data. This example uses code-based routing to avoid adding another Vite plugin to the integration; TanStack generally recommends file-based routing for larger applications.

Use TanStack Router itself rather than TanStack Start for this integration. Start provides its own server rendering, streaming and deployment model. TanStack's [SSR guide](https://tanstack.com/router/latest/docs/guide/ssr) describes a different request lifecycle: a fresh router is created for each server request and the router's loader data is dehydrated and hydrated as part of its SSR pipeline. React Live View currently does not implement that pipeline.

## Deep links and the HTTP server

The browser router can start at a nested URL such as `/projects/123`, provided that the HTTP server returns the React Live View document for that path. The Vite development integration handles HTML document GET requests with the configured document component. In production, `createNodeServerAdapter.handleRequest()` handles document requests and returns `false` for requests it does not own.

The production adapter is deliberately not a path router: it serves the same configured document component for document requests it handles. Place application API routes, static-file handlers, and any host routes that must take precedence before the adapter's fallback handling. The browser router then resolves the current pathname after the document loads.

## Current boundaries

The integration provides URL synchronization, not a complete server router:

- The server receives the initial pathname and query before the first React render.
- The server does not automatically match route definitions or run route loaders.
- Navigation updates the existing server React tree, but does not change the document's HTTP status or perform a new document response.
- A full document navigation creates a new Session; client-side navigation does not.
- Location state is per Session. Use `useSyncReducer` with an appropriate scope or an explicit application event when cross-Session state is required.
