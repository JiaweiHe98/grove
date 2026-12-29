# Frozen v1 schemas (M0-02)

These Draft 2020-12 JSON Schemas freeze the data and route contracts before product implementation begins. Knowledge and personal schema versions are versioned independently of each other and of the Grove engine version per [maintenance policy](../../docs/development/maintenance.md).

## Inventory

- `common.schema.json`: shared identifiers (`entityId`), timestamps, SHA-256 digests, relative NFC POSIX paths, language tags, reading parameters, article/note enums and relation kinds.
- `knowledge-config.schema.json`: `knowledge.config.json` (forbids `basePath` and device paths).
- `record-source-batch.schema.json`: `records/sources/{batchId}.json`.
- `record-change-batch.schema.json`: `records/changes/{batchId}.json` for knowledge and personal repositories (text-free aggregate counts for personal snapshots).
- `record-exception.schema.json`: `records/exceptions/{articleId}.json`.
- `record-identities.schema.json`: `records/identities.json`.
- `record-translations.schema.json`: `records/translations.json`.
- `record-approval.schema.json`: `records/approvals/{scopeId}.json`.
- `favorites.schema.json`: `favorites.json` in personal repository.
- `note.schema.json`: authoritative note record across `active/{articleId}/{noteId}.json`, `withdrawn/{articleId}/{noteId}.json` and `archive/{year}/{noteId}.json`.
- `grove-home.schema.json`: `$GROVE_HOME` device files (`bindings.json`, `locks/*.lock.json`, `change-sequences.json`, `reading-state.json`, `note-drafts/{draftId}.json`, `operations/{operationId}.json`).
- `routes.schema.json`: built-in static vs personal route table and `basePath` normalization contract.
- `validators.ts`: zero-dependency strict TypeScript runtime validators mirroring every frozen schema above. When product modules are implemented, Zod schemas will implement these exact frozen contracts.
- `schemas.test.ts`: verifies JSON Schema validity plus positive and negative controls for every schema.

Authoritative specifications: [02](../../docs/02-system-architecture.md), [03](../../docs/03-repository-structure.md), [04](../../docs/04-content-specification.md), [05](../../docs/05-annotation-system.md), [09](../../docs/09-search-and-navigation.md) and [10](../../docs/10-data-and-storage.md).
