# Defect register

Use stable BUG-001 style IDs. Start Open, then Reproduced, In progress, Verified and Closed. Mark Blocked with a reason and recovery step when needed. Reopen on regression. Record a safe synthetic reproduction, expected and observed outcomes, affected area, task, owner and test. Close only after a verified fix, rerun and evidence reference. Never include raw private inputs or unsafe traces.

| Severity | Required response |
|---|---|
| Critical | Privacy exposure, data loss or original damage. Stop affected work and delivery, contain and verify recovery |
| High | Core failure or incorrect writes. Fix before affected phase exit |
| Medium | Local failure or substantial usability problem. Assign a repair task and retest |
| Low | Minor presentation or maintenance problem. Schedule in backlog |

Any unmet required criterion blocks its task regardless of severity. Check open findings before each phase exit and release. Track optional improvements in [debt](technical-debt.md). No open defects recorded at setup.

| ID | Severity | State | Area and task | Owner | Reproduction | Expected | Actual | Regression test | Resolution and evidence |
|---|---|---|---|---|---|---|---|---|---|
