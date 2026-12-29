# 05 · Annotations, anchoring and processing

Only Personal Mode supports annotations. Articles are read-only. Web captures user input. IDE handles replies and knowledge edits. Favorites identify articles. Bookmark may store only a position. All other categories require nonblank text. See [10](10-data-and-storage.md) for fields, ordering and retries and [13](13-acceptance-criteria.md) for V03, F05 and F06.

## User paths

### Highlights and My Updates

- Highlight creates a selection Bookmark with a named color and immutable selection evidence in one action. No comment is required. Offer Yellow by default and an accessible choice of Yellow, Green, Blue or Purple. An explicit edit to Personal Note or Question requires text and explains the new processing eligibility before save. Preserve protection. Ordinary position bookmarks stay separate. Save, retry, revision, withdrawal, restoration, protection and eligibility follow Bookmark rules. Never queue highlights automatically.
- Highlights lists active excerpts by article, category, color and date with filters and a return to verified context. Distinguish overlapping marks without color alone. Show Detached entries with original evidence and manual reattachment when the passage is missing or ambiguous. Never guess a destination.
- My Updates lists archived Question, Correction, Improvement and Discussion outcomes newest first. Show processing date, article, result summary and links to the read-only record and available current article. Show a recorded answer summary even without a knowledge commit. Distinguish a response from an actual change. Never infer acceptance from archival or copy IDE transcripts. Preserve access to outcomes when a target retires without redirecting to a replacement.
- Both are user views under Notes, with independent history, filter restoration, loading, empty, failure and retry states. Bind every read to the current library and session. Clear stale data on switch. Neither view grants agent access, changes note state on read or contributes to public history.

### Shared annotation controls

| Action | Behavior and failure conditions |
|---|---|
| Add note | Article menu, section heading and selection toolbar share category, text, protection, Save and Cancel. Support keyboard access without shifting text |
| Inspect marker | Show only active attached markers. List choices for overlaps. Toggle, Esc or outside click closes and returns focus. Preserve unfinished drafts |
| Edit | Autosave separately on device. Distinguish Saving draft, Draft saved on this device, Saved and Save failed. Keep input in memory and allow retries on failure. Never promise restart recovery for unwritten input |
| Save | Persist the official record before showing Saved and clearing that draft revision. Preserve both versions on stale writes for user review. Reconcile interrupted cleanup by successful operation ID without erasing newer input |
| Cancel | Close while retaining the draft. Clear unsaved input only on explicit discard. Confirmed protection changes survive cancellation |
| Notes | Open a separate sidebar list with category and anchoring filters and withdrawn items. Show Detached snapshots and allow active reattachment. View archived items only in Note Archive |
| Agent Keep Out | Send enablement separately and immediately on existing records. Show protected only after acknowledgment. On failure or conflict show actual state and retry. Confirm removal separately. Toggling never submits draft text. Ordinary edits cannot overwrite protection. Keep new notes isolated until first save |

Key drafts by library, article, draft ID, target note and base revision. Preserve original selection, version and context. Restore only to the user in the original library. Exclude from agents, queues, Git, site artifacts, search and exports. Preserve evidence across restart, navigation, hot updates and paragraph deletion. Advance the edit baseline only for verified protection changes made by the same editor. Treat other concurrent edits as conflicts.

## States and permissions

| Processing state | User actions | Processing and display |
|---|---|---|
| Active | Edit, reattach, withdraw | May show markers. Question, Correction, Improvement and Discussion enter filtered queues. Personal Note and Bookmark require explicit individual selection |
| Withdrawn | Inspect, restore to Active | Immediately remove from queue and highlights. No resolution or outcome required. Preserve protection and anchor. Restoration cannot revive old grants |
| Archived | Inspect, create linked follow-up | Require an outcome. Question, anchor and result are read-only. Follow-ups get independent IDs and default to protected for protected parents. Links cannot bypass restrictions |

Users may toggle protection independently in all three states. Increment revision on every successful change. Withdrawal, restoration, protection changes, reattachment and archival invalidate previous processing grants. Preserve committed history on withdrawal. Only the restricted entry may archive. Check each end of follow-up links separately. Return no content, ID or relationship clue for an unauthorized endpoint.

Attached and Detached are independent of processing. Save failure is an operation result. Use article ID for article notes and verify heading path and content for sections. For selections store boundary blocks, offsets, original text and context using [10](10-data-and-storage.md). Support multiple paragraphs, table text and code. Anchor math and figures as whole blocks when stable mapping is unavailable. Verify the original location first within the same version. After changes require a unique contextual match beyond the old offset. On ambiguity, deletion or uncertain identity show Detached and a snapshot. Manual reattachment changes only the current anchor. Page opens never write to Git. Retirement never bulk-reanchors or transfers private records. Hide unverified highlights.

## Restricted processing and recovery

1. Users initiate IDE work. Obtain eligible records only through filtered lists and restricted single-item reads. Initially protected, unknown, corrupt and inactive records are unreadable. Recheck after queuing before fetching text. Stop affected work if interfaces are unavailable. Never bypass via web, raw JSON, diffs, search, logs, screenshots or history. Behavioral controls offer no encryption guarantee.
2. Persist operation ID, library, note revision, knowledge batch link and stage programmatically first. Answer individually. Leave unresolved discussions Active. Check identity, revision, state and protection before replies, continued reads, writes, commits, outcome recording and archival. On revocation immediately stop using or quoting previously authorized text. Earlier replies cannot be recalled.
3. Review and validate content changes only in isolated copies under [11](11-agent-workflow.md). Exclude uncommitted copies from normal previews, indexes, exports, snapshots and logs. Serialize protection, withdrawal and commit through a shared entry with no state changes between recheck and commit. If protection or withdrawal wins, park for user disposition only. Never merge automatically. If knowledge commits first, preserve the commit and ordinary reading and export rules. Never roll back automatically. After revocation stop outcome recording and archival. Only the program may notify the user of unfinished work.
4. Never mark failed knowledge commits complete. After success record the result and commit reference. Pure questions may record an IDE answer alone. Verify and archive in one transaction, then hide highlights. After crashes recheck through the restricted entry and prove completed stages from operation and batch records. Resume only missing steps. Stop and ask the user if reply delivery or commit success is uncertain. Never guess or repeat. Preserve conflicting revisions of the same ID and report the conflict.
5. After archival use the scoped snapshot in [10](10-data-and-storage.md). Retry only the snapshot on snapshot failure. Web never runs Git. Never auto-push.
