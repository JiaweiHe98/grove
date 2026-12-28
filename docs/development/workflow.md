# Agent workflow

## Starting a task

Follow [AGENTS.md](../../AGENTS.md). Identify the authorized task, prerequisites, existing changes and relevant contracts. Reconcile the [phase plan](../../plans/README.md) with actual files and evidence. A plan does not grant permission. State scope and exclusions. Record intended tests, failure conditions and rollback before implementation.

Use TODO for planned work and READY when prerequisites are verified. Move an authorized task to IN PROGRESS, then REVIEW. Use BLOCKED with a reason and recovery step for missing dependencies or failed gates. Use PENDING APPROVAL for outstanding user decisions. Resume only after resolution. Reopen DONE tasks when contrary evidence emerges.

## Decision rights

Choose local names, decomposition, routine compatible tools, tests and scoped behavior-preserving refactors independently. Ask before changing product behavior, replacing a core technology, breaking data compatibility, restructuring broadly or altering a settled rule. Record material tradeoffs in [decisions](../decisions/README.md). Never weaken privacy or verification unilaterally. During visual review continue only independent work.

## Definition of done

- The requested scope and every applicable task condition are met. No unapproved behavior changes, unrelated edits or placeholders remain.
- Formatting, lint, types, relevant positive, negative, integration and regression checks pass. Any required UI evidence is viewed, shared and approved where required.
- Review the actual change against its contracts, privacy boundaries, dependencies and rollback. Resolve blocking findings and rerun affected checks.
- Update affected contracts, changelog, task status, evidence and next step. No required check is missing. Pending approval remains open.

## Handoff

Record the task ID, outcome, changed areas, reproducible commands, expected versus observed results, safe evidence references, failures, unrun checks, pending decisions, debt and next authorized step. Distinguish working tree edits from commits and release. Keep machine-specific links in the conversation only. Never include private evidence in public records.
