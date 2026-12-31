# Development status

The contributor toolchain and documentation are available. Setup grants no product implementation or release authority.

## Current context

**Active tasks** — none.

**Next task** — M4-01.

**Last verified state** — M0-01..M0-10, M1-01..M1-04, M2-01..M2-04, M3-01..M3-04 DONE, plus Pre-M4 Hardening pass complete (`pnpm peers check` clean, `pnpm verify` 29/29 files / 199/199 tests, full `pnpm test:browser` 11/11 suites / 38/38 tests across Chromium & WebKit with 0 failures and 0 skips; approved baseline `m3-personal-baseline-20261230-v2` unchanged with 54 synthetic PNGs in `visual-baselines/m3-personal/`). M4-01 is READY awaiting explicit user authorization.

**Blockers and decisions** — M3 Personal Mode visual baseline updated and confirmed (`m3-personal-baseline-20261230-v2`); V03 real mobile software-keyboard verification remains Blocked (`BUG-001` in `plans/issues.md`; desktop Playwright emulation does not substitute) and is deferred to M5-02 by user decision. Deferred maintainability items (`DEBT-001` browser `waitForTimeout` cleanup, `DEBT-002` monolithic file split plan) are registered in `plans/technical-debt.md`. M2-04 visual baseline confirmed (`m2-static-tools-baseline-20261229-v1`). M2-03 visual baseline confirmed (`m2-search-baseline-20261229-v1`). M1 visual baseline confirmed (`m1-baseline-20261229-v1`). Selected mature `shiki@4.8.2` to respect pnpm `minimumReleaseAge`.

**Resume** — Follow [handoff](../skills/development/handoff/SKILL.md). Compare the next task with actual evidence and check any open records before changing files.

| Phase | Goal | Status |
|---|---|---|
| [M0](M0-foundation.md) | Validate assumptions and build test infrastructure | Complete |
| [M1](M1-reader.md) | Deliver the first static reading flow | Complete |
| [M2](M2-content.md) | Complete content and search | Complete |
| [M3](M3-personal.md) | Add the personal service and notes | Complete |
| [M4](M4-export.md) | Exercise exports and operating workflows | Not started |
| [M5](M5-release.md) | Audit release evidence | Not started |

## How to resume

Read [the entry guide](../AGENTS.md), [roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Phase rows own task status. Each row is a task card with ID, state, prerequisites, deliverable and observable exit criteria. Expand later tasks before starting them as evidence becomes available. Keep prerequisites earlier in phase and task order. Do not infer authorization from READY.

Follow the [workflow](../docs/development/workflow.md). Open a [task record](records/README.md) when work begins. Check the [traceability matrix](coverage.md), [issues](issues.md) and [technical debt](technical-debt.md). Update this overview when the active phase, next action, blocker or needed decision changes. For each handoff include task, scope, commands, observations, safe evidence IDs, missing checks, decisions and next step. Never publish local paths or review material.

List IN PROGRESS, REVIEW, BLOCKED and PENDING APPROVAL IDs under Active tasks in phase order, separated by comma and space. Use none if empty. Refresh the last verified state, blockers, pending decisions and resume instructions at handoff. Use Not started when all tasks are TODO or READY, Complete only when all are DONE, and In progress otherwise. Keep the next task on a READY, IN PROGRESS, REVIEW, PENDING APPROVAL or BLOCKED row. Use none only after all phases complete. Record specific blockers and independent work in the handoff.

## Preparation handoff

Run `pnpm install --frozen-lockfile` and `pnpm verify`. See [toolchain rationale](../docs/decisions/0001-development-toolchain.md). These checks cover repository tooling and document structure. Product evidence belongs in task records.
