# 0004 · Unified `forceLanguage: "zh"` Pagefind 1.6.0 index with shared Grove search adapter

- Status: Accepted
- Date: 2026-12-29
- Scope: Static full-text search index topology, browser query segmentation, diacritic reranking, filter semantics and block-level target resolution
- Related task and contracts: M0-05, M0-06, M0-09, [02](../02-system-architecture.md), [09](../09-search-and-navigation.md), [10](../10-data-and-storage.md), [13](../13-acceptance-criteria.md) (F03, F04, F12, D15, D16, D23, D24, D39)

## Problem

Grove's reader UI is English (`<html lang="en">`) while library content mixes Chinese, English and French within single articles and across translations (`D15`). Search must guarantee literal recall across all three languages from an English home page, rank accent-preserving French matches strictly ahead of folded matches without top-N truncation (`D16`, `D24`), keep tags/directories/languages as filters rather than body text (`D23`), exclude drafts/retired/out-of-scope content (`F04`), keep distant paragraphs under one heading independently addressable (`D24`), and preserve original source spelling in previews.

## Alternatives assessed

Measured empirically in Node `v26.13.1`, Pagefind `1.6.0`, Playwright `1.66.1`, Chromium `161.0.8219.4` against `tests/expectations/f03-search-and-navigation.json` (`expectationSetVersion: "1.0.1"`) and synthetic `lib-alpha` (full + `selected-without-partner` scope) plus a 35-decoy French folded-accent stress corpus (`53` full published articles, `15` selected articles, `2` drafts excluded, `1` retired article excluded, `1` scope-excluded partner). Build and query latencies below are **single-run measurements** (not multi-sample percentiles).

| Criterion                                               | Strategy A: Unified extended index (`forceLanguage: "zh"`)  | Strategy B: Parallel per-language indexes (`zh`, `en`, `fr`)         | Control: Auto-split multi-language (no `forceLanguage`)  |
| ------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| Frozen F03 v1.0.1 + stress/negative checks              | `22/22` passed (`16/16` exact frozen query IDs, `0` failed) | `22/22` passed (`16/16` exact frozen query IDs, `0` failed)          | Fails (`école` returns `0` hits from `<html lang="en">`) |
| Index build time (single run, full corpus)              | `147.68 ms`                                                 | `272.37 ms`                                                          | `122.17 ms`                                              |
| Pure index data (`.pf_*` + `pagefind-entry.json`)       | `28,090` B (`59` files)                                     | `42,729` B (`115` files, `1.52×` larger)                             | `24,941` B                                               |
| `.pf_index` chunks only                                 | `5,232` B (`1` chunk)                                       | `7,657` B (`3` chunks, `1.46×` larger)                               | `5,065` B                                                |
| Runtime assets (JS / CSS / WASM)                        | `579,139` B (`10` files; `433,597` B unused UI bundles)     | `1,856,999` B (`32` files; `1,300,791` B unused UI bundles)          | `698,721` B                                              |
| Total raw output (before stripping unused UI bundles)   | `607,229` B (`69` files)                                    | `1,899,728` B (`147` files, `3.13×` total)                           | `723,662` B                                              |
| Chunk counts (`index` / `fragment` / `filter` / `meta`) | `1` / `53` / `3` / `1`                                      | `3` / `97` / `9` / `3`                                               | —                                                        |
| Avg / max browser query latency (single run)            | `28.91 ms` / `200.8 ms`                                     | `41.77 ms` / `284.1 ms`                                              | —                                                        |
| Unspaced Chinese segmentation (`新证据`, `贝叶斯`)      | `1` hit, `1` hit                                            | `zh`: `1`, `1`; `en`: `0`, `0`                                       | —                                                        |
| `apertures` raw Pagefind candidates                     | `4`                                                         | `40` (French index broadens fuzzy/stem recall)                       | —                                                        |
| `collimated` raw Pagefind `sub_results`                 | `2` (collapses 2 paragraphs under one `h2`)                 | `2` (collapses 2 paragraphs under one `h2`)                          | —                                                        |
| Client runtime complexity                               | Single Pagefind module & WASM load                          | Three parallel Pagefind modules & duplicated mixed-article fragments | Unusable under English UI                                |

Production static exports omit Pagefind's unused UI bundles (`pagefind-ui.*`, `pagefind-modular-ui.*`, `pagefind-component-ui.*`, `pagefind-highlight.js`), leaving `173,632` B (Strategy A) vs `598,937` B (Strategy B, `3.45×`) of combined runtime + index data on the 53-article probe corpus.

## Choice

