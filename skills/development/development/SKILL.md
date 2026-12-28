---
name: development
description: Plan, implement and hand off an authorized Grove engine task.
---

# Develop one task

1. Follow [AGENTS.md](../../../AGENTS.md) and [workflow](../../../docs/development/workflow.md). For non-product maintenance use the root guide and affected directory rules without changing phase state. For authorized product work find the task in [plans](../../../plans/README.md). Verify prerequisites against evidence. Stop affected work on a missing authorization or contract conflict.
2. Name the allowed changes, exclusions, expected failures, checks and rollback. For fixes, follow [debugging](../debugging/SKILL.md). Use synthetic inputs only. For product work only, open the [task record](../../../plans/records/README.md), check [case ownership](../../../plans/coverage.md) and set the phase row to IN PROGRESS. Record blockers and interruptions under the exception rules.
3. Make the smallest complete change. Follow [engineering](../../../docs/development/engineering.md) and [module boundaries](../../../docs/development/architecture.md). Update tests and documentation with it. Escalate material decisions before implementing them.
4. Run [checks](../../../docs/development/testing.md). Use [UI verification](../ui-verification/SKILL.md) for UI changes. Move an active product task to REVIEW. For every change perform [code review](../code-review/SKILL.md).
5. Apply the completion criteria and [Git discipline](../../../docs/development/git.md). Update the changelog. For product work synchronize the record, phase row and active task summary in the same change. Run verification again after status changes. Use [handoff](../handoff/SKILL.md) for an interruption or transfer. Report evidence, outstanding risks, decisions and the next step.
