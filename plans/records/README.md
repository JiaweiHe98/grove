# Task records

Use one English Markdown file named after the task ID under plans/records. Create it on entry to IN PROGRESS or BLOCKED. Keep the phase row authoritative for overall status. Start from the template below, replacing placeholders. Keep each field on one line. Update Next before handoff. Use dated bullet points rather than repeating field names. Append dated notes for interrupted attempts, remaining checks, decisions, related issues or debt, working tree versus commit state and superseded evidence. Revalidate prior evidence before resuming. Use [handoff](../../skills/development/handoff/SKILL.md) to synchronize the dashboard. At interruption record changed public paths, completed and remaining steps, unsuccessful attempts, last verified result, missing approvals and the first safe resume command. Update the existing Next field instead of adding duplicates.

```md
# Mx-yy

Scope: <deliverable, exclusions and contracts>
Rollback: <restore procedure>
Next: <next action or recovery step>
Implementation: In progress
Tests: Not run
Review: Not run
Environment: <runtime, fixture and build versions>
Commands: <reproducible commands or manual procedure>
Expected: <frozen positive and negative assertions>
Observed: <actual results including failures and unrun checks>
Evidence: <safe run ID>
Approval: None
Coverage: none
```

For BLOCKED add a Blocker field with reason and recovery condition. Before REVIEW or handoff record actual results. For DONE and technically verified PENDING APPROVAL use Implementation equal to Complete, Tests and Review equal to Pass. Use an opaque evidence ID containing letters, digits, dots, underscores or hyphens. Keep a local index under that ID with per-case commands, versions, expected and observed results. Never commit screenshots from runs, private manifests, personal paths, names, authorization text or protected samples. Only approved synthetic baselines may enter the designated baseline directory.

List every assigned [case](../coverage.md) in Coverage separated by comma and space, for example `F03=Partial, D23=Partial, D24=Partial`. For DONE use Pass for full and release assignments and Partial for successful scoped checks. While PENDING APPROVAL, label full or release assignments Pending instead of Pass. Keep successful partial assignments Partial. Tests and Review cover the technical checks only. After confirmation revalidate approval-dependent assertions before recording Pass. Use none only for tasks without case assignments, such as setup or the final audit. Document the exact assertions and remaining work below. Failed or missing required checks prevent completion.

Use Approval equal to None only when no approval applies. For first visual candidates, deliberate layout changes and reviewed partial exports use Pending until confirmed, then Confirmed. Record the following extra fields for visual work or user review.

```md
Approval scope: <specific views, modes and environments or candidate scope>
Candidate: <opaque version ID>
Inspection: Pass
Shared: Pass
Approval date: <YYYY-MM-DD>
Approval reference: <opaque confirmation ID>
```

Date and reference apply only after confirmation. For routine unchanged UI use Baseline with an Approval reference to the approved baseline, plus current inspection and sharing results. First M1 candidates, new views in M2-03, M2-04 and M3-03, and M4-01 package review require Confirmed to close. For any other required user decision leave the task in REVIEW or BLOCKED until technical checks permit PENDING APPROVAL. A confirmation reference only points to a user decision. Verify the exact candidate privately at review time. Actual export approvals remain outside the engine and the package. Reopen on changes under 02 and 10.