Adopt **Strategy A: a single unified Pagefind `1.6.0` index configured with `forceLanguage: "zh"`** paired with the **shared browser-safe Grove search adapter** and build-scoped 256-bucket sharded `block-map/{00..ff}.json` + `aliases.json` assets (see [ADR 0003](0003-reader-navigation-and-static-sharding.md)).

Required companion rules baked into the adapter:

1. Preserve semantic `lang` attributes on `<article lang="...">` and controlled inline `<span lang="fr">...</span>` markup in rendered HTML while indexing with `forceLanguage: "zh"`.
2. Attach tags, directory prefixes (emitting every ancestor prefix for descendant matching) and language solely via `data-pagefind-filter`, never as body text inside `data-pagefind-body`. Keep navigation chrome outside `data-pagefind-body` and marked `data-pagefind-ignore`.
3. Before calling Pagefind for queries containing Han characters, fan out both the trimmed NFC query and its `Intl.Segmenter("zh", { granularity: "word" })` space-joined form (unioning candidate URLs before literal verification). This heuristic is empirically verified on the frozen corpus; an **M2-03 property test over Han 2–4-grams** is planned to guard boundary tokenization regressions.
4. Fetch **all** candidate results returned by Pagefind without top-N truncation, verify `(libraryId, scopeId, buildId)` and `requestId` freshness, reject fuzzy/partial-word false positives by matching the literal query (NFC + Latin case fold + combining-mark fold) against original block text from `block-map`, merge scoped `aliases.json` (default mode only, full trimmed query, filters first, max 1 per article version, suppressed when an equal-or-better literal hit exists), deduplicate by `(articleId, blockId)`, and sort strictly by `accentTier` (`exact` before `folded`) -> `matchTier` (`exact-title` -> `title-substring` -> `section-heading` -> `body` -> `alias`) -> `articleId` ascending -> `blockOrder` ascending.
5. Render previews directly from original source block text (preserving combining sequences, accents, casing and Han characters).

## Rationale

Both Strategy A and Strategy B passed all `22/22` checks (`16/16` exact frozen F03 v1.0.1 query IDs) in real Chromium, while auto-split multi-language Pagefind failed immediately when queried from `<html lang="en">` because its browser client binds exclusively to the document language. Strategy A delivers identical functional correctness with **`1.52×` smaller pure index data** (`28,090` B vs `42,729` B), **`1.46×` smaller `.pf_index` chunks** (`5,232` B vs `7,657` B), **`3.13×` smaller raw directory output** (`3.45×` smaller after stripping unused UI bundles, avoiding 3× duplicated Pagefind runtime assets), fewer HTTP chunks (`69` vs `147`), faster single-run build (`147.68 ms` vs `272.37 ms`) and query latency (`28.91 ms` vs `41.77 ms` avg), no duplicated mixed-language fragments, and full ICU4X Chinese segmentation (`新证据` and `贝叶斯` both recall, whereas the English index returned `0` hits).

## Consequences

- **Mandatory CJK query segmentation**: Pagefind `1.6.0` segments Chinese phrases (`条件概率` -> `条件`, `概率`) at build time under `forceLanguage: "zh"`, whereas its browser query parser does not split them automatically. Unsegmented `pf.search("条件概率")` returned only `kb-bayes-zh` (`1` hit) and missed `kb-bayes-mixed`; fanning out `Intl.Segmenter("zh", { granularity: "word" })` space-joined `"条件 概率"` recovered both (`2` hits), with the adapter enforcing exact literal substring matching afterward. An M2-03 property test over Han 2–4-grams will verify recall across wider CJK segmentation cases.
- **No reliance on Pagefind's native ranking or `sub_results` granularity**: Pagefind natively folds French diacritics and ranked folded `"ecole"` decoy titles ahead of the exact `"école"` body hit; it also collapsed two distant `"collimated"` paragraphs under `## Collimation procedure` into one heading sub-result (`2` raw sub-results vs `3` block hits including caption). All ranking, accent tiering, deduplication and block targeting live in the shared Grove adapter backed by `block-map`.
- **Fuzzy negative-control filtering**: Pagefind `1.6.0` emitted fuzzy/prefix raw candidates for compound sentinel strings (`BorealisSentinelTerm` -> `kb-shared-title-field`, `TagOnlySentinel` -> `kb-shared-title-prob`, `RetiredBodySentinel` -> `kb-aperture`) even though excluded/draft/retired articles were absent from the index. The adapter strictly filtered all three to `0` hits.
- **Sharded `block-map` scale (`M0-09`)**: Verified in `tests/scale-probe` (`1,000` and `10,000` synthetic articles, `forceLanguage: "zh"`):
  - At `1,000` articles (`10,060` blocks, `253/256` buckets): sharded `_grove/block-map/{00..ff}.json` totals `3,076,799` B raw / `612,717` B gzip (`min 709 / p50 2,406 / p95 3,331 / max 3,959` B gzip per shard) vs `3,054,105` B raw / `132,328` B gzip unsharded; incremental parity verified (`4` files body-only / `6` title+alias, `0` mismatches).
  - At `10,000` articles (`100,060` blocks, `256/256` buckets): sharded `block-map` totals `30,548,905` B raw / `1,944,818` B gzip (`min 5,008 / p50 7,615 / p95 8,914 / max 9,673` B gzip per shard, ~`9.4 KiB` max) vs `30,525,941` B raw / `1,289,954` B gzip unsharded (~`133×` smaller single-result fetch; ~`1.51×` aggregate cross-shard gzip because compression dictionaries do not span files); incremental parity verified (`4` files body-only / `6` title+alias, `0` mismatches). Pagefind `10,000`-article build took `29.84 s` (`16,947,774` B raw, `10,222` chunks = `222` index + `10,000` fragments).
