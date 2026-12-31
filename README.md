# Grove

Grove is a local-first knowledge base engine built around plain Markdown. It lets readers browse, search, and follow connections across articles while keeping personal annotations and reading state strictly separated from shared static output.

**Status** · Grove Engine **v1.0.0** is complete across phases **M0–M5** with release-candidate acceptance signed off. The static reading site, fixed-port loopback Personal Mode service, offline checker, partial export approval workflow, schema migration runner, and restricted `grove notes` annotation and snapshot workflow are implemented and verified against synthetic libraries. `V03` real mobile device / native simulator software-keyboard verification carries an explicit v1 user waiver and remains tracked post-v1 in the [issue register](plans/issues.md).

For an interactive style reference, open [prototypes/index.html](prototypes/index.html) locally in a browser. It uses synthetic examples, resets on reload, and establishes visual style only.

## Reading modes

- **Static mode** produces a zero-backend, self-contained reading site with unified multilingual Pagefind search, offline KaTeX math, Shiki code highlighting, Mermaid diagrams, browser-local reading progress and preferences, and partial export approval (`full`, `category`, `selected`) guarded by output hygiene checks that block private-data leaks.
- **Personal mode** runs a fixed-port `127.0.0.1` loopback service enforcing Host, Origin, `Sec-Fetch-Site`, HttpOnly Cookie, CSRF, and binding checks. It persists private annotations, highlights, favorites, and reading state, pushes SSE lifecycle notifications, and enforces the `Agent Keep Out` isolation boundary. Annotation processing starts in the IDE at the user's request.

## CLI overview

The `grove` CLI is exposed via `"bin": { "grove": "./cli/bin.ts" }` in [package.json](package.json) and runs natively on Node.js 24.24.0 or 26.13.1 without a separate build step. See [cli/index.ts](cli/index.ts) for the command router. Grove never pushes to Git remotes or deploys automatically.

| Command | Purpose |
|---|---|
| `grove check` | Run offline validation across `--scope published`, `proposed`, or `draft` |
| `grove build` | Build a self-contained static reading site (`--scope full\|category\|selected`) |
| `grove export` | Build and approve standalone `full`, `category`, or `selected` exports with dependency enumeration, sharing variants, and leak checks |
| `grove bind` | Validate library and optional personal roots and write fixed-port device bindings under `$GROVE_HOME` |
| `grove start` | Start the fixed-port `127.0.0.1` loopback reading and Personal Mode service with SSE notifications |
| `grove migrate` | Validate and apply schema migrations on isolated copies with rollback protection (`--dry-run`, `--target-version`) |
| `grove notes <subcommand>` | Run restricted program-only annotation workflows (`queue`, `read`, `begin`, `commit`, `archive`, `resume`, `snapshot`) respecting `Agent Keep Out` |

```sh
# Validate a library and build a static site
grove check --library ./library --scope published
grove build --library ./library --out ./dist

# Export a reviewed partial package
grove export --library ./library --out ./export --scope selected --id kb-example --approve-candidate sha256:...

# Bind roots and start the loopback Personal Mode service
grove bind --library ./library --personal ./personal --port 4321
grove start --library ./library --personal ./personal --port 4321

# Preview a schema migration or inspect the filtered note queue
grove migrate --library ./library --personal ./personal --dry-run
grove notes queue --library ./library --personal ./personal --json
```

## Repository structure and boundaries

This public repository contains the Grove engine, design specifications, synthetic test suites, and the [UI verification workflow](skills/development/ui-verification/SKILL.md). Real knowledge files and content maintenance workflows belong in a separate library repository; personal records belong in a third, private repository. Engine development and verification use synthetic fixtures only.

