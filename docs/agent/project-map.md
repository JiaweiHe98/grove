# Grove project map

## Available now

| Area | Entry point | Responsibility |
|---|---|---|
| Repository | [Root instructions](../../AGENTS.md) and [setup](../../README.md) | Scope, reading order and contributor commands |
| Documentation | [Documentation instructions](../AGENTS.md) and [design baseline](../01-product-requirements.md) | Product contracts, decisions and engineering standards |
| Planning | [Planning instructions](../../plans/AGENTS.md) and [dashboard](../../plans/README.md) | Current work, task dependencies and evidence |
| Workflows | [Skill instructions](../../skills/AGENTS.md) and [registry](../../skills/README.md) | Reusable procedures and operator readiness |
| Contributor tooling | [Tooling instructions](../../tooling/AGENTS.md), [plan validator](../../tooling/plan.ts), [boundary checker](../../tooling/boundaries.ts), [contract tests](../../tooling/contracts.test.ts), [agent checks](../../tooling/agents.test.ts), [plan tests](../../tooling/plan.test.ts) and [boundary tests](../../tooling/boundaries.test.ts) | Validate public documentation, synthetic progress transitions and module import boundaries |
| Verification | [Scripts](../../package.json), [CI](../../.github/workflows/verify.yml), [ADR 0002](../decisions/0002-package-layout-and-boundaries.md), [ADR 0003](../decisions/0003-reader-navigation-and-static-sharding.md) and [ADR 0004](../decisions/0004-search-strategy.md) | Run contributor checks with `pnpm verify` and record architecture decisions |
| Tests and fixtures | [Test instructions](../../tests/AGENTS.md), [frozen expectations](../../tests/expectations/README.md), [frozen schemas](../../tests/schemas/README.md) and [synthetic libraries](../../tests/fixtures/README.md) | Synthetic expectation sets, frozen v1 schemas, browser TS isolation, smoke controls and dual reproducible test libraries |
| Core domain contracts | [Core instructions](../../core/AGENTS.md) and [entry point](../../core/index.ts) | Zero-dependency errors, SHA-256 hashing, entity IDs, NFC POSIX paths, routing, version invariance, Unicode coordinates, `data-grove-ignore` mapping, relocation, scope-aware page models and citation targets |
| Content and site model | [Content instructions](../../content/AGENTS.md) and [entry point](../../content/index.ts) | Zod v4 schemas, single unified/remark/rehype/sanitize AST pipeline, KaTeX/Shiki/Mermaid build-time rendering, D17/D37 reading budgets, offline `check`, safe library loading, D18/D20/D21/D22 rules and 256-bucket static discovery shards |
| Search and local Find | [Search instructions](../../search/AGENTS.md), [Node entry point](../../search/index.ts) and [browser entry point](../../search/browser.ts) | Unified `forceLanguage: "zh"` Pagefind 1.6.0 indexing, browser-safe CJK-segmented search adapter with D16/D23/D24 ranking and alias lookup, and offline DOM `TreeWalker` Find in article |
| Static reader UI | [Reader instructions](../../reader/AGENTS.md) and [entry point](../../reader/index.ts) | Browser-safe light/dark design tokens, fixed header/sidebar shell, `#viewport` scrolling, scoped browser storage, copy/footnote tools, Search overlay, Find bar, and Astro `ClientRouter` guards |
| Static build pipeline | [Build instructions](../../build/AGENTS.md) and [entry point](../../build/index.ts) | Programmatic Astro 7 static build, Pagefind indexing, `_grove/` shard emission, output hygiene verification and atomic swap with rollback |
| Personal service | [Personal instructions](../../personal/AGENTS.md) and [entry point](../../personal/index.ts) | Fixed-port loopback Fastify service, binding validation, cookie/CSRF session handshake, SSE lifecycle events, cross-process locking, revisioned note CRUD, drafts, favorites and reading state |
| CLI | [CLI instructions](../../cli/AGENTS.md) and [entry point](../../cli/index.ts) | `build`, `check`, `bind` and `start` commands executable on Node 24/26 |
| Design preview | [Preview guide](../../prototypes/AGENTS.md) and [comparison](../../prototypes/design-review.md) | Standalone offline style and interaction mockup, non-authoritative |

## Planned product modules

No product module or Grove command is ready. [Architecture](../02-system-architecture.md) defines the future pipeline and [module boundaries](../development/architecture.md) defines allowed imports. The CLI selects a library. Content produces validated blocks. Build filters scope, renders reader pages and indexes approved output through search. Personal services stay separate. Core supplies identity and coordinate contracts.

When core, content, search, reader, build, personal, cli or tests first appears, add its scoped AGENTS.md and verified paths to the available table. Describe inputs, public entry points, prohibited dependencies, failure modes, required tests and related skills. Update checks for actual paths if the approved project layout differs. Never add empty product directories to satisfy the map.
