# Frozen expectation sets (M0-01)

This directory contains independently authored synthetic test inputs, expected outputs, boundary tables and negative controls frozen before product implementation begins.

## Metadata

- Expectation set version: `1.0.0`
- Frozen date: `2026-12-28`
- Authoritative contracts: [04](../../docs/04-content-specification.md), [05](../../docs/05-annotation-system.md), [06](../../docs/06-knowledge-organization.md), [08](../../docs/08-ui-ux-design.md), [09](../../docs/09-search-and-navigation.md), [10](../../docs/10-data-and-storage.md), [12](../../docs/12-implementation-roadmap.md) and [13](../../docs/13-acceptance-criteria.md)
- Schema baselines: `knowledgeSchemaVersion = 1`, `personalSchemaVersion = 1`, `textVersion = 1.0.0`

## Independence and change rules

1. Expected values are derived directly from product specifications, never generated from implementation output.
2. Every positive contract pairs with at least one negative control that must fail or reject the input for the documented reason.
3. Preserve exact multilingual literals (`"条件概率"`, `"光圈"`, `"景深"`, `"甲😀乙"`, `"école"`, `"e\u0301cole"`, `"ecole"`, `"où"`, `"ou"`, `"probabilité conditionnelle"`, `"Profondeur de champ"`).
4. Changing any frozen expectation requires explicit authorization, a matching contract check and a version increment in `manifest.json`.
5. Protected annotation simulations are checked by program only. Never emit protected synthetic tokens or excerpts into logs, traces, screenshots or snapshot receipts.

## Inventory

- `manifest.json`: dataset index, contract references, schema versions and safe evidence index specification.
- `f01-f02-content-and-identity.json`: identity, paths, version invariance, Unicode coordinates, `data-grove-ignore` DOM rules, reading-time weights, special-type limits, translations, backlinks and F02 negative controls.
- `f03-search-and-navigation.json`: ranking tiers, multilingual corpus, accent pairs, `D15`/`D16`/`D23`/`D24` queries, alias rules, exclusions and four independent reading positions (`D08`–`D10`, `D34`).
- `f06-protection-and-annotations.json`: six annotation categories, queue eligibility, program-only protection cases (`D04`, `D05`, `D11`–`D14`, `D29`, `D31`, `D32`), snapshot receipts, retry deduplication and HTTP status contracts.
- `reader-tools-12.json`: all twelve mandatory first-release reader checks (`RT-01`–`RT-12`) including expected clipboard text, queue totals, offline find, aliases, footnote focus return, tree-only scroll, remaining time, shortcuts, Highlights and My Updates.
- `d38-d39-plans.json`: viewport, contrast, motion sampling (`24 CSS px` transient jump counterexample) and `1,000`/`10,000`-article load protocols.
- `expectations.test.ts`: structural, arithmetic, Unicode, privacy-hygiene and negative-control verifier.

Run `pnpm verify` to validate the frozen set. Local run evidence indexes belong under the ignored `.local/evidence/` directory using opaque evidence IDs matching `^[a-z0-9][a-z0-9_.-]*$`.
