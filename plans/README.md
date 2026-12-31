# Development status

The contributor toolchain and documentation are available. Setup grants no product implementation or release authority.

## Current context

**Active tasks** — none.

**Next task** — none.

**Last verified state** — All phases M0–M5 Complete (`M5-01`–`M5-04` `DONE`): `pnpm peers check` clean, `pnpm verify` 33/33 files / 213/213 tests, full `pnpm test:browser` 12/12 suites / 40/40 tests across Chromium 161.0.8219.4 & WebKit 27.2 with 0 failures and 0 unexpected skips; `M5-02` visual/motion/baseline audit (`4/4` baselines `178/178` SHA-256 intact, `196` RC captures, `132/132` motion traces `0 CSS px`, contrast `>=6.12:1`, `V03` real mobile software keyboard explicitly waived for v1 under `m5-v03-waiver-20261231-v1`), `M5-03` 1k/10k cold/warm scale trials (`F12`/`D39`, warm search p95 `44.2 ms` / `121.1 ms <= 300 ms`, single-save p95 `61.4 ms` / `64.0 ms <= 500 ms`), and `M5-04` 59-case audit (`58/59` Pass, `1/59` `V03` explicit v1 User Waiver, `0` Fail) & rollback rehearsal (`3/3` suites, `8/8` tests) signed off by the user (`m5-release-signoff-20261231-v1`, 2026-12-31).

**Blockers and decisions** — `BUG-001` (`V03` real mobile device or iOS/Android simulator software-keyboard verification) received an explicit v1 User Waiver (`m5-v03-waiver-20261231-v1`, 2026-12-31) accepting M3-03/M5-02 `visualViewport` adaptation, `390x844` layouts, and desktop Playwright evidence for v1 scope while keeping real-device/simulator verification tracked post-v1 in `plans/issues.md` (not claimed as a real-device Pass). Environment caveat: VM runs Node `v22.23.5` (CI exercises `.node-version` `26.13.1` and `24.24.0`). Non-blocking maintainability debt (`DEBT-001` browser `waitForTimeout` cleanup, `DEBT-002` monolithic file split plan) remains tracked in `plans/technical-debt.md`. All four visual baselines (`m1-baseline-20261229-v1`, `m2-search-baseline-20261229-v1`, `m2-static-tools-baseline-20261229-v1`, `m3-personal-baseline-20261230-v2`) and `M4-01` export approval (`m4-01-approval-20261231-v1`) are reconciled. Selected mature `shiki@4.8.2` to respect pnpm `minimumReleaseAge`.

**Resume** — All v1 implementation and release-review phases (M0–M5) are Complete. Await explicit user instruction before creating any release tag (e.g. `v1.0.0`) or starting post-v1 work (including post-v1 real-device `V03` verification under `BUG-001`).

| Phase | Goal | Status |
|---|---|---|
| [M0](M0-foundation.md) | Validate assumptions and build test infrastructure | Complete |
| [M1](M1-reader.md) | Deliver the first static reading flow | Complete |
| [M2](M2-content.md) | Complete content and search | Complete |
| [M3](M3-personal.md) | Add the personal service and notes | Complete |
| [M4](M4-export.md) | Exercise exports and operating workflows | Complete |
| [M5](M5-release.md) | Audit release evidence | Complete |

## How to resume

Read [the entry guide](../AGENTS.md), [roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Phase rows own task status. Each row is a task card with ID, state, prerequisites, deliverable and observable exit criteria. Expand later tasks before starting them as evidence becomes available. Keep prerequisites earlier in phase and task order. Do not infer authorization from READY.

Follow the [workflow](../docs/development/workflow.md). Open a [task record](records/README.md) when work begins. Check the [traceability matrix](coverage.md), [issues](issues.md) and [technical debt](technical-debt.md). Update this overview when the active phase, next action, blocker or needed decision changes. For each handoff include task, scope, commands, observations, safe evidence IDs, missing checks, decisions and next step. Never publish local paths or review material.

List IN PROGRESS, REVIEW, BLOCKED and PENDING APPROVAL IDs under Active tasks in phase order, separated by comma and space. Use none if empty. Refresh the last verified state, blockers, pending decisions and resume instructions at handoff. Use Not started when all tasks are TODO or READY, Complete only when all are DONE, and In progress otherwise. Keep the next task on a READY, IN PROGRESS, REVIEW, PENDING APPROVAL or BLOCKED row. Use none only after all phases complete. Record specific blockers and independent work in the handoff.

## Preparation handoff

Run `pnpm install --frozen-lockfile` and `pnpm verify`. See [toolchain rationale](../docs/decisions/0001-development-toolchain.md). These checks cover repository tooling and document structure. Product evidence belongs in task records.
