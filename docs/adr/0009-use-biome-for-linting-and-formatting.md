# 9. Use Biome for linting and formatting

- Status: Accepted
- Date: 2026-12-03

## Context

The TypeScript project needs consistent formatting, linting, and import organization without maintaining several overlapping tools. The project conventions require spaces and explicit braces around control-flow bodies.

## Decision

Use Biome for formatting, linting, and import organization.

The initial configuration uses spaces with an indentation width of two. Enable Biome's recommended lint rules and set `style/useBlockStatements` to `error`, requiring curly brackets for control-flow bodies.

Provide package scripts for checking and applying fixes. CI runs Biome in read-only mode alongside typechecking and tests so formatting or lint violations cannot be merged silently.

## Consequences

- One tool covers the common formatting and static-analysis workflow.
- Formatting remains consistent across contributors and generated project scaffolding.
- Control-flow bodies are always explicitly delimited.
- Biome configuration and version upgrades affect the entire repository and should be reviewed accordingly.

## Alternatives considered

### ESLint with Prettier

These tools are capable and widely used but require coordinating multiple configurations and plugins for the same initial workflow.

### Editor-only formatting

Editor settings alone do not provide reproducible CI enforcement or a consistent command-line workflow.
