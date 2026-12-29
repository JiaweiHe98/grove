# M2 · Content and search

Use [the roadmap](../docs/12-implementation-roadmap.md) and [acceptance matrix](../docs/13-acceptance-criteria.md). Before starting each task, record affected contracts, exclusions, failure cases, expected results and how to restore the last verified state. Apply the [completion criteria](../docs/development/workflow.md).

M2-01 and M2-02 cover alias validation, copy controls, footnote previews and scoped targets. M2-03 covers aliases and local find. M2-04 completes link previews, Read Later, tree commands, remaining time and shortcut help and exercises all ten shared tools together.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M2-01 | DONE | M1-04 | Complete Markdown, formulas, figures and safe rendering | F01/F02/F10 with rejected inputs, ordinary reader fallback and D17/D37 limits |
| M2-02 | DONE | M2-01 | Implement `grove check`, complete `grove build` and validate IDs, translations, resources, links and event coverage | F01/F02 and D18–D22/D25/D36 including moved chapters and shared assets |
| M2-03 | DONE | M2-02 | Integrate scoped search and result navigation | Static F03, D15/D16/D23/D24 and V04 including late results and history |
| M2-04 | PENDING APPROVAL | M2-03 | Finish discovery, reading settings, local state and history | F08 static subset, V02/V05–V08, D08–D10/D34/D35 and approvals for new views |
