# 0003 · Reader navigation transitions, `#viewport` scrolling and sharded static payloads

- Status: Accepted
- Date: 2026-12-28
- Scope: Frontend route transition strategy, shell persistence, `#viewport` scrolling ownership and static discovery asset sharding
- Related task and contracts: M0-02, [02 §5](../02-system-architecture.md), [08](../08-ui-ux-design.md), [09](../09-search-and-navigation.md), [10](../10-data-and-storage.md), [13](../13-acceptance-criteria.md) (V01, V02, V04, V06, F04, F12, D38, D39)

## Problem

Grove must support up to 10,000 static articles on ordinary static hosting while maintaining `<= 1 CSS px` peak displacement on stationary shell anchors during navigation and interaction (`D38`), preserving sidebar/tree expansion and scroll position across routes (`V01`, `08`), keeping reading position ownership single-sourced (`09`), and avoiding $O(N^2)$ HTML page bloat (`D39`).

## Alternatives assessed

### Navigation transition strategy

| Criterion | Astro `<ClientRouter />` with `transition:animate="none"` | Pure MPA with `sessionStorage` state restore |
|---|---|---|
| Shell persistence (`V01`, `08`) | `transition:persist` keeps the 56 px top bar and left sidebar DOM intact across navigations without teardown or scroll reset | Full document reload tears down and re-paints sidebar and top bar on every click, risking transient flashes and lost scroll/focus |
| Motion stability (`D38`) | Disabling view-transition animations (`transition:animate="none"`) removes cross-fade/morph jumps while keeping stationary coordinates fixed | Hard navigation causes full-frame repaint and font/scroll re-settlement |
| State and overlay hygiene | Requires explicit cleanup of transient overlays, Find highlights and in-flight previews on `astro:before-swap`, plus hard-navigation fallback on `buildId`/`scopeId` mismatch | Fresh JS context on every load simplifies teardown at the cost of re-initializing React islands and indexes |
| Progressive enhancement | Standard `<a href>` links work unchanged with JS disabled or when opening new tabs | Same |

### Static discovery payload strategy

| Criterion | Inline JSON in every HTML page | External build-scoped sharded static JSON assets |
|---|---|---|
| 10,000-article output size | $O(N^2)$ duplication of tree, aliases and previews across every article HTML file | Single shared tree and alias payloads plus prefix-sharded preview buckets fetched only on demand |
| Cacheability and scope validation | No shared cache across articles | Content-hashed filenames under `<basePath>/_grove/` validated against `(libraryId, scopeId, buildId)` before rendering |
| Failure isolation | Bloat slows initial parse even when user never opens a preview | Failed preview fetch leaves direct links and article reading fully usable |

## Choice

1. **Navigation and shell persistence**: Use **Astro `<ClientRouter />`** with `transition:animate="none"` and `transition:persist` on the top bar and left sidebar shell.
   - Apply saved theme and reading-layout CSS variables via a synchronous inline `<head>` bootstrap script before first paint to prevent light/dark or layout flashes.
   - Keep body scrolling inside `#viewport` below the fixed 56 px top bar with reserved scrollbar space (`scrollbar-gutter: stable` or always-reserved scroll track) so opening overlays or switching pages cannot shift horizontal coordinates.
   - Set `history.scrollRestoration = "manual"` and assign a single positioning owner per navigation intent (top, Continue reading, explicit target/fragment, or per-history snapshot).
   - On `astro:before-swap`, dismiss transient popovers/Find highlights and cancel in-flight preview requests; fall back to full document navigation whenever `buildId` or `scopeId` changes, or when JS is unavailable.
2. **External sharded static discovery payloads**: Emit scoped JSON assets under `<basePath>/_grove/` rather than inlining them into HTML pages:
   - `manifest.json`: `{ libraryId, scopeId, buildId, mode, schemaVersion, assets: { tree, aliases, previewPrefix, previewBuckets } }`.
   - `tree.{hash}.json`: navigation tree, topic/version counts and minimal display labels strictly within scope.
   - `aliases.{hash}.json`: scoped normalized alias lookup for default search only (excluded from title-only search and reading time).
   - `previews/{00..ff}.json`: deterministic 256-bucket SHA-256 prefix shards keyed by `articleId` (emit only non-empty buckets), loaded on demand on hover/explicit preview with abort/staleness checks and `(libraryId, scopeId, buildId)` verification.

## Consequences

- Keeps HTML pages lean for 10,000-article static builds while preserving ordinary static hosting compatibility (`F04`).
- Eliminates sidebar/top-bar flicker across article clicks and supports `<= 1 CSS px` stationary anchor stability (`D38`).
- Adds client-side lifecycle invariants (swap cleanup, `buildId` mismatch hard reload, manual scroll ownership) that must be verified via Playwright E2E and motion traces starting at M1-02/M1-03.
- Static discovery payload sizes must be recorded in `F12`/`D39` measurements.

## Evidence

- Design contracts `02 §5`, `08`, `09`, `10`, `13` and prototype scrollbar/viewport stability baseline (`prototypes/stability.mjs`).
- Runtime measurements and feasibility verification remain pending for M0-09 (10,000-article build/shard probe) and M1-02/M1-03 (real Astro shell E2E and motion traces).

## Approval

Not required — delegated engineering architecture choice implementing `02 §5`, `08`, `09` and `13`.

## Rollback

Disable `<ClientRouter />` (reverting to pure MPA) without changing article URLs, Markdown inputs or `<basePath>/_grove/` asset formats. Shard bucket count (256) can be tuned in a single manifest/build change without altering runtime validation contracts.

## Reconsideration triggers

Revisit if M0-09 measurements show excessive HTTP request count or shard byte size at 10,000 articles, if M1-02/M1-03 WebKit or Chromium traces reveal irreducible focus/scroll bugs under `<ClientRouter />`, or if `D38` stationary-axis checks fail during swaps.
