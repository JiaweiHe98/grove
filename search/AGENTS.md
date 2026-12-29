# Scoped static search and local Find instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [search and navigation contract](../docs/09-search-and-navigation.md), [ADR 0003](../docs/decisions/0003-reader-navigation-and-static-sharding.md) and [ADR 0004](../docs/decisions/0004-search-strategy.md).

## Public entry points and boundaries

- `search/index.ts` (Node indexing adapter): exports `buildPagefindIndex`, `prepareArticleHtmlForPagefind` and `stripUnusedPagefindUiAssets` alongside pure browser-safe re-exports. Allowed internal imports: `core/index.ts`, Node built-ins and `pagefind`. Never import `personal/`, `reader/`, `content/` or `build/`.
- `search/browser.ts` (browser-safe runtime entry point): exports the shared search adapter (`adapter.ts`), static search client (`createStaticSearchClient`) and offline DOM `TreeWalker` Find-in-article controller (`local-find.ts`). Must compile cleanly under `tsconfig.browser.json` (`types: []`) with zero Node built-ins, zero `fastify`, and zero Node `pagefind` imports.
- Static reader code under `reader/` must import `search/browser.ts` only, never `search/index.ts`.

## Modules

- `pagefind-indexer.ts`: builds the unified `forceLanguage: "zh"` Pagefind 1.6.0 index strictly over staged published article HTML files (excluding retired notices, home, category indexes, list pages and 404), adds `data-pagefind-ignore="true"` onto `[data-grove-ignore]` subtrees before indexing, strips unused Pagefind UI bundles, writes `_grove/pagefind/`, and closes the Pagefind worker cleanly.
- `adapter.ts`: CJK query fan-out (`Intl.Segmenter("zh", { granularity: "word" })` + trimmed NFC form), on-demand 256-bucket `block-map` shard and `aliases` caching keyed by `(libraryId, scopeId, buildId)`, request freshness checks, exact literal verification without top-N truncation, `D16` accent-tier and `docs/09` match-tier ranking, `D23` filter intersection (`ALL(tags) AND ANY(directoriesWithDescendants) AND ANY(languages)`), and default-mode scoped alias lookup.
- `local-find.ts`: offline literal Find-in-article controller over the article title and readable body skipping `[data-grove-ignore]` nodes, with collapsed `<details>` expansion, wrap-around previous/next, and exact disclosure/scroll/focus restoration on close without writing reading progress or history.
- `browser.ts`: browser-safe barrel combining `adapter.ts`, `local-find.ts` and `createStaticSearchClient`.
- `index.ts`: Node-only barrel combining `pagefind-indexer.ts` and `browser.ts`.

## Failure modes and verification

- Handle late/out-of-order search responses, `(libraryId, scopeId, buildId)` mismatches, index HTTP failures, empty/zero-result states (never auto-widening filters), IME composition, excluded partial-scope aliases/metadata, and stale `#blk-xxxx` targets after rebuilds.
- Run `pnpm verify` and run `tests/m2-03-search.test.ts` and `tests/m2-03-search.browser.test.ts` (Chromium and WebKit), including the ADR 0004 Han 2–4-gram property test.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
