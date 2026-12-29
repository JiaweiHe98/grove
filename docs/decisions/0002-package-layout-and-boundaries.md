# 0002 · Single-package layout and enforced module boundaries

- Status: Accepted
- Date: 2026-12-28
- Scope: Repository module layout, public entry points, runtime type separation and automated import boundary checks
- Related task and contracts: M0-02, [02](../02-system-architecture.md), [03](../03-repository-structure.md), [10](../10-data-and-storage.md), [module boundaries](../development/architecture.md), [engineering standards](../development/engineering.md)

## Problem

Before creating product source modules (`core`, `content`, `search`, `reader`, `build`, `personal`, `cli`), Grove must decide between a single-package repository with top-level logical module directories and a pnpm workspace multi-package layout (`packages/*`).

## Alternatives assessed

Criteria: runtime isolation (Node vs browser, Static Mode vs Personal Mode), compilation/typecheck/test cost, Astro and CLI integration friction, dependency maintenance, and alignment with existing repository tooling.

| Criterion | Single-package top-level modules | Workspace multi-package (`packages/*`) |
|---|---|---|
| Runtime isolation | Enforced via dual TS configs (`tsconfig.node.json`, `tsconfig.browser.json`) plus AST import-graph checks in `tooling/boundaries.ts` | Enforced via package manifests and build outputs, though deep relative paths still require lint/check guards |
| Compilation and test cost | Single Vitest run, two `tsc --noEmit` invocations, no intermediate workspace build graph before running tests | Requires project references or prebuilt `dist/` outputs per package before downstream tests and Astro builds |
| Astro and CLI integration | Direct ES module imports with narrow entry points; no symlinked internal workspace protocol churn | Needs workspace protocol pinning, per-package exports maps and extra bundling configuration |
| Dependency maintenance | One `package.json` and single lockfile surface with unified `pnpm peers check` | Multiple `package.json` manifests increase version drift and peer-check overhead |
| Tooling alignment | Matches `docs/03-repository-structure.md` and `tooling/public-docs.ts` `productAreas` directly without moving docs or scripts | Requires restructuring documented module paths and updating `public-docs.ts` and `agents.test.ts` |

## Choice

Adopt a **single-package repository with top-level logical module directories** (`core/`, `content/`, `search/`, `reader/`, `build/`, `personal/`, `cli/`, `tests/`), introduced only when their implementation tasks are authorized.

Public entry points map directly to [module boundaries](../development/architecture.md):

- `core/index.ts` (zero internal, Node built-in or framework dependencies)
- `content/index.ts` (depends on `core`)
- `search/index.ts` (Node indexing adapter; depends on `core`)
- `search/browser.ts` (browser-safe query adapter; depends on `core`, no Node built-ins)
- `reader/index.ts` (static reader views and tools; depends on `core` and `search/browser` only)
- `reader/personal.ts` (Personal Mode composition entry point; excluded from static builds)
- `build/index.ts` (scope, sanitization, rendering, indexing, atomic switching; depends on `core`, `content`, `search`, `reader/index`)
- `personal/index.ts` (loopback Fastify service and durable storage; depends on `core`)
- `cli/index.ts` (command composition and binding; depends on `core`, `build`, `content`, `personal`, and optionally `reader/personal`)

Automated enforcement in `tooling/boundaries.ts` runs inside `pnpm verify` and rejects cycles, unauthorized cross-module dependencies, private deep imports, Node built-ins or frameworks inside `core/**`, Node built-ins or `fastify` inside browser paths (`reader/**`, `search/browser*`), and direct or transitive imports from `build/**` or `reader/index.ts` into `personal/**` or `reader/personal.ts`.

When product modules begin, Zod runtime validators will implement the frozen v1 JSON schemas stored under `tests/schemas/`.

## Consequences

- Zero extra workspace build step during M1–M4 development and fast Vitest feedback.
- Browser vs Node isolation relies on both `tsconfig.browser.json` and `tooling/boundaries.ts`; M1-02 and M4-02 must still inspect built static artifacts and live network traffic independently.
- No empty product module directories are created before their authorized implementation tasks.

## Evidence

- Clean-checkout locked install, `pnpm peers check` and `pnpm verify` on Node v26.13.1 and v24.24.0 (`pnpm 11.25.0`).
- Synthetic allowed and forbidden import graph checks in `tooling/boundaries.test.ts` and browser type isolation check in `tests/browser-env/browser-env.test.ts`.

## Approval

Not required — delegated engineering architecture choice under [workflow](../development/workflow.md); does not alter product behavior or D01–D39.

## Rollback

Before product modules ship, remove `tooling/boundaries.ts` and dual `tsconfig` splits or migrate module directories into `packages/*` with matching updates to `pnpm-workspace.yaml`, `docs/03-repository-structure.md` and `tooling/public-docs.ts`. No user or knowledge data migration applies.

## Reconsideration triggers

Revisit if an independently published npm package is needed, if build/typecheck latency exceeds comfortable iteration thresholds, or if Astro/Fastify bundler requirements prevent clean single-package separation.
