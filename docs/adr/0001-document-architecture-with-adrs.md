# 1. Document architecture with ADRs

- Status: Accepted
- Date: 2026-12-03

## Context

The project explores a new server-driven React architecture. Its important decisions span React rendering, Effect lifecycle management, network protocols, browser execution, and developer tooling. A single growing design document makes it difficult to distinguish durable decisions from exploratory notes and implementation tasks.

## Decision

Use lightweight architecture decision records in `docs/adr` for significant design decisions.

Each ADR has a sequential number, a status, a date, context, a decision, consequences, and relevant alternatives. Accepted records are historical documents. A changed decision is represented by a new ADR that supersedes the old one.

Temporary design notes are not architecture records and must not be committed as the project's durable documentation. `DESIGN.md` is therefore ignored by Git.

## Consequences

- Important decisions remain discoverable after conversations and temporary notes are gone.
- Changes can be reviewed independently through normal version control.
- Recording a decision requires explaining its consequences rather than only listing implementation tasks.
- Roadmaps, API references, and user guides belong in other documentation; they should not be forced into ADRs.

## Alternatives considered

### One design document

This is convenient during brainstorming but mixes stable decisions with temporary ideas and becomes difficult to maintain.

### Rely on commit messages and conversations

These preserve fragments of reasoning but do not provide a clear, current entry point for contributors.
