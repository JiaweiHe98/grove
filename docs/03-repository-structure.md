# 03 · Repository and delivery boundaries

The engine repository owns the design specifications. The following logical locations include planned implementation. Directory conventions alone never authorize initialization, private migration or global skill installation.

| Owner | Relative location | Writer and purpose |
|---|---|---|
| Engine | core, content, search, reader, build, personal, cli, tests | Implementation agents maintain shared contracts, parsing, validation, search adapters, static build pipelines, local service, commands and synthetic fixtures |
| Engine | docs/, AGENTS.md, skills/, plans/, tooling/, CHANGELOG.md | Contracts, entry guide, workflows, task state, contributor checks and changes. Future approved synthetic references belong in visual-baselines/. Store run screenshots separately |
| Knowledge | AGENTS.md, skills/, CHANGELOG.md | Seven maintenance skills and task entry point. Resolve engine docs locally without copying them |
| Knowledge | knowledge.config.json | Fixed libraryId, name, format version and separate reading parameters including Chinese, English and French. No device paths or deployment `basePath` |
| Knowledge | content/index.md, content/category/index.md | Optional home feature and category indexes (`type: index`) with IDs, shown only on their corresponding pages. Categories without an `index.md` derive member-only folder entries from visible paths. File and directory articles cannot share a logical location. Group translations in one category |
| Knowledge | content/category/assets/, content/category/topic/index.md, content/category/topic/assets/ | Directory-based media-heavy articles use `topic/index.md` with non-`index` `type` and no nested child `.md` files. Local assets are referenced by relative paths, including across directories. Collect actual export dependencies |
| Knowledge | drop-off/, drafts/ | Incoming sources and working copies excluded from published pages |
| Knowledge | archive/sources/batch/, archive/knowledge/articleId/ | Immutable original packages and retired articles. Check shared figures before retirement and keep used files in place |
| Knowledge | records/sources/{batchId}.json, records/changes/{batchId}.json, records/exceptions/{articleId}.json | External batch manifests, source mappings, pending archives, structured events and version-bound exceptions |
| Knowledge | records/identities.json, records/translations.json | Retired IDs, old URLs, approved replacements, section mappings, asset identity and reviewed translation versions. Never copy entire tables to partial packages |
| Knowledge | sharing/sourceId/scopeId/revision/, records/approvals/{scopeId}.json | Independent variants across scopes and revisions. Keep manifests and approvals outside packages. Use only for explicit partial exports. Exclude from ordinary builds, search, backlinks, growth and random selection |
| Personal | active/articleId/noteId.json, withdrawn/articleId/noteId.json, archive/year/noteId.json | Serialize service and restricted operations by library and note. One authoritative record across partitions. Use the UTC year recorded by the initial archive transaction |
| Personal | favorites.json, records/changes/{batchId}.json | Favorites and batch history. Count protected items only in aggregates |
| Device | `$GROVE_HOME` (platform state directory by default, overridable via `GROVE_HOME` env var for test isolation) | `bindings.json`, `locks/` and per-library working directories containing `change-sequences.json`, reading state, inventories, caches, previews, verification evidence and isolated candidate output outside content scans |
| Device | note-drafts, operations, isolated | Private drafts, program recovery journals and isolated changes. Exclude from Git, scans, regular previews, exports and diagnostics. No agent access to drafts or parked copies. Only users handle parked copies |

## Initial connection and moves

1. CLI checks format version, IDs and real roots. Output and staging directories must be disjoint from inputs, originals and personal directories. Reject aliases that escape and existing targets of unknown ownership. Replace only entire engine-owned outputs. Preserve the target on failure.
2. Personal Mode validates the binding. Reject mismatched personal reads and writes while allowing independent static builds. Renew sessions on every binding and revoke the previous one before displaying the new library. Partition static reading state by library, mode and publication scope, search additionally by build. Filter current members in the browser. Same-origin paths provide no isolation.
3. Moving the same library changes only device mappings. Validate format upgrades in copies under [10](10-data-and-storage.md). Confirm identity and annotation policy before cloning an independent library. Never silently share personal data. Use stable IDs and commit references across repositories, independent of sibling paths or usernames.
4. Engine work starts at AGENTS.md and follows docs and UI verification. Knowledge work starts in its own AGENTS.md with document numbers and the relevant skill. By default the IDE looks for grove/docs/ beside the knowledge repository. Other layouts use a local relative path in .grove-docs-path at its root. Verify the entry before reading rules. Runtime location remains independent. Exclude management and path files from sites.

## Recovery checks

Restore only into temporary copies. With knowledge alone verify Markdown, published images, inventory, original bytes and independent building. Connect personal data separately and verify committed favorites and all three note states. Git cannot recover device positions, uncommitted notes, drafts, isolated copies or local transactions. Rebuild caches without deleting persistent state. Report missing configuration, unknown formats, original mismatches or absent recovery journals and stop affected writes. Never reset data.
