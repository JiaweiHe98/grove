# Module boundaries

[02](../02-system-architecture.md) owns product architecture and [10](../10-data-and-storage.md) owns data contracts. The table defines allowed internal imports for future logical modules. Introduce directories only when needed.

| Module | May depend on | Owns |
|---|---|---|
| core | none | IDs, versions, errors, shared types and coordinate contracts |
| content | core | One Markdown tree, validation, text mapping, references |
| search | core | Index adapter, query normalization, ranking and block mapping |
| reader | core, browser-safe search API | Static views, navigation and interactive controls |
| build | core, content, search, reader | Scope, sanitized assets, rendering, indexing and atomic publication |
| personal | core | Local service, authorization, durable writes and recovery |
| cli | core, build, content, personal | Explicit command composition and device binding |

Keep core independent of Astro, React, Fastify and filesystem access. Export narrow module entry points. Reject cycles, deep imports and duplicated identity or coordinate rules. Pass typed values between adapters. Browser code cannot access filesystem APIs. Compose personal controls through a separate entry point. Static build and export paths must work without loading personal code or opening a personal store.

When source modules appear, test their import graph and inspect static output and network behavior separately. Verify contracts on both sides of changes. Document exceptions and update affected tests before merging an approved design change.
