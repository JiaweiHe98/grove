# Core domain contracts instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [data contract](../docs/10-data-and-storage.md) and [annotation contract](../docs/05-annotation-system.md).

## Public entry point and boundaries

- Export all public contracts exclusively through [core/index.ts](index.ts). Downstream modules must never deep-import internal files under `core/`.
- Keep `core/` strictly zero-dependency: no Node built-ins (including in colocated `*.test.ts`), no DOM globals required at module load, no cross-module imports and no frameworks (`astro`, `react`, `react-dom`, `fastify`, `pagefind`).
- Compile cleanly under both `tsconfig.node.json` and `tsconfig.browser.json` (`types: []`).

## Modules

- `errors.ts`: `GroveErrorCode` and safe, actionable `GroveError` without raw bodies, private notes or absolute machine paths.
- `hash.ts`: Pure-TS synchronous FIPS 180-4 SHA-256 and sorted-key `canonicalJson`.
- `identity.ts`: Strict entity IDs (never rewritten), NFC relative POSIX path validation, collision/layout checks, route derivation, `scopeId` and `buildId`.
- `version.ts`: `contentVersion` (invariant to moves, equivalent relative link rewrites and catalog metadata edits), `metaVersion`, `resourceVersion` and `evaluateChangeEffects`.
- `coordinates.ts`: `TEXT_VERSION` `1.0.0`, Unicode code-point half-open ranges, `data-grove-ignore` extraction/mapping, whole-block indivisible anchors, highlight overlap sweep-line and deterministic contextual relocation.
- `site-model.ts`: Scope-aware page models (`HomePageModel`, `CategoryPageModel`, `ArticlePageModel`, `ListPageModel`, `NotFoundPageModel`, `SiteModel`), 256-bucket `getShardBucket`, `validateDiscoveryEnvelope`, D18/D20 `resolveGroupEntryArticleId`, and sharded `tree`/`aliases`/`previews`/`block-map` contracts.
- `targets.ts`: Escaped Markdown citation formatting (`buildCitationTarget`, RT-02), transient/block-ID URL stripping, and section preview target fallback resolution.

## Verification

- Run `pnpm verify` after edits and keep colocated unit tests pure.
- Never put real knowledge, personal records, protected samples or absolute machine paths into code or tests.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
