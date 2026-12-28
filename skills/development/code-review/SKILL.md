---
name: code-review
description: Review scoped Grove changes against contracts, failure paths and evidence.
---

# Review a change

1. Establish the authorized paths, task ID and acceptance conditions independently of the implementation. Inspect only permitted public changes. Respect [privacy and scope](../../../AGENTS.md).
2. Trace changed behavior from inputs through validation and persistence to observable output. Check scope leakage, stale state, errors, recovery, dependency direction and compatibility. Compare test expectations to the contracts. Inspect skipped cases and baseline changes.
3. Reproduce important claims using [verification](../../../docs/development/testing.md). Include a failing control where applicable. Check adjacent paths, documentation, [coverage](../../../plans/coverage.md) and the [handoff](../../../plans/records/README.md). Match evidence IDs to real runs and approval scope. Reject partial results claimed as full passes. Recheck outstanding issues and debt. Never open protected evidence.
4. Report findings in descending severity with location, trigger, impact, expected behavior and a concrete correction or test. Flag privacy breaches, data loss, contract violations and missing required evidence as blocking. If no findings remain, state coverage and residual risk.
5. A review-only request does not authorize fixes. For authorized fixes rerun affected checks and review the final changes. Distinguish self-review from independent review.
