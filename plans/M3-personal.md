# M3 · Personal mode

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

M3-01 and M3-02 cover fixed configurable loopback port binding, cookie/CSRF session handshake, SSE hot-update channel, `$GROVE_HOME/locks/` cross-process locking, colored selection Bookmarks and filtered note reads. M3-03 repeats the ten shared tools, verifies both private views and requires a real mobile device or platform iOS/Android simulator session (not desktop Playwright emulation) for `V03` software-keyboard evidence. M3-04 checks real archive outcomes, protection and retries.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M3-01 | DONE | M1-04 | Verify stable identity contracts and implement `grove bind` and `grove start` with loopback binding | F10/F11 identity, invalid origins, rebinding and recovery |
| M3-02 | DONE | M3-01 | Implement revisioned notes, device drafts, favorites and reading state | F05/F08 and D11–D14/D29/D34 offline, conflicts and restart |
| M3-03 | PENDING APPROVAL | M3-02, M2-04 | Integrate anchors, notes list and overlays with final rendering | Personal F03/F05 and V03/V04/V08, D30/D31/D35, mobile keyboard evidence and visual approval |
| M3-04 | TODO | M3-03 | Implement restricted `grove notes` subcommands (`queue`, `read`, `begin`, `commit`, `archive`, `resume`, `snapshot`), isolated commits and archival | F05/F06/F10/F11 and D04/D05/D14/D32 including interruptions and concurrent revocation |
