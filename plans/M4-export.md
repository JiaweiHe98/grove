# M4 · Export and operating workflows

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

M4-01 and M4-02 inspect all shared tools, alias and preview assets, stale responses and private exclusions after scope reduction. M4-03 repeats queue isolation and private view revocation across rebindings.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M4-01 | DONE | M2-04 | Implement `grove export` for full, category and selected candidates with scoped dependencies | F04 and D01–D03/D19/D26/D27, user review of actual partial packages |
| M4-02 | DONE | M4-01, M3-03 | Implement and verify atomic replacement, preview and rollback | F03/F04/F09 and D28 with new and reused sessions, stale tabs, failed switch and reduced scope |
| M4-03 | DONE | M4-02, M3-04 | Implement `grove migrate` and exercise all seven command families (including restricted `grove notes` subcommands), binding changes and independent restores | F08–F11 including A → B → A and interrupted upgrades |
| M4-04 | READY | M4-03 | Rehearse synthetic ingestion, retirement and note handling | F07/F11 and D06/D07/D31/D33 with unchanged original bytes and separate archives |

## Command integration

Use [10](../docs/10-data-and-storage.md) as the authority for inputs, allowed writes, failure categories and retry behavior. At the first implementation of each command exercise success, invalid inputs, failure retention and a safe retry with synthetic libraries. M1-02 supports only the initial static subset. M2-02 completes build and covers published, staged and draft checks. M3-01 exercises invalid bindings and rebinds. M3-04 checks snapshot cutoff and safe receipts. M4-01 checks all scopes and approval invalidation. M4-03 rehearses all seven command families (including restricted `grove notes` subcommands) from a clean setup, including migration failure and restoration. No command may push or deploy.

M4-01 may present a technically verified candidate while approval is pending. After user confirmation, verify approval binding and invalidation before marking complete. Keep candidate review separate from the atomic delivery switch in M4-02. M4-02 also needs M3-03 for the complete F03 comparison.
