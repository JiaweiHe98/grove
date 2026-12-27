# Grove

Grove is a design for a local-first knowledge base built around plain Markdown. The goal is to let readers browse, search, and follow connections across articles while keeping personal annotations separate from the material they share.

**Status** · Design specifications only. The CLI, reading interface, and personal service have not been implemented or tested.

## Reading modes

- **Static mode** serves a self-contained site with multilingual search, navigation, and browser-local reading preferences. A partial export requires review of the exact files to be shared.
- **Personal mode** adds a local service for private annotations and reading state. Annotation processing starts in the IDE at the user's request.

## Repository boundaries

This repository contains the engine specifications and the [UI verification workflow](skills/ui-verification/SKILL.md). Knowledge files and their maintenance workflows belong in a separate library repository. Personal records belong in a third, private repository. Engine development uses synthetic fixtures.

## Design guide

The interface is specified in English. The design documents are written in Chinese.

| Topic | Documents |
|---|---|
| Product and architecture | [Requirements](docs/01-product-requirements.md) · [Architecture](docs/02-system-architecture.md) · [Repository boundaries](docs/03-repository-structure.md) |
| Knowledge and annotations | [Markdown](docs/04-content-specification.md) · [Annotations](docs/05-annotation-system.md) · [Organization](docs/06-knowledge-organization.md) · [Ingestion](docs/07-ingestion-workflow.md) |
| Reading and data | [Interface](docs/08-ui-ux-design.md) · [Search and navigation](docs/09-search-and-navigation.md) · [Data contracts](docs/10-data-and-storage.md) |
| Delivery | [Agent workflow](docs/11-agent-workflow.md) · [Roadmap](docs/12-implementation-roadmap.md) · [Acceptance criteria](docs/13-acceptance-criteria.md) |

See [AGENTS.md](AGENTS.md) for the reading order and [CHANGELOG.md](CHANGELOG.md) for design changes.
