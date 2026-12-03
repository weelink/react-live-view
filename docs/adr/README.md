# Architecture decision records

Architecture decision records (ADRs) document significant technical decisions, their context, and their consequences.

ADRs are immutable history. When a decision changes, mark the old ADR as superseded and create a new one rather than rewriting the original decision. Use [the template](./template.md) for new records.

## Records

| Record                                                              | Status   | Decision                                                         |
| ------------------------------------------------------------------- | -------- | ---------------------------------------------------------------- |
| [ADR 0001](./0001-document-architecture-with-adrs.md)               | Accepted | Document architecture with ADRs                                  |
| [ADR 0002](./0002-persistent-server-side-react.md)                  | Accepted | Execute a persistent React tree on the server                    |
| [ADR 0003](./0003-effect-as-infrastructure-only.md)                 | Accepted | Keep Effect in the infrastructure layer                          |
| [ADR 0004](./0004-separate-session-and-connection-lifetimes.md)     | Accepted | Separate session and connection lifetimes                        |
| [ADR 0005](./0005-host-tree-and-mutation-protocol.md)               | Accepted | Use a Host Tree and commit-based mutation protocol               |
| [ADR 0006](./0006-transport-independent-communication.md)           | Accepted | Make client-server communication transport-independent           |
| [ADR 0007](./0007-server-owned-applications-with-client-islands.md) | Accepted | Keep applications server-owned with optional client islands      |
| [ADR 0008](./0008-browser-rendering-responsibilities.md)            | Accepted | Separate server-DOM and client-island rendering responsibilities |
| [ADR 0009](./0009-use-biome-for-linting-and-formatting.md)          | Accepted | Use Biome for linting and formatting                             |
