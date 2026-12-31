# Content parsing and scoped site-model instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [content specification](../docs/04-content-specification.md), [knowledge organization](../docs/06-knowledge-organization.md) and [data contract](../docs/10-data-and-storage.md).

## Public entry point and boundaries

- Export all public APIs exclusively through [content/index.ts](index.ts). Downstream modules must never deep-import internal files under `content/`.
- Allowed internal imports: `core/index.ts` only. Never import `search/`, `reader/`, `build/`, `personal/` or `cli/`.
- Never read `drafts/`, `drop-off/`, `archive/`, `sharing/` or any personal repository during `loadKnowledgeLibrary`.
- Reject path escapes, external symlinks, duplicate IDs (including retired records), malformed aliases, cross-category translation groups, unsafe `<script>`/`on*`/`javascript:` markup, broken relative links and missing local assets.

## Modules

- `schemas.ts`: Zod v4 schemas strictly matching frozen M0-02 contracts (`knowledge.config.json`, frontmatter, `identities.json`, `translations.json`, `records/changes/*.json`, `records/approvals/{scopeId}.json`, `change-sequences.json`).
- `markdown.ts`: Single shared `unified`/`remark`/`rehype`/`rehype-sanitize` AST pipeline emitting sanitized HTML, heading anchors, footnotes, callouts, disclosures, reading budgets, and shared `data-grove-ignore` Unicode code-point canonical blocks.
- `loader.ts`: Safe library loader enforcing `realpathSync` containment and intrinsic SVG/PNG dimension extraction for zero-shift image reservation.
- `site-builder.ts`: `buildScopedSiteModel` producing full/category/selected `SiteModel`, member-only categories without out-of-scope IDs, D18/D20/D21/D22 rules, and 256-bucket SHA-256 discovery shards (`tree`, `aliases`, `previews`, `block-map`, `manifest.json`).
- `export-scope.ts`: Scoped export dependency enumeration (without auto-expansion), partial-only `sharing/{sourceId}/{scopeId}/{revision}/` variant loader, and authored + rendered/SVG/raster-metadata out-of-scope leak scanner.

## Verification

- Run `pnpm verify` after edits. Use synthetic fixtures under `tests/fixtures/` or isolated temporary directories only.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
