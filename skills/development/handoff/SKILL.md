---
name: handoff
description: Resume or checkpoint Grove work across sessions, reconciling task status, evidence and outstanding decisions.
---

# Resume or checkpoint work

Follow [root instructions](../../../AGENTS.md) and the [memory policy](../../../docs/agent/memory-policy.md). For a status question report what exists without changing records. Never infer implementation authority from a prior session or READY row.

## Resume

1. Read the [dashboard](../../../plans/README.md), active phase rows, applicable local instructions and [records](../../../plans/records/README.md). Distinguish the next recommended task from work already underway.
2. Compare reported state to authorized public changes, relevant decisions, prerequisite results and available evidence. If a result is stale, missing or tied to another candidate, identify the gap and withhold acceptance. Never replay a write to infer success.
3. State the last verified point, unfinished work, blockers, approvals and first safe action. Continue only within current authorization using [development](../development/SKILL.md). If no product task has started, leave progress untouched.

## Checkpoint

At a safe boundary before context loss or transfer, update the existing task record with completed and remaining steps, public paths, working tree versus commit state, attempted checks and outcomes, missing evidence, pending decisions, rollback and the next reproducible action. Respect immediate stop requests. Keep sensitive details outside public records.

Synchronize the phase row and dashboard, link outstanding defects and debt, then run `pnpm verify`. Report failures and unfinished checks explicitly. For non-product maintenance use the changelog and a short handoff in the conversation without creating a fictional phase record.
