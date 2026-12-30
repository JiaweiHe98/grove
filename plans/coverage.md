# Acceptance traceability

[13](../docs/13-acceptance-criteria.md) defines each assertion. This table assigns evidence, never results. Each partial owner proves only the named slice and records Partial with a successful scoped check. The full owner must combine or rerun all required slices against compatible versions and prove every remaining assertion. Only then record Pass, after any applicable user confirmation. Use Pending for full assignments while awaiting approval. Reopen affected evidence after changes. M5 repeats the complete cases on the release candidate. M5-04 audits all 59 results and approvals before acceptance.

M0-01 freezes expectations (complete), M0-02 records architecture ADRs, frozen schemas and boundary checks (complete), and M0-03 generates reproducible synthetic libraries (complete) rather than executing product acceptance cases. M1 uses synthetic routes and delays without live search, note services or finished math. M2 checks static behavior. M3 adds personal behavior. M4 adds actual packages, switches and recovery. For multiple partial owners the phase and the named task deliverable limit each slice. The scope column describes what must be added or reconciled at full verification.

The twelve [reader checks](../docs/13-acceptance-criteria.md#required-first-release-reader-checks) extend the corresponding rows below. Each owner records its assertions by tool and mode. M2 proves shared behavior on static pages, M3-03 repeats shared controls with personal integration, M3-04 verifies private outcomes and M4 checks actual packages and bindings. M5 reruns every assertion including both modes before release.

| Case | Partial owners | Full owner | Release | Scope at full verification |
|---|---|---|---|---|
| V01 | M1-02, M1-04 | M3-03 | M5-02 | Compare approved static shell with personal Notes routes. Tree location, collapse and selection |
| V02 | M2-04 | M3-03 | M5-02 | Mid-article static and personal favorites, theme, search, image, previews and copy feedback without displacement |
| V03 | M3-03 | M5-02 | M5-02 | Overlaps, drafts, dismissal, visualViewport wiring and overlapping colored excerpts verified in M3-03; real mobile device or iOS/Android simulator software-keyboard verification deferred to M5-02 (Blocked in headless desktop Playwright) |
| V04 | M1-03, M1-04, M2-03 | M3-03 | M5-02 | Add real search to ordinary and explicit navigation, then personal history and focus. Citation destinations and local find restoration |
| V05 | M2-04 | M3-03 | M5-02 | Reflow, stable reading point and remaining estimate in both modes including active highlights |
| V06 | M1-03, M1-04, M2-04, M3-03 | M4-02 | M5-02 | Combine delayed assets, formulas, notes and live preview failure |
| V07 | M1-02, M2-01, M2-04 | M3-03 | M5-02 | Repeat responsive, rich content rendering and keyboard checks across themes and both modes. Personal repetition of shared tools, touch previews, tree and shortcut help |
| V08 | M2-04, M3-03 | M3-04 | M5-02 | Include real archived outcomes and empty or failed states. Queue fallback, help and private outcome states |
| F01 | M0-04, M1-01, M2-01 | M2-02 | M5-01 | Offline moves, resources and independent translations. Copy targets, exact source and footnote returns |
| F02 | M2-01 | M2-02 | M5-01 | Add proposed snapshot, exceptions and event checks. Reject malformed aliases |
| F03 | M0-05, M0-06, M2-03, M3-03 | M4-02 | M5-01 | Reconcile feasibility, static and personal searches with partial exports. Alias lookup and local find without an index |
| F04 | M4-01 | M4-02 | M5-01 | Replace reviewed packages and inspect stale sessions. Preview and alias scope, citation URLs and static tool network inspection |
| F05 | M3-02, M3-03 | M3-04 | M5-01 | Combine persistence and anchors with IDE interruption and archival. Highlight persistence and paged feedback results |
| F06 | M0-07 | M3-04 | M5-01 | Program-only checks through revocation, commit and snapshot. No implicit access via excerpts or outcomes |
| F07 | none | M4-04 | M5-01 | Synthetic intake, retirement and archive recovery |
| F08 | M2-04, M3-02 | M4-03 | M5-01 | Both stores and real binding switches. Read Later order, isolation and remaining time |
| F09 | none | M4-02 | M5-01 | Clean versus incremental, replacement and rollback |
| F10 | M2-01, M3-01, M3-04 | M4-03 | M5-01 | Rendering and personal service through full rebinding cycles. Personal repetition of shared tools, clipboard safety, service traffic and private view binding |
| F11 | M3-01, M3-04, M4-03 | M4-04 | M5-01 | Reconcile failed upgrades and independent restores with ingestion |
| F12 | M0-09 | M5-03 | M5-03 | Both sizes, cold and warm measurements and retests. Preview and alias payload costs |
| D01 | none | M4-01 | M5-01 | Unlinked outside name |
| D02 | none | M4-01 | M5-01 | Reviewed variant and unchanged source |
| D03 | none | M4-01 | M5-01 | Scope and image changes |
| D04 | M0-07 | M3-04 | M5-01 | Protection before commit |
| D05 | M0-07 | M3-04 | M5-01 | Protection after commit |
| D06 | none | M4-04 | M5-01 | Repeated loose intake |
| D07 | M2-02 | M4-04 | M5-01 | Retired routes in full and partial builds |
| D08 | M1-03, M2-03 | M2-04 | M5-01 | Real search jumps versus active reading |
| D09 | M1-03 | M2-04 | M5-01 | Restart with two reading points |
| D10 | M1-03 | M2-04 | M5-01 | Remap or request relocation after edits |
| D11 | M3-02 | M3-04 | M5-01 | Withdrawal and stale IDE grants |
| D12 | M3-02 | M3-04 | M5-01 | Draft recovery and snapshot exclusion |
| D13 | M3-02 | M3-03 | M5-01 | Independent protection while editing |
| D14 | M3-02, M3-03 | M3-04 | M5-01 | Synthetic parent rules, then actual archived follow-up |
| D15 | M0-05, M2-03, M3-03 | M4-02 | M5-01 | Mixed paragraphs and excluded versions |
| D16 | M0-05, M2-03 | M3-03 | M5-01 | Accent order in both modes |
| D17 | none | M2-01 | M5-01 | Independent language timing |
| D18 | M2-02 | M4-01 | M5-01 | Visible group entry in a selection |
| D19 | M2-02 | M4-01 | M5-01 | Category versus selected exports |
| D20 | M2-02 | M4-01 | M5-01 | Filtered group without primary |
| D21 | M2-02 | M2-04 | M5-01 | Group counts, home changes and random pool |
| D22 | M1-01, M2-02 | M4-01 | M5-01 | Missing parent in actual output |
| D23 | M0-06, M2-03 | M3-03 | M5-01 | Filter intersections in both modes |
| D24 | M0-05, M0-06, M2-03 | M3-03 | M5-01 | Ranking, deduplication and landing in both modes |
| D25 | none | M2-02 | M5-01 | Ambiguous headings and backlinks |
| D26 | none | M4-01 | M5-01 | Parallel variants and restored bytes |
| D27 | none | M4-01 | M5-01 | Safe history and authored mentions |
| D28 | none | M4-02 | M5-01 | Reduce scope, then fail replacement |
| D29 | M3-02 | M3-04 | M5-01 | Validate input and park withdrawn work |
| D30 | M0-04 | M3-03 | M5-01 | Rendered coordinates and manual reattachment |
| D31 | M3-03 | M4-04 | M5-01 | Real retirement without personal transfers |
| D32 | none | M3-04 | M5-01 | Individual permission and restricted staging |
| D33 | none | M4-04 | M5-01 | Interrupted archival and independent restore |
| D34 | M2-04, M3-02 | M3-03 | M5-01 | Foreground and active events in both modes |
| D35 | M2-04 | M3-03 | M5-01 | Static fallback, personal history and narrow focus |
| D36 | none | M2-02 | M5-01 | Event coverage and affected articles |
| D37 | none | M2-01 | M5-01 | Special length boundaries and exceptions |
| D38 | M0-08, M1-04, M2-04, M3-03 | M5-02 | M5-02 | Full visual matrix and motion counterexample |
| D39 | M0-09 | M5-03 | M5-03 | Load protocol followed by actual trials |

Where full and release owners coincide, a complete measured release run satisfies both. A dataset, plan or simulated control alone cannot satisfy either.
