# Development status

The contributor toolchain and documentation are available. Setup grants no product implementation or release authority.

## Current context

**Active tasks** — none.

**Next task** — M0-03. Authorized under the current M0-01..M0-03 request to generate two reproducible synthetic test libraries and verify manifests against frozen v1 schemas.

**Last verified state** — M0-01 and M0-02 verified on Node v26.13.1 and v24.24.0 with pnpm 11.25.0 (frozen install, peers check, formatting, lint, dual Node/browser tsc, import boundary checks, frozen schemas and wrong-expectation negative proof).

**Blockers and decisions** — No blocker. ADR 0002 (single-package layout + boundaries) and ADR 0003 (ClientRouter + #viewport + sharded static payloads) accepted. M0-03 is authorized in this session.

**Resume** — Follow [handoff](../skills/development/handoff/SKILL.md). Compare the next task with actual evidence and check any open records before changing files.

| Phase | Goal | Status |
|---|---|---|
| [M0](M0-foundation.md) | Validate assumptions and build test infrastructure | In progress |
| [M1](M1-reader.md) | Deliver the first static reading flow | Not started |
| [M2](M2-content.md) | Complete content and search | Not started |
| [M3](M3-personal.md) | Add the personal service and notes | Not started |
| [M4](M4-export.md) | Exercise exports and operating workflows | Not started |
| [M5](M5-release.md) | Audit release evidence | Not started |

## How to resume

Read [the entry guide](../AGENTS.md), [roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Phase rows own task status. Each row is a task card with ID, state, prerequisites, deliverable and observable exit criteria. Expand later tasks before starting them as evidence becomes available. Keep prerequisites earlier in phase and task order. Do not infer authorization from READY.

Follow the [workflow](../docs/development/workflow.md). Open a [task record](records/README.md) when work begins. Check the [traceability matrix](coverage.md), [issues](issues.md) and [technical debt](technical-debt.md). Update this overview when the active phase, next action, blocker or needed decision changes. For each handoff include task, scope, commands, observations, safe evidence IDs, missing checks, decisions and next step. Never publish local paths or review material.

List IN PROGRESS, REVIEW, BLOCKED and PENDING APPROVAL IDs under Active tasks in phase order, separated by comma and space. Use none if empty. Refresh the last verified state, blockers, pending decisions and resume instructions at handoff. Use Not started when all tasks are TODO or READY, Complete only when all are DONE, and In progress otherwise. Keep the next task on a READY, IN PROGRESS, REVIEW, PENDING APPROVAL or BLOCKED row. Use none only after all phases complete. Record specific blockers and independent work in the handoff.

## Preparation handoff

Run `pnpm install --frozen-lockfile` and `pnpm verify`. See [toolchain rationale](../docs/decisions/0001-development-toolchain.md). These checks cover repository tooling and document structure. Product evidence belongs in task records.
