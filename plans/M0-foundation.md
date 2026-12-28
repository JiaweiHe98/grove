# M0 · Test preparation and feasibility

Use [04](../docs/04-content-specification.md), [05](../docs/05-annotation-system.md), [09](../docs/09-search-and-navigation.md), [10](../docs/10-data-and-storage.md) and [13](../docs/13-acceptance-criteria.md). Use only synthetic data. Exclude production pages, live bindings, private repositories and release claims.

| ID | State | Requires | Deliverable | Exit evidence |
|---|---|---|---|---|
| M0-01 | READY | none | Freeze test inputs and independently authored expected values | F01/F03/F06 examples, D15/D16/D23/D24/D38/D39 plans with negative controls, versions and evidence format |
| M0-02 | TODO | M0-01 | Reproduce the prepared tooling in a clean checkout and add fixture test entry points | Locked installation, peers, lint, types, unit run and proof that a wrong expectation fails |
| M0-03 | TODO | M0-02 | Generate two reproducible libraries with shared article IDs, distinct library IDs, translations and mixed text | Repeatable manifests, short and long pages, repeated selections, missing assets and out-of-scope controls |
| M0-04 | TODO | M0-03 | Exercise identity, version and Unicode coordinate contracts | F01 and D30 samples, move versus edit, combining characters, emoji, duplicate selections, invalid offsets |
| M0-05 | TODO | M0-04 | Compare search strategies under the same query expectations | F03 samples and D15/D16/D24 results by query, spelling tier, block and preview, with versions and decision record |
| M0-06 | TODO | M0-05 | Verify filters, stale responses and navigation destinations | D23/D24 intersections, zero results, folded targets, cross-library exclusions and actual location checks |
| M0-07 | TODO | M0-03 | Build program-only protection simulation | F06 initial, queued and later protection cases. No protected sample in logs, traces, screenshots or snapshot receipts |
| M0-08 | TODO | M0-03 | Establish browser and motion harness | D38 environment recorded. Inject a 24 CSS px jump and return. Detect the peak despite zero final displacement. Missing frames cannot pass |
| M0-09 | TODO | M0-03 | Generate deterministic load datasets and measurement protocol | D39 manifests for 1,000 and 10,000 articles, cold and warm runs, sample count and timing schema |
| M0-10 | TODO | M0-06, M0-07, M0-08, M0-09 | Review feasibility and remaining gaps | Reproducible results, selected strategy, limitations, rollback and explicit gate verdict under 12 |

## M0-05 experiment

Start from an English home page. Fix expected versions, target blocks, forbidden hits, order and original previews before indexing. Test Chinese, English and French alone and in one paragraph, canonical accent encodings, exact versus folded spellings, repeated hits, title-only misses and distinct translated versions. Use [09](../docs/09-search-and-navigation.md) for literals and ranking.

Try the extended Pagefind unified index while preserving semantic page language. If it misses or misorders results, test parallel language indexes with merged results. Keep the same assertions. If neither satisfies F03, block progression at M0 and present the evidence for a new choice. No semantic search, backend or finished search UI is in scope.

## Exit

Keep fixtures and safe reproducibility instructions. Discard only owned temporary output on rollback. Passing these experiments cannot close the later two-mode and partial-package F03 runs.
