# M5 · Release review

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

M5-01 and M5-02 reconcile each reader check in 13 by mode and parent case. M5-03 reports preview and alias costs. M5-04 blocks acceptance for missing tool evidence.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M5-01 | DONE | M4-04 | Reconcile all functional scenarios and decisions | F01–F11 and D01–D37 mapped to reproducible evidence and fixes |
| M5-02 | BLOCKED | M5-01 | Audit all visual paths and approvals | V01–V08 and D38 with real frames, reviewed screenshots, browser matrix and explicit approval scope |
| M5-03 | BLOCKED | M5-02 | Run cold and warm performance trials | F12/D39 distributions for both sizes, environment, outliers, retests and limitations |
| M5-04 | BLOCKED | M5-03 | Review complete evidence and recovery | V01–V08, F01–F12 and D01–D39 accounted for. Unresolved failures, missing evidence or approvals prevent acceptance. No automatic release |

Follow the [release policy](../docs/development/maintenance.md). Before closing M5-04 reconcile the [matrix](coverage.md), [issues](issues.md), [debt](technical-debt.md) and candidate-specific approvals. Record a safe evidence index and rollback rehearsal. Release actions still need explicit instructions.
