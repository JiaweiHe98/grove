# Grove project map

## Available now

| Area | Entry point | Responsibility |
|---|---|---|
| Repository | [Root instructions](../../AGENTS.md) and [setup](../../README.md) | Scope, reading order and contributor commands |
| Documentation | [Documentation instructions](../AGENTS.md) and [design baseline](../01-product-requirements.md) | Product contracts, decisions and engineering standards |
| Planning | [Planning instructions](../../plans/AGENTS.md) and [dashboard](../../plans/README.md) | Current work, task dependencies and evidence |
| Workflows | [Skill instructions](../../skills/AGENTS.md) and [registry](../../skills/README.md) | Reusable procedures and operator readiness |
| Contributor tooling | [Tooling instructions](../../tooling/AGENTS.md), [plan validator](../../tooling/plan.ts), [contract tests](../../tooling/contracts.test.ts), [agent checks](../../tooling/agents.test.ts) and [plan tests](../../tooling/plan.test.ts) | Validate public documentation and synthetic progress transitions |
| Verification | [Scripts](../../package.json) and [CI](../../.github/workflows/verify.yml) | Run contributor checks with `pnpm verify` |
| Tests and fixtures | [Test instructions](../../tests/AGENTS.md) and [frozen expectations](../../tests/expectations/README.md) | Synthetic expectation sets, negative controls and future fixture suites |
| Design preview | [Preview guide](../../prototypes/AGENTS.md) and [comparison](../../prototypes/design-review.md) | Standalone offline style and interaction mockup, non-authoritative |

## Planned product modules

No product module or Grove command is ready. [Architecture](../02-system-architecture.md) defines the future pipeline and [module boundaries](../development/architecture.md) defines allowed imports. The CLI selects a library. Content produces validated blocks. Build filters scope, renders reader pages and indexes approved output through search. Personal services stay separate. Core supplies identity and coordinate contracts.

When core, content, search, reader, build, personal, cli or tests first appears, add its scoped AGENTS.md and verified paths to the available table. Describe inputs, public entry points, prohibited dependencies, failure modes, required tests and related skills. Update checks for actual paths if the approved project layout differs. Never add empty product directories to satisfy the map.
