# M4 · Export and operating workflows

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M4-01 | TODO | M2-04 | Build full, category and selected candidates with scoped dependencies | F04 and D01–D03/D19/D26/D27, user review of actual partial packages |
| M4-02 | TODO | M4-01 | Verify atomic replacement, preview and rollback | F03/F04/F09 and D28 with new and reused sessions, stale tabs, failed switch and reduced scope |
| M4-03 | TODO | M4-02, M3-04 | Exercise CLI, binding changes, migration and independent restores | F08–F11 including A → B → A and interrupted upgrades |
| M4-04 | TODO | M4-03 | Rehearse synthetic ingestion, retirement and note handling | F07/F11 and D06/D07/D31/D33 with unchanged original bytes and separate archives |
