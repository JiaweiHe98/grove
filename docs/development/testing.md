# Verification policy

Run `pnpm verify` for every task. Today it checks formatting, lint and strict types for tooling plus Vitest checks on public document links, acceptance IDs, review findings, ordered plan dependencies and prerequisite states. It cannot validate the meaning of translated requirements or exercise a product. Review prose and examples against their original intent.

| Change | Additional evidence once implemented |
|---|---|
| Rule or bug | Unit cases at normal, boundary and invalid inputs. For a fix reproduce a failing case before changing code, then rerun it and adjacent cases |
| Contract or storage | Integration tests for both consumers, version mismatch, interrupted writes, concurrency, retries and recovery |
| UI or navigation | [UI workflow](../../skills/development/ui-verification/SKILL.md), real browser paths, frame traces, screenshots and applicable approvals |
| Scope or privacy | Synthetic isolation tests, artifact and network inspection, program-only protection checks with safe results |
| Phase exit | Mapped F/V/D scenarios, prior regressions, unresolved defects and rollback exercise |
| Release | Complete [13](../13-acceptance-criteria.md), both load sizes, independent recovery and approval inventory |

Introduce build, E2E and visual scripts with their real targets. Never add a passing placeholder. Keep the public CI job free of private inputs, credentials and uploaded evidence. Run sensitive simulations with program-only checks and isolate unsafe output before any human or agent review.

Freeze inputs and expected failures first. Keep expected values independent of implementation output. Never lower expectations, hide a failed case, regenerate baselines or treat mocks as live results to make a check pass. Record the command, environment, fixture and build version, expected and actual results, status and safe evidence reference. Distinguish Pass, Fail, Blocked, Not run and Pending approval.

## Planning checks

Verification checks the 30 parent tasks, prerequisites, dashboard states, 28 review mappings and all 59 [case assignments](../../plans/coverage.md). It checks the structure of [records](../../plans/records/README.md), including reported results, evidence IDs and approval fields. Negative controls use in-memory synthetic changes. Reviewers must still verify actual evidence, candidate identity, user decisions, test adequacy, open issues and checklist items. Never infer approval from a passing parser.

## Agent instructions and skills

Check the five directory guides, new module guides, registered skill paths and frontmatter, relative discovery links, context routes and public file references. Use inline code for runnable commands in instructions. The checker recognizes package scripts and the verified pnpm peer check. Extend the command inventory with a real smoke test when introducing more commands. Keep planned Grove invocations in design contracts and phase plans.

Exercise checks with in-memory failures for duplicate names, stale references, missing routes and unsupported commands. Confirm actual discovery in a client that supports repository skills when changing aliases. Manually test task selection and scope. Structural checks cannot establish client behavior, semantic agreement or user permission. Use a checkout that preserves symbolic links for verification.
