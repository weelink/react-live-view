# 3. Keep Effect in the infrastructure layer

- Status: Accepted
- Date: 2026-12-03

## Context

Effect should provide the project's lifecycle, concurrency, resource, and service model. At the same time, application components should remain ordinary React components without a prescribed state-management or data-fetching framework.

## Decision

Use Effect for infrastructure, including sessions, connections, transport workers, queues, streams, scopes, services, and server composition. Do not make Effect part of the component-level programming model.

The initial framework will not provide Effect-specific React hooks, inject Layers into the React tree, or interpret values returned from component event handlers as Effects. Developers may use promises, other libraries, or their own Effect runtime in application code.

Work started through a developer-owned runtime is not automatically supervised by the framework. Component-owned asynchronous resources must be cleaned up through normal React effect cleanup. Destroying a session unmounts the React tree and triggers that cleanup.

Synchronous renderer and Host Tree operations remain synchronous. Effect is used at architectural boundaries where it adds value rather than wrapped around every internal operation.

## Consequences

- React application code does not need to import or understand Effect.
- Session and connection resources can use Effect scopes and finalizers consistently.
- The framework avoids an initial React-to-Effect bridge and its associated scheduling and ownership complexity.
- Application-created work outside the framework's runtime remains the application's responsibility.
- Public infrastructure APIs may expose Effect types without leaking them into component, Host Tree, protocol, or browser APIs.

## Alternatives considered

### Make components Effect-aware

Effect service hooks and Effect-returning handlers would provide deeper integration but would prescribe an application programming model and complicate renderer scheduling.

### Wrap every operation in Effect

This would add noise and indirection to deterministic synchronous host operations without improving resource ownership.
