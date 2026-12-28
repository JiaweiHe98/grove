---
name: debugging
description: Reproduce a Grove tooling or engine defect, isolate its cause and verify an authorized repair using synthetic inputs.
---

# Debug a Grove failure

Use for an observed failure or regression. For inspection of an unexecuted change use [code review](../code-review/SKILL.md). Check the [root guide](../../../AGENTS.md), affected directory instructions and [case ownership](../../../plans/coverage.md) first.

1. Establish expected behavior from the contract, affected versions, smallest safe input and last known good result. For suspected leakage or data loss stop affected delivery immediately. Use program-only containment checks. Never request private samples or open protected evidence.
2. Reproduce in isolation with an unchanged baseline and a failing control. For a plan defect mutate a copy in memory. For a UI jump follow [UI verification](../ui-verification/SKILL.md) and capture peak displacement. If unavailable record the exact missing condition. Never weaken an assertion to obtain a pass.
3. Change one hypothesis at a time and isolate the first divergent boundary. Separate observed facts from conjecture. Stop identical retries. A diagnosis-only request ends with findings and a proposed test.
4. For an authorized repair keep the regression case, make the smallest scoped change and rerun it, adjacent checks and [verification](../../../docs/development/testing.md). Review the final diff. If unresolved, document a safe next experiment and [handoff](../handoff/SKILL.md).

Report expected and actual behavior, reproduction, cause or remaining uncertainty, impact and verification. For authorized tracking use the [defect register](../../../plans/issues.md).
