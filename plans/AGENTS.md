# Planning instructions

Start with the [root guide](../AGENTS.md) and [dashboard](README.md). A planning or review request cannot start a product task.

- Phase rows own parent IDs, prerequisites and states. [Coverage](coverage.md) assigns assertions from [13](../docs/13-acceptance-criteria.md). Keep stable IDs. Split work into steps inside the [record](records/README.md) without deleting gates.
- Before changing state check real files, dependencies, evidence and relevant approvals. Follow the [workflow](../docs/development/workflow.md) and the narrow [M1 exception](M1-reader.md). Reopen invalidated work. Do not report full coverage from a partial run.
- Use [handoff](../skills/development/handoff/SKILL.md) to reconcile the task record, active IDs, next action and phase summary together. Keep raw evidence outside the repository. Link [issues](issues.md) and [debt](technical-debt.md) by ID.
- Run `pnpm verify` after the final status edit. For structural changes add a passing example and a failing control under [tooling](../tooling/AGENTS.md). Never change live progress for a test.
