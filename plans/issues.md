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
| BUG-001 | Medium | Blocked | Reader UI (`V03` mobile keyboard) / M3-03 (audited in M5-02) | Release verifier | Open Personal Mode note editor, selection toolbar, or Search modal on a real iOS/Android device or mobile simulator with a native software keyboard at `390x844` and enter text. | Active inputs, primary action buttons, and toasts remain reachable with zero clipping or unintended layout shift while the software keyboard is open. | Blocked in headless Linux Playwright environment; desktop viewport/touch emulation does not exercise native mobile software keyboards. | Real-device/simulator `V03` verification run scheduled in `M5-02` | Re-audited in `M5-02` (`m5-02-20261231-v1`): `visualViewport` toast offset and `390x844` layouts verified (`m3-personal-baseline-20261230-v2`), but real mobile software-keyboard evidence remains `Blocked` awaiting real-device/simulator run or explicit user waiver at `M5-04`. |
