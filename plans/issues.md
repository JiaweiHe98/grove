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
| BUG-001 | Medium | Blocked | Reader UI (`V03` mobile keyboard) / M3-03 (audited in M5-02) | Release verifier | Open Personal Mode note editor, selection toolbar, or Search modal on a real iOS/Android device or mobile simulator with a native software keyboard at `390x844` and enter text. | Active inputs, primary action buttons, and toasts remain reachable with zero clipping or unintended layout shift while the software keyboard is open. | Blocked in headless Linux Playwright environment; desktop viewport/touch emulation does not exercise native mobile software keyboards. | Post-v1 real-device/simulator `V03` verification run | **Explicit v1 User Waiver approved (`m5-v03-waiver-20261231-v1`, 2026-12-31)**: accepts M3-03 and M5-02 `visualViewport` adaptation (`--grove-vv-bottom`), `390x844` responsive layouts, and desktop Playwright evidence (`m3-personal-baseline-20261230-v2`, `m5-02-20261231-v1`) for v1 release scope without falsely marking real-device `V03` as Pass. Tracked post-v1; close only after verifying `V03` on a real iOS/Android device or native simulator with software keyboard open and confirming zero clipping, unreachable actions, or unintended layout shift. |
