# Static build pipeline instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [system architecture](../docs/02-system-architecture.md) and [ADR 0003](../docs/decisions/0003-reader-navigation-and-static-sharding.md).

## Public entry point and boundaries

- Export public APIs exclusively through [build/index.ts](index.ts). Downstream modules must never deep-import internal files under `build/`.
- Allowed internal imports: `core/index.ts`, `content/index.ts`, `search/index.ts` (M2), and `reader/index.ts` (used from Astro templates). Never import `personal/` or `reader/personal.ts`.
- Never overlay existing output directories, allow nested input/output paths, or replace non-empty directories lacking `.grove-build-marker.json`.
- Always run `verifyStaticOutputHygiene` on staged output before atomic swap to reject leaked personal routes, personal API references, or absolute machine paths.

## Modules

- `astro-build.ts`: `buildStaticSite` orchestrating library load, scoped `SiteModel`, programmatic Astro 7 static build via `virtual:grove-site-model`, 256-bucket `_grove/` shard emission, asset copying, hygiene check, and atomic directory swap with rollback.
- `astro/`: Static Astro 7 templates (`Shell.astro`, `TreeNodes.astro`, and routes `/`, `/a/{articleId}/`, `/c/{articleId}/`, `/favorites/`, `/recent/`, `/read-later/`, `/changelog/`, `/overview/`, `/404.html`).

## Verification

- Run `pnpm verify` and M1-02 build/browser suites after edits. Keep generated build outputs inside isolated temporary directories.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
