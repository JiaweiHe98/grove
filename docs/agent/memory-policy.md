# Repository memory policy

Keep one authoritative home for each kind of information. Store verified, reusable project facts in English. A task record may also label a failed hypothesis as an attempt to avoid repeating it.

| Information | Owner | Update trigger |
|---|---|---|
| Product rules and decisions | [Design guide](../../README.md) and [acceptance](../13-acceptance-criteria.md) | Authorized behavior or acceptance change |
| Durable technical tradeoffs | [ADR index](../decisions/README.md) | Significant choice, replacement or compatibility change |
| Current work | [Dashboard](../../plans/README.md) and phase rows | State, blocker or next action changes |
| Reproduction and evidence references | [Task record](../../plans/records/README.md) | Start, checkpoint, interruption, review or closure |
| Defects and deferred engineering work | [Issues](../../plans/issues.md) and [debt](../../plans/technical-debt.md) | Discovery, retest or resolution |
| Local constraints and module responsibilities | Nearest AGENTS.md and [map](project-map.md) | New module, move or changed boundary |
| Reusable observations | [Lessons](lessons.md) | Reproduced failure with a tested remedy and a revisit condition |
| Shipped or prepared changes | [Changelog](../../CHANGELOG.md) | Changes to committed material, including minor fixes |

## Reconcile and retire

- On resume compare the dashboard to actual rows and records. Verify implementation claims against current files and reproducible checks. An observed mismatch is a finding, never permission to change the contract. Pause disputed work and apply [exception handling](../development/workflow.md).
- At handoff replace stale current context and retain dated history in its owning record. Mark invalidated evidence superseded. At phase boundaries review lessons, links and glossary against current contracts. Remove obsolete guidance or mark its replacement. Preserve accepted decision history.
- Never store chat transcripts, private reasoning, identities, device paths, secrets, private review material, note drafts, protected samples, parked copies or raw execution artifacts in public memory. Use safe opaque evidence IDs. A stored approval reference supports review of that exact scope only. It cannot grant future access.
- Do not depend on session memory or mirror these records into an append-only summary. For a read-only request report discrepancies in chat without editing files.
