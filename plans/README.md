# Development status

**Preparation only.** The contributor toolchain and documentation are available. No product task has started. No product behavior, browser baseline or release has been approved through this setup.

**Next task after explicit implementation authorization** — [M0-01](M0-foundation.md). Freeze the synthetic cases and expected failures before implementing a reader. No technical blocker is currently recorded for writing those cases.

| Phase | Goal | Status |
|---|---|---|
| [M0](M0-foundation.md) | Validate assumptions and build test infrastructure | Not started |
| [M1](M1-reader.md) | Deliver the first static reading flow | Not started |
| [M2](M2-content.md) | Complete content and search | Not started |
| [M3](M3-personal.md) | Add the personal service and notes | Not started |
| [M4](M4-export.md) | Exercise exports and operating workflows | Not started |
| [M5](M5-release.md) | Audit release evidence | Not started |

## How to resume

Read [the entry guide](../AGENTS.md), [roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Phase rows own task status. Each row is a task card with ID, state, prerequisites, deliverable and observable exit criteria. Expand later tasks before starting them as evidence becomes available. Keep prerequisites earlier in phase and task order. Do not infer authorization from READY.

Follow the [workflow](../docs/development/workflow.md). Append a handoff under the relevant phase when work begins. Update this overview when the active phase, next action, blocker or needed decision changes. For each handoff include task, scope, commands, observations, safe evidence IDs, missing checks, decisions and next step. Never publish local paths or review material.

## Preparation handoff

Run `pnpm install --frozen-lockfile` and `pnpm verify`. See [toolchain rationale](../docs/decisions/0001-development-toolchain.md). These checks cover repository tooling and document structure. M0 search selection, product builds, browser tests and performance measurements remain outstanding.
