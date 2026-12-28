---
name: development
description: Plan, implement and hand off an authorized Grove engine task.
---

# Develop one task

1. Follow [AGENTS.md](../../AGENTS.md) and [workflow](../../docs/development/workflow.md). Find the task in [plans](../../plans/README.md). Verify prerequisites against evidence. Stop affected work on a missing authorization or contract conflict.
2. Name the allowed changes, exclusions, expected failures, checks and rollback. For fixes, reproduce first. Use synthetic inputs only. Set the phase row to IN PROGRESS.
3. Make the smallest complete change. Follow [engineering](../../docs/development/engineering.md) and [module boundaries](../../docs/development/architecture.md). Update tests and documentation with it. Escalate material decisions before implementing them.
4. Run [checks](../../docs/development/testing.md). Use [UI verification](../ui-verification/SKILL.md) for UI changes. Enter REVIEW and perform [code review](../code-review/SKILL.md).
5. Apply the completion criteria and [Git discipline](../../docs/development/git.md). Update the task, dashboard and changelog. Report evidence, outstanding risks, decisions and the next step.
