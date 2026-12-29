# Grove

Grove is a design for a local-first knowledge base built around plain Markdown. The goal is to let readers browse, search, and follow connections across articles while keeping personal annotations separate from the material they share.

**Status** · Development tooling and design specifications are available. The CLI, reading interface, and personal service have not been implemented or tested.

For an interactive design preview, open `prototypes/index.html` locally in a browser. It uses synthetic examples and resets on reload.

## Reading modes

- **Static mode** serves a self-contained site with multilingual search, navigation, and browser-local reading preferences. A partial export requires review of the exact files to be shared.
- **Personal mode** adds a local service for private annotations and reading state. Annotation processing starts in the IDE at the user's request.

## Repository boundaries

This repository contains the engine specifications and the [UI verification workflow](skills/development/ui-verification/SKILL.md). Knowledge files and their maintenance workflows belong in a separate library repository. Personal records belong in a third, private repository. Engine development uses synthetic fixtures.

## Design guide

Project documentation, code and interface text use English. Multilingual test inputs retain their original spelling.

| Topic | Documents |
|---|---|
| Product and architecture | [Requirements](docs/01-product-requirements.md) · [Architecture](docs/02-system-architecture.md) · [Repository boundaries](docs/03-repository-structure.md) |
| Knowledge and annotations | [Markdown](docs/04-content-specification.md) · [Annotations](docs/05-annotation-system.md) · [Organization](docs/06-knowledge-organization.md) · [Ingestion](docs/07-ingestion-workflow.md) |
| Reading and data | [Interface](docs/08-ui-ux-design.md) · [Search and navigation](docs/09-search-and-navigation.md) · [Data contracts](docs/10-data-and-storage.md) |
| Delivery | [Agent workflow](docs/11-agent-workflow.md) · [Roadmap](docs/12-implementation-roadmap.md) · [Acceptance criteria](docs/13-acceptance-criteria.md) |

See [AGENTS.md](AGENTS.md) for the reading order and [CHANGELOG.md](CHANGELOG.md) for design changes.

## Contributor setup

Use Node.js 26.13.1 (see `.node-version`) and pnpm 11.25.0. From the repository root run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm verify
```

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck` or `pnpm test` separately to diagnose failures. Use `pnpm peers check` after dependency changes. CI is configured to verify on Node 24.24.0 and 26.13.1 for pushes and pull requests. This checks tooling and documentation structure only. No application, browser suite or build command exists yet. When starting M0-08, install the test browsers with `pnpm exec playwright install chromium webkit`.

## Agent entry points

Start with [AGENTS.md](AGENTS.md), the [context index](docs/agent/README.md) and [skill registry](skills/README.md). Development workflows are available now. Engine operations await the CLI. Knowledge maintenance stays in the separate library repository.

## Development

Use the [case assignments](plans/coverage.md), [task record format](plans/records/README.md), [issue register](plans/issues.md), [debt register](plans/technical-debt.md) and [maintenance and release policy](docs/development/maintenance.md).

Start with the [status and next task](plans/README.md). Read the [workflow and completion criteria](docs/development/workflow.md), [engineering standards](docs/development/engineering.md), [module rules](docs/development/architecture.md), [testing policy](docs/development/testing.md), [Git policy](docs/development/git.md) and [decision records](docs/decisions/README.md). The [development](skills/development/development/SKILL.md) and [review](skills/development/code-review/SKILL.md) workflows are local to this repository.
