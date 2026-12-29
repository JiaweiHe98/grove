# Grove terminology

Use these names consistently. [Data contracts](../10-data-and-storage.md), [content rules](../04-content-specification.md) and [annotations](../05-annotation-system.md) own the detailed definitions.

| Term | Meaning |
|---|---|
| Library | A knowledge collection with a permanent libraryId, independent of device paths |
| Article | A published knowledge unit with a permanent articleId. Each separate translation has its own ID |
| Translation group | Versions presented together for discovery with independent progress and annotations |
| Source | Original material preserved byte for byte and tracked through sourceId |
| Asset | A referenced resource tracked independently by assetId and resourceVersion |
| Draft | Unpublished knowledge material excluded from normal reading and export |
| Note | A personal annotation with independent processing, protection and attachment states |
| NoteDraft | Device-private unsaved annotation input, never available to agents |
| Anchor | Evidence for a location. Preserve the initial evidence even after reattachment |
| Block | A targetable unit of rendered text or an indivisible figure. Block IDs are build-local |
| Scope | Membership of a publication or selection, identified by scopeId |
| Binding | A current device session linking a library and its configured roots, identified by bindingId |
| Revision | A record's concurrency version, checked before updates |
| Content version | Canonical title, headings, body, footnotes, code, math and local asset references, represented by contentVersion (unaffected by pure moves or catalog metadata edits) |
| Metadata version | Catalog metadata such as summary, tags, aliases, relations and labels, represented by metaVersion |
| Category path | Canonical relative directory path under content/ determining category membership, represented by categoryPath |
| Text version | Rules for extracting and mapping text, represented by textVersion |
| Build ID | Identity of one coherent generation of pages, assets and index, represented by buildId |
| Agent Keep Out | An overriding restriction on agent access and processing, independent of note category |
| Task record | Public engineering handoff with safe evidence references, separate from knowledge events |
