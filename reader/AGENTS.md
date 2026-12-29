# Static reader UI instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [interface contract](../docs/08-ui-ux-design.md), [navigation contract](../docs/09-search-and-navigation.md) and [acceptance criteria](../docs/13-acceptance-criteria.md).

## Public entry point and boundaries

- Export Static Mode APIs exclusively through [reader/index.ts](index.ts). Downstream modules must never deep-import internal files under `reader/`.
- Strictly browser-safe: compile cleanly under `tsconfig.browser.json` (`types: []`). Never import Node built-ins, `fastify`, `personal/`, or `reader/personal.ts`.
- Allowed internal imports: `core/index.ts` and `search/browser.ts` only.
- Static Mode must never render Notes controls, probe `/api/libraries/*`, or link `/notes/*`.

## Modules

- `styles/tokens.css`: Light and dark design tokens calibrated for >=4.5:1 contrast.
- `styles/shell.css`: Shared 56px top bar, 224px persistent sidebar, `#viewport` sole scroll container with `scrollbar-gutter: stable`, three-column article layout, first-screen inline Related Topics (`<=1100px`, `<=760px`, `320px`, Focus Mode), drawer overlay, and accessible fixed modal overlays.
- `bootstrap.ts`: Synchronous inline `<head>` bootstrap script preventing theme/layout flash before first paint.
- `storage.ts`: Scoped browser storage partitioned by `(libraryId, mode: "static", scopeId)` with explicit session-only fallback and 100-entry deduplicated Recent cap.
- `reading-state.ts`: Four-channel reading state helpers, monotonic `actionSequence` merge (`D09`), and `D10` contextual relocation via `core/index.ts`.
- `history.ts`: Per-visit history snapshot store keeping independent scroll, anchor, tree expansion, sidebar scroll, focus mode, and trigger focus state across repeated visits.
- `navigation.ts`: Single-owner navigation intent (`ordinary`, `continue`, `explicit`, `history`) and `D25` fragment/section-mapping resolution.
- `client.ts`: Shared shell controller, synchronous `astro:after-swap` positioning, `ResizeObserver` anchor-pin guard, abortable shard preview fetcher, and Astro `ClientRouter` swap/buildId-mismatch guards.

## Verification

- Run `pnpm verify` and `pnpm test:browser` after edits. Use [UI verification](../skills/development/ui-verification/SKILL.md) for layout, contrast, motion sampling (`<= 1 CSS px`), and screenshot inspection.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
