# 12 · Implementation order and handoff

## Reader scope by release

The first release includes all twelve tools in [01](01-product-requirements.md), with mandatory checks in [13](13-acceptance-criteria.md). Keep the following batches in order for later planning. Neither batch adds a first-release dependency, API, schema requirement or implementation authorization.

| Later batch | Planned capabilities | Decisions before scheduling |
|---|---|---|
| Second | Permanent paragraph links, side-by-side reading, custom collections, explicit read status, learning path progress, changes since last visit, command palette, saved searches and tag browsing | Prove durable anchors across edits, independent pane history and scoped state. Keep explicit completion separate from scroll position. Use approved summaries for changes |
| Third | Knowledge rediscovery, spaced repetition, bilingual parallel reading, local relationship graphs, knowledge freshness dashboard and dynamic collections | Review user controls, translation alignment, verification dates, scope and performance. Reassess privacy and static compatibility before proposing services |

## First-release phases

This roadmap grants no implementation authority. After explicit authorization follow [AGENTS.md](../AGENTS.md), read 01 → 02 → 03, then this roadmap, [13](13-acceptance-criteria.md) and applicable contracts. Start at M0. On resumption verify earlier evidence. See [task status](../plans/README.md) for execution details. The [traceability matrix](../plans/coverage.md) allocates partial checks, full verification and release regression. Design material supplies no product runtime results.

| Phase | Prerequisites and work | Verifiable delivery |
|---|---|---|
| M0 · Test preparation | Under 04, 05, 09 and 10 freeze identities, text coordinates, permissions and expected outcomes. Synthesize two libraries with different libraryId and matching articleId, multilingual translations, protection simulations, repeated selections, long and short pages and missing images. Fix environment and movement counterexample. Prepare 1,000 and 10,000 article loads | F01/F03/F06 samples and D15/D16/D23/D24/D38/D39 plans. English home search must distinguish accent tiers and reach Chinese, English and French paragraphs. Record versions and selection evidence. Stay at M0 on failure. Exclude real personal libraries |
| M1 · Reading skeleton | After M0 search decision and samples connect home, category and article. Start with shared layout, text coordinates, scope filters and navigation intent | V01/V04/V06 including no feature, base path, selected set and first frame. Approve light, dark, wide and narrow candidates only for delivered functionality. No advance Notes approval. No prototype pixel baseline |
| M2 · Content and search | After M1 complete parsing, validation, diagrams, translations, entry points and history. Apply shared membership rules to full and selected sets | F01–F03 including extensions, exceptions, section renames, shared images, event coverage, paragraph targets, slow loads and return position. Confirm first baselines per new page |
| M3 · Personal mode | May begin after M1 and stable identity contracts. Final anchoring depends on full M2 rendering. Connect service, reading, drafts, three note states, isolated commits and snapshots | F03/F05/F06/F08/F10/F11 with interruptions at each stage, concurrent protection, offline, binding, recovery, narrow keyboards and popovers. Synthetic copies only. Program-only evaluation of protected simulations |
| M4 · Exports and workflows | After M2 verify three export modes. Join M3 for isolation checks. Verify variants, approvals, CLI, switching, incremental preview and archival | F04/F07/F09–F11 with old sessions and fresh environments, same-target scope reduction, failure retention and original and copy recovery. Rehearse synthetic ingestion and note processing end to end |
| M5 · Release review | Run V01–V08, F01–F12 and D01–D39. Measure 1,000 and 10,000 article loads with environment, dependencies and limitations | Summarize features, visual approvals, performance, missing evidence, untested paths and fixes. Investigate and retest warm search P95 above 300 ms and single-save P95 above 500 ms. These are initial investigation thresholds only. Require complete evidence and approvals before claiming acceptance |

Each phase must allow independent rollback to the preceding usable output. Rehearse format recovery for knowledge and notes on copies separately. Source rollback cannot restore data. While awaiting visual approval continue independent work only. Update [08](08-ui-ux-design.md) and affected scenarios for new shared components or layout changes.

## Design review index

The 28 findings below map to the current specifications and verification scenarios. [13](13-acceptance-criteria.md) contains individual decisions and expectations. D01–D18 are user decisions. D19–D39 are delegated choices. Historical reports are unnecessary.

| Finding | Contracts | Primary checks |
|---|---|---|
| P01 Partial confidentiality | 02, 03, 06, 10, 11 | F04, D01–D03, D26–D27 |
| P02 Old browser state | 03, 08, 09, 10 | F04, F08, D28 |
| P03 Rendering and service boundaries | 02, 04, 10 | F10 |
| N01 Protection ordering | 05, 10, 11 | F06, D04–D05, D13 |
| N02 Cross-repository interruption | 05, 10, 11 | F05, F06 |
| N03 Concurrent archive and snapshot | 03, 05, 10 | F05, F06, D32 |
| N04 Retry deduplication | 05, 10 | F05 |
| N05 States and permissions | 05, 08, 10 | D11–D14, D29, D32 |
| I01 Identity and version | 02, 03, 04, 10 | F01, F02, F09 |
| I02 Text coordinates | 05, 09, 10 | F05, D30 |
| I03 Retirement and sections | 02, 06, 09, 10 | D07, D25, D31 |
| I04 Multilingual tree | 03, 04, 06, 08 | D18–D22 |
| R01 Static controls | 01, 08, 10 | V08, D35 |
| R02 Reading state | 08, 09, 10 | D08–D10, D34 |
| R03 Lists and overlays | 05, 08, 09 | V01, V03, D35 |
| R04 Search targeting | 02, 09 | F03, D15–D16, D23–D24 |
| K01 Loose sources pending archive | 03, 07, 10 | F07, D06 |
| K02 Original bytes | 03, 07 | F07, D33 |
| K03 Current batch events | 02, 06, 10, 11 | F02, D36 |
| K04 Markdown and timing | 01, 02, 04 | F02, D17, D37 |
| K05 Inventory and preview | 04, 06, 11 | F02, D36 |
| U01 Contrast | 08, 13 | V07, D38 |
| U02 First-screen related access | 08, 13 | V04, V07, D35 |
| U03 Sampling boundaries | 08, 13 | V01–V07, D38 |
| T01 Entry contracts | 02, 05, 10 | F05, F06, F10, F11 |
| T02 Whole-output switching | 02, 03, 10 | F04, F09 |
| T03 Rebinding | 03, 09, 10 | F08, F10 |
| T04 Shared prerequisites | 12, 13 | M0–M5, F12, D39 |
