# M0 · Test preparation and feasibility

Use [04](../docs/04-content-specification.md), [05](../docs/05-annotation-system.md), [09](../docs/09-search-and-navigation.md), [10](../docs/10-data-and-storage.md) and [13](../docs/13-acceptance-criteria.md). Use only synthetic data. Exclude production pages, live bindings, private repositories and release claims.

M0-01 freezes each reader check in 13, including expected clipboard text, queue order, time weights, protected verdicts and denied requests. M0-05 and M0-06 include alias collisions and literal precedence.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M0-01 | DONE | none | Freeze test inputs and independently authored expected values | F01/F03/F06 examples, D15/D16/D23/D24/D38/D39 plans with negative controls, versions and evidence format |
| M0-02 | DONE | M0-01 | Reproduce the prepared tooling in a clean checkout and add fixture test entry points | Locked installation, peers, lint, types, unit run and proof that a wrong expectation fails |
| M0-03 | DONE | M0-02 | Generate two reproducible libraries with shared article IDs, distinct library IDs, translations and mixed text | Repeatable manifests, short and long pages, repeated selections, missing assets and out-of-scope controls |
| M0-04 | DONE | M0-03 | Exercise identity, version (`contentVersion` vs `metaVersion`) and Unicode coordinate contracts including `data-grove-ignore` DOM mapping, overlapping highlight representation and deterministic contextual relocation rules | F01 and D30 samples, move versus edit, combining characters, emoji, duplicate selections, invalid offsets |
| M0-05 | DONE | M0-04 | Compare search strategies under the same query expectations | F03 samples and D15/D16/D24 results by query, spelling tier, block and preview, with versions and decision record |
| M0-06 | READY | M0-05 | Verify filters, stale responses and navigation destinations | D23/D24 intersections, zero results, folded targets, cross-library exclusions and actual location checks |
| M0-07 | READY | M0-03 | Build program-only protection simulation | F06 initial, queued and later protection cases. No protected sample in logs, traces, screenshots or snapshot receipts |
| M0-08 | READY | M0-03 | Establish browser and motion harness | D38 environment recorded. Inject a 24 CSS px jump and return. Detect the peak despite zero final displacement. Missing frames cannot pass |
| M0-09 | READY | M0-03 | Generate deterministic load datasets, measurement protocol and an early 10,000-article static build and single-article incremental preview feasibility probe | D39 manifests for 1,000 and 10,000 articles, cold and warm runs, sample count, timing schema and build/preview feasibility findings |
| M0-10 | TODO | M0-06, M0-07, M0-08, M0-09 | Review feasibility and remaining gaps | Reproducible results, selected strategy, limitations, rollback and explicit gate verdict under 12 |

## M0-05 experiment

Start from an English home page. Fix expected versions, target blocks, forbidden hits, order and original previews before indexing. Test Chinese, English and French alone and in one paragraph, canonical accent encodings, exact versus folded spellings, repeated hits, title-only misses and distinct translated versions. Explicitly verify French exact-versus-folded reranking without top-N truncation and multiple far-apart paragraphs under one heading (`D24`) without sub-result loss. Use [09](../docs/09-search-and-navigation.md) for literals and ranking.

Try the extended Pagefind unified index while preserving semantic page language. If it misses or misorders results, test parallel language indexes with merged results. Keep the same assertions. If neither satisfies F03, block progression at M0 and present the evidence for a new choice. No semantic search, backend or finished search UI is in scope.

## Exit

Keep fixtures and safe reproducibility instructions. Discard only owned temporary output on rollback. Passing these experiments cannot close the later two-mode and partial-package F03 runs.

## M0-02 setup checklist

Keep these steps under the parent task. Introduce actual product sources only in their authorized implementation tasks.

1. Reproduce the locked install from a clean checkout on both [tooling runtimes](../docs/development/maintenance.md). Record commands and versions. Exercise one failing and one passing fixture.
2. Decide single-project versus workspace packages by comparing runtime isolation, compilation and test cost. Record the choice in an ADR before scaffolding, plus a shell navigation and static data-sharding ADR (client-side route transition/persistence strategy versus MPA, `#viewport` scroll container, and external sharded `tree`, `aliases` and on-demand `previews` assets). Freeze `knowledge.config.json`, `records/*`, `favorites.json`, `$GROVE_HOME` and built-in route schemas. Map core, content, search, reader, build, personal and cli to [public entry points](../docs/development/architecture.md). Establish separate browser and Node type environments. Add Astro and React checks when the reader arrives.
3. Plan deterministic inputs under tests/fixtures, independent expectations, colocated unit tests and separate integration and browser tests. Keep generated runs outside public inputs. Add each source tree to formatting, lint, type checking and tests on first use.
4. Prove import checks on synthetic allowed and forbidden graphs before product modules appear. Reject cycles, private deep imports, browser filesystem access, framework-dependent core code and static paths into personal code. At M1-02 inspect built files and requests separately, then repeat for M4 exports with no personal repository attached.