- **Open performance gate (`D39`)**: `warmSearchLatencyMs` P95 (300 ms investigation threshold) remains an **open M2-03 / M5-03 measurement gate**.
- **Inflection separation**: Pagefind recalled `4` raw candidates for `"apertures"` under `forceLanguage: "zh"`; exact literal `"aperture"` recall is guaranteed and inflections remain tested separately without promising stemming.

## Evidence

- `tests/search-feasibility/pagefind.browser.test.ts`: dynamically loads `tests/expectations/f03-search-and-navigation.json` (`expectationSetVersion: "1.0.1"`), asserts exact 1:1 execution of all `16` frozen query IDs (including `d15-*` `expectedRequiredTargets` + ordered `expectedOrderedTopHits` prefix and exact `d23-filter-intersection` `expectedArticleIds`), extra `35`-decoy top-N check and `5` negative controls (`22/22` passed for both Strategy A and Strategy B); `unified-auto` returned `0` hits for `école` from `<html lang="en">`.
- `tests/search-feasibility/adapter.test.ts`: `4/4` unit tests passed covering accent tiers, NFD/NFC equivalence, distant-block separation, repeated-term deduplication, alias suppression, `D23` filter intersection and stale/mismatched response discard.
- `node tests/search-feasibility/run-m0-05-report.ts`: exact raw/runtime/index-data byte breakdown captured on Node `v26.13.1`, Pagefind `1.6.0`, Playwright `1.66.1`, Chromium `161.0.8219.4`.
- `tests/search-feasibility/m0-06-filters-and-landing.browser.test.ts`: completed and passing (`1/1`), covering `D23` intersections, descendant directories, zero-results offer-clear, alias filtering, `page.route`-delayed stale A→B rejection via `rankSearchResults`, `lib-alpha`/`lib-beta` cross-library isolation, pre-UI IME harness smoke check (full reader modal IME deferred to M2-03 / M3-03), HTTP `500` index-failure recovery via real `<nav>` link + DOM `TreeWalker` local Find (skipping `[data-grove-ignore]`, expanding `<details>`), nested `/docs` basePath links, and two distinct `collimated` landing positions clear of the fixed `56px` header with zero `localStorage` writes.
- `tests/scale-probe` (`pnpm probe:scale`): `1,000` and `10,000` article 256-bucket `block-map` sharding and clean-vs-incremental parity verified (`parityVerified: true`).

## Approval

Not required — delegated technical architecture choice implementing `02`, `09`, `10` and `13` (`M0-05`). Note: `d15-*` frozen expectation structure was updated by user decision to `expectationSetVersion: "1.0.1"` (`expectedRequiredTargets` + `expectedOrderedTopHits`) to align with the frozen `docs/09` `rankingContract`.

## Rollback

Because both strategies share the identical Grove search adapter, `block-map` and `aliases.json` contract, switching to Strategy B (`per-language`) requires changing only the build-time index emitter and passing `3` index paths instead of `1` to the client loader. No Markdown content, URLs, entity IDs or personal records change.

## Reconsideration triggers

Revisit if:

1. A future Pagefind upgrade breaks `forceLanguage: "zh"` Latin/French diacritic handling or Chinese segmentation.
2. M2-03 / M5-03 measurements show warm query P95 `> 300 ms` (`D39`), excessive `block-map` shard fetch fan-out, or unacceptable Pagefind fragment count at `10,000` articles (evaluate `maxFragments`).
3. M2-03 Han 2–4-gram property tests uncover CJK recall gaps under `Intl.Segmenter("zh")` fan-out.
4. Unacceptable false-positive fuzzy candidate fan-out hurts query latency before adapter literal filtering.
5. Browser environments lacking `Intl.Segmenter` require a bundled fallback segmenter.
