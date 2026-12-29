# Development status

The contributor toolchain and documentation are available. Setup grants no product implementation or release authority.

## Current context

**Active tasks** — none.

**Next task** — M2-01. Await explicit user authorization before starting M2 (or M3-01).

**Last verified state** — M0-01..M0-10 and M1-01..M1-04 DONE; first M1 static visual baseline confirmed (`m1-baseline-20261229-v1`, candidate `m1-04-20261229-v1`, 66 synthetic PNGs and SHA-256 manifest in `visual-baselines/m1-static/`, 32/32 motion traces 0 CSS px peak/final, min contrast 6.42:1, 0 overflow, 0 unexpected requests). Verified on Node v26.13.1 (pnpm peers check clean, pnpm verify 21/21 files / 142/142 tests, pnpm test:browser 5/5 files / 20/20 tests) and Node v24.24.0 (pnpm peers check clean, pnpm verify 21/21 files / 142/142 tests).

**Blockers and decisions** — M1 visual baseline gate completed with `m1-baseline-20261229-v1` (excluding Notes/Personal). M2-01 is READY; do not start M2 or M3 without explicit authorization. ADR 0002, ADR 0003 and ADR 0004 accepted. V03 mobile software keyboard remains Blocked pending real mobile device/simulator.

**Resume** — Follow [handoff](../skills/development/handoff/SKILL.md). Compare the next task with actual evidence and check any open records before changing files.

| Phase | Goal | Status |
|---|---|---|
| [M0](M0-foundation.md) | Validate assumptions and build test infrastructure | Complete |
| [M1](M1-reader.md) | Deliver the first static reading flow | Complete |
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