| Directory | Responsibility |
|---|---|
| `core/` | Zero-dependency contracts, errors, SHA-256 hashing, canonical JSON, routes, Unicode coordinates, anchors, and site-model primitives |
| `content/` | Markdown/frontmatter loader, Zod schemas, unified/remark/rehype/sanitize pipeline, offline KaTeX/Shiki/Mermaid rendering, reading budgets, offline checker, and export scope analysis |
| `search/` | Unified multilingual Pagefind indexing, ranking/filter adapter, and in-article local Find |
| `reader/` | Browser-safe static and Personal Mode client scripts, reading/history/navigation state, search/preview/image-viewer/notes UI, and stylesheets |
| `build/` | Astro static site builder, atomic directory swaps, output hygiene verification, export approval/packaging, change sequences, and migration runner |
| `personal/` | Fastify loopback service, binding/session/CSRF security, atomic stores, cross-process locks, SSE hub, HTML composition, and restricted `grove notes` workflow |
| `cli/` | `grove` CLI entry point (`bin.ts`, `index.ts`) and command handlers |
| `docs/` | Product, architecture, content, UI, data, and workflow specifications, agent index, and decision records |
| `plans/` | M0–M5 phase plans, task records, acceptance coverage matrix, issue register, and technical debt register |
| `skills/` | Repository-local development, code review, debugging, handoff, and UI verification workflows |
| `tests/` | Frozen expectations, Draft 2020-12 schemas, synthetic fixture generator, unit/integration suites, Playwright browser suites, motion harness, privacy simulation, and scale probes |
| `visual-baselines/` | Approved synthetic PNG visual baselines and SHA-256 manifests for M1–M3 |

## Design guide

Project documentation, code, and interface text use English. Multilingual test inputs retain their original spelling.

| Topic | Documents |
|---|---|
| Product and architecture | [Requirements](docs/01-product-requirements.md) · [Architecture](docs/02-system-architecture.md) · [Repository boundaries](docs/03-repository-structure.md) |
| Knowledge and annotations | [Markdown](docs/04-content-specification.md) · [Annotations](docs/05-annotation-system.md) · [Organization](docs/06-knowledge-organization.md) · [Ingestion](docs/07-ingestion-workflow.md) |
| Reading and data | [Interface](docs/08-ui-ux-design.md) · [Search and navigation](docs/09-search-and-navigation.md) · [Data contracts](docs/10-data-and-storage.md) |
| Delivery | [Agent workflow](docs/11-agent-workflow.md) · [Roadmap](docs/12-implementation-roadmap.md) · [Acceptance criteria](docs/13-acceptance-criteria.md) |

See [AGENTS.md](AGENTS.md) for the reading order and [CHANGELOG.md](CHANGELOG.md) for release and design history.

## Setup, verification, and CI

Use Node.js 26.13.1 (see `.node-version`) or Node.js 24.24.0 with pnpm 11.25.0. From the repository root:

```sh
# Install locked dependencies and verify peer resolution
pnpm install --frozen-lockfile
pnpm peers check

# Run format check, ESLint, dual-tsconfig typecheck, and Node unit/integration tests
pnpm verify

# Install Playwright browsers and run Chromium & WebKit E2E, search, motion, and Personal UI suites
pnpm exec playwright install chromium webkit
pnpm test:browser

# Run the 1,000 / 10,000-article synthetic scale probe
pnpm probe:scale
```

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, or `pnpm test` individually to diagnose failures. GitHub Actions ([.github/workflows/verify.yml](.github/workflows/verify.yml)) runs `pnpm peers check` and `pnpm verify` on Node.js 24.24.0 and 26.13.1 and executes the Playwright Chromium and WebKit `browser` E2E job on pushes and pull requests.

## Agent entry points

Start with [AGENTS.md](AGENTS.md), the [context index](docs/agent/README.md), and the [skill registry](skills/README.md). Engine CLI commands and development workflows are available in this repository; knowledge maintenance stays in the separate library repository.

## Development

Use the [development status](plans/README.md), [case assignments](plans/coverage.md), [task record format](plans/records/README.md), [issue register](plans/issues.md), [debt register](plans/technical-debt.md), [CHANGELOG.md](CHANGELOG.md), and [maintenance and release policy](docs/development/maintenance.md).

Read the [workflow and completion criteria](docs/development/workflow.md), [engineering standards](docs/development/engineering.md), [module rules](docs/development/architecture.md), [testing policy](docs/development/testing.md), [Git policy](docs/development/git.md), and [decision records](docs/decisions/README.md). The [development](skills/development/development/SKILL.md) and [review](skills/development/code-review/SKILL.md) workflows are local to this repository.
