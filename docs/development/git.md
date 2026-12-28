# Changes and version control

1. Inspect only authorized public paths. Separate pre-existing work, staged changes and your task. Leave other work and staging intact. Never inspect private diffs, logs, drafts, parked copies or ignored reviews.
2. Work on the requested branch. Keep each change independently reviewable. Avoid generated outputs, local settings, source data and unrelated formatting. Record changes to committed files under Unreleased in the engine changelog, including small fixes. The log does not recursively log itself.
3. Run [verification](testing.md) and review the exact intended changes. Check whitespace, unintended deletions, absolute paths and generated artifacts. Commit only within the user's authorization. Stage explicit paths or hunks and preserve pre-existing staged work. If separation is uncertain, leave the changes unstaged.
4. Use an English imperative summary such as `docs(M0-05): specify multilingual search expectations`. Include rationale, tests and migration risks when relevant. Never auto-push, rewrite shared history, publish or tag a release without instruction.
5. Prefer a focused revert of your change over destructive resets. Recover data via verified copies per [03](../03-repository-structure.md). Keep knowledge events and personal snapshots in their own repositories under [11](../11-agent-workflow.md).
