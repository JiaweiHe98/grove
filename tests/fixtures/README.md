# Reproducible synthetic test libraries (M0-03)

Generated deterministically by `generate-libraries.ts` with zero randomness or wall-clock drift. Regenerate with:

```sh
node tests/fixtures/generate-libraries.ts --write
```

All content is strictly synthetic. Never copy real knowledge, personal records or machine paths into this directory.

## Layout

- `libraries/lib-alpha/`: Library Alpha (`libraryId: "lib-alpha"`, default reading rates, root `content/index.md`, `optics/`, `probability/`, member-only `field-notes/` without `index.md`, directory-based long tutorial `lens-guide/index.md`, short `exposure-quick.md`, trilingual mixed `trilingual-bayes.md`, French accent pairs, `"甲😀乙"` and combining `"e\u0301cole"`, repeated phrase & footnote, out-of-scope sentinel `BorealisSentinelTerm`, drafts, loose `drop-off/batch-001/`, retired archive, sharing variant and frozen v1 `records/*`).
- `libraries/lib-beta/`: Library Beta (`libraryId: "lib-beta"`, custom `frWordsPerMin: 180`, no `content/index.md` for D22 fallback, overlapping `articleId`s `kb-aperture` and `kb-bayes-mixed` with distinct sentinel content, `tg-resonance` translations and `records/*`).
- `controls/invalid-published/`: intentionally invalid standalone controls (`missing-image.md`, `broken-link.md`, `path-escape.md`, `malformed-aliases.md`, duplicate `kb-dup-01`, `invalid-knowledge-config.json`). Excluded from Prettier and public link checks.
- `personal/lib-alpha-personal/` and `personal/lib-beta-personal/`: synthetic personal store records across `favorites.json`, `active/`, `withdrawn/`, `archive/2026/` and aggregate-only `records/changes/pbatch-001.json`.
- `manifests/libraries-manifest.json`: sorted SHA-256 manifest verifying byte-for-byte reproducibility.

Run `pnpm verify` to verify manifest repeatability, frozen M0-02 schema conformance and negative controls via `libraries.test.ts`.
