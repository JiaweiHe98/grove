# Verification policy

Run `pnpm verify` for every task. Today it checks formatting, lint and strict types for tooling plus Vitest checks on public document links, acceptance IDs, review findings, ordered plan dependencies and prerequisite states. It cannot validate the meaning of translated requirements or exercise a product. Review prose and examples against their original intent.

| Change | Additional evidence once implemented |
|---|---|
| Rule or bug | Unit cases at normal, boundary and invalid inputs. For a fix reproduce a failing case before changing code, then rerun it and adjacent cases |
| Contract or storage | Integration tests for both consumers, version mismatch, interrupted writes, concurrency, retries and recovery |
| UI or navigation | [UI workflow](../../skills/ui-verification/SKILL.md), real browser paths, frame traces, screenshots and applicable approvals |
| Scope or privacy | Synthetic isolation tests, artifact and network inspection, program-only protection checks with safe results |
| Phase exit | Mapped F/V/D scenarios, prior regressions, unresolved defects and rollback exercise |
| Release | Complete [13](../13-acceptance-criteria.md), both load sizes, independent recovery and approval inventory |

Introduce build, E2E and visual scripts with their real targets. Never add a passing placeholder. Keep the public CI job free of private inputs, credentials and uploaded evidence. Run sensitive simulations with program-only checks and isolate unsafe output before any human or agent review.

Freeze inputs and expected failures first. Keep expected values independent of implementation output. Never lower expectations, hide a failed case, regenerate baselines or treat mocks as live results to make a check pass. Record the command, environment, fixture and build version, expected and actual results, status and safe evidence reference. Distinguish Pass, Fail, Blocked, Not run and Pending approval.
