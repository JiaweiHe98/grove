# Static build pipeline instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [system architecture](../docs/02-system-architecture.md) and [ADR 0003](../docs/decisions/0003-reader-navigation-and-static-sharding.md).

## Public entry point and boundaries

- Export public APIs exclusively through [build/index.ts](index.ts). Downstream modules must never deep-import internal files under `build/`.
- Allowed internal imports: `core/index.ts`, `content/index.ts`, `search/index.ts` (M2), and `reader/index.ts` (used from Astro templates). Never import `personal/` or `reader/personal.ts`.
- Never overlay existing output directories, allow nested input/output paths, or replace non-empty directories lacking `.grove-build-marker.json`.
- Always run `verifyStaticOutputHygiene` on staged output before atomic swap to reject leaked personal routes, personal API references, or absolute machine paths.

## Modules

- `astro-build.ts`: `buildStaticSite` and `renderSiteModelToStaging` orchestrating library load, scoped `SiteModel`, programmatic Astro 7 static build via `virtual:grove-site-model`, 256-bucket `_grove/` shard emission, asset copying, hygiene check, and atomic directory swap with rollback.
- `change-sequences.ts`: Device-local monotonic `change-sequences.json` tracker under `$GROVE_HOME/libraries/{libraryId}/` (never rewinding on restored bytes).
- `export-approval.ts`: External `records/approvals/{scopeId}.json` verification and binding against exact scope, sequences, variant bindings, and delivered file digests.
- `export-package.ts`: `exportStaticPackage` orchestrating `full`, `category`, and `selected` standalone exports with dependency reporting, leak blocking, candidate staging, and approval gating.
- `migrate.ts`: `migrateKnowledgeLibrary` executing isolated-copy format verification, original `archive/sources/` byte-digest checks, and rollback-safe switching.
- `astro/`: Static Astro 7 templates (`Shell.astro`, `TreeNodes.astro`, and routes `/`, `/a/{articleId}/`, `/c/{articleId}/`, `/favorites/`, `/recent/`, `/read-later/`, `/changelog/`, `/overview/`, `/404.html`).

## Verification

- Run `pnpm verify` and M1-02 build/browser suites after edits. Keep generated build outputs inside isolated temporary directories.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
