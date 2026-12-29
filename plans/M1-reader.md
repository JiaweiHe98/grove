# M1 · Static reading flow

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

M1-01 models scoped preview and citation targets. M1-02 and M1-03 reserve stable controls and verify tree navigation and overlay focus on synthetic pages. Defer full tool evidence to M2.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M1-01 | DONE | M0-10 | Prepare scope-aware page models and shared coordinates | F01 subset, empty library, optional feature, selected members and subpaths |
| M1-02 | PENDING APPROVAL | M1-01 | Implement a minimal static `grove build` and shared shell, home, category, article and list routes | V01/V07 across widths, themes, long titles and first-screen related topics |
| M1-03 | PENDING APPROVAL | M1-02 | Separate navigation intents and retain the reading point | V04/V06 first readable frames, delayed content and history under D08–D10 |
| M1-04 | PENDING APPROVAL | M1-02, M1-03 | Review the first static candidates with the user | V01/V04/V06 evidence and user approval limited to implemented views. Exclude Notes |

## Visual approval and independent work

M1-02 and M1-03 may enter PENDING APPROVAL only after implementation, tests, review, frame checks, personal inspection and screenshot sharing for their scoped work. The [record](records/README.md) must show each result separately. Neither task is DONE while awaiting approval.

M1-03 may use a technically verified M1-02 for independent navigation work. M1-04 may collect and present both pending candidates. These are the only provisional dependencies. Defer work tied to an unresolved layout choice. Keep all affected approvals pending if a candidate changes. On rejection reopen affected tasks and block dependent work until reverified.

Record the user's decision for the exact candidate scope on each affected task, close M1-02 and M1-03 in order, then close M1-04. M2 and M3 require that completed gate. Never preapprove later surfaces.
