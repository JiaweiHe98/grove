# 10 · Data ownership and interface contracts

These are acceptance requirements for future implementation. Use UTF-8 and schemaVersion for structured engine records. Include time zones in timestamps and display in device time. Declare article format version in library configuration and preserve original bytes. See [03](03-repository-structure.md) for paths and [05](05-annotation-system.md) for states.

## Identity and versions

- Grove entity IDs start with a lowercase ASCII letter or digit and continue with lowercase ASCII letters, digits, hyphens or underscores. Reject invalid values without rewriting. libraryId identifies an independent library. Other IDs are unique per library and type. articleId covers indexes, versions and retired articles and is never reused. Include library identity in cross-library references. Filenames, titles, directories and array indexes cannot serve as entity IDs.
- Use / and NFC for published relative paths. Check decoded canonical paths, case-folded collisions, real roots and symlinks. Reject escapes, duplicate identities and outputs overwriting inputs. Validate originals without renaming or byte normalization. The builder resolves knowledge IDs independently. The personal service resolves personal record paths separately.

| Object | Required fields and constraints |
|---|---|
| Library | libraryId, name, schemaVersion and reading parameters. `basePath` is build/export configuration rather than a `knowledge.config.json` field. Device separately stores real paths and bindingId |
| Article | [04](04-content-specification.md) metadata, derived path, categoryPath, optional categoryIndexId, contentVersion, metaVersion. categoryPath (canonical relative directory path) determines category membership; bind an in-scope category index articleId as categoryIndexId for `/c/{articleId}/`. Categories without an in-scope index appear as member-only folder entries without exposing out-of-scope IDs or URLs. Root feature has no parent. Translation groups retain last reviewed source version. Legacy route and section mappings record original ID, target and confirmation basis |
| Asset | assetId, relative path, byte digest, resourceVersion and referring articles. Detect same-name replacements |
| Source / Batch | sourceId, batchId, original and current relative positions, byte count, digest, dependencies, article IDs and commit status. Batch also tracks whole-package archive state, destination, verification and commit references |
| Change | eventId, batchId, subjectType, subjectId, affected articles, kind, time, summary, optional reason and visibility. One per object. Resolve Git reference from history |
| Exception | Object, rule, actual value, content and resource versions, estimation parameter version, reason, user confirmation and date. Add manual duration and review basis for uncalibrated languages |
| ShareVariant / Approval | Source ID, applicable scope, separate variant revision or published reference, source and image change sequences, dependency versions, scope manifest, configuration, delivered paths and byte digests, reviewer confirmation and time. Store outside package only |
| Note | noteId, libraryId, articleId, revision, category, agentKeepOut, body, initialAnchor, anchor, processing and attachment states, creation and update times, optional parentNoteId. Start revision at 1. Optional highlightColor denotes a Highlight only on a selection Bookmark with nonempty evidence. Validate against the reader palette. Absence preserves existing bookmarks |
| Anchor | scope, contentVersion, textVersion, heading path and evidence, boundary blocks and offsets, selection and context. Article scope only needs identity. Never fabricate character offsets for block anchors. Initial evidence is immutable |
| NoteDraft | draftId, library and article, optional noteId and base revision, original anchor and version, input, draft revision and most recent write operation. Device-private only |
| Resolution | noteId, processing batch and time, result summary and applicable knowledge commit reference. Required for archival. No IDE conversation copies |
| Operation | operationId, library, target, expected revision, request fingerprint, stage, result reference and necessary batch links. Program-private. No quotations or agent search |
| ReadingState | libraryId, mode, scopeId, articleId, last display time, last active point, farthest active point and action order. Each point retains content and coordinate versions, anchor and verifiable context. Derive percentages |
| Favorite / ViewPreferences | Partition by library, mode and publication scope. Store favorites by article ID, time and revision. Keep theme, size, spacing, width and sidebar in browser. Record last group version independently of the recent 100 |
| Read Later | Ordered unique articleId list in browser storage for both modes, partitioned by libraryId, mode and scopeId. Resolve current titles and durations from visible members only. Filter before counts, navigation and first paint after any scope change. Never transfer retired entries to replacements. Exclude from Git, exports and service writes. Use explicit session fallback if storage fails |

### Effects of changes

Derive `contentVersion` strictly from canonical title, heading structure, readable body, footnotes, code, math and local asset references. Pure moves, equivalent relative link rewrites and catalog metadata edits (such as `tags`, `aliases`, `relations` or `summary`) preserve `contentVersion` so anchors, reading points and translation reviews do not churn unnecessarily. Derive `metaVersion` from catalog metadata (`summary`, `tags`, `aliases`, `relations`, `labels`), feeding `buildId`, search and approval validation. Derive `resourceVersion` from bytes and dependencies. `textVersion` represents extraction and mapping rules. `buildId` identifies one coherent combination of inputs, rendering configuration, scope, parser and index versions. Never mix block IDs across builds. For complete libraries `scopeId` represents the full library. For partial packages use selection method, roots and final member set. Output directory is never identity.

| Change | URL, anchoring and search | Review |
|---|---|---|
| Move only | Preserve URL. Update relative paths, category, filters and entries | A move alone cannot stale a translation. Recheck approval inputs and delivery manifest |
| Body change | Preserve ID. Reindex and relocate by evidence | Flag translations, revalidate exceptions and review sharing again |
| Same-name image replacement | Preserve ID, recompute dependencies, figure content and affected indexes. Check figure block evidence | Review corresponding translations, duration exceptions and sharing |
| Renderer or coordinate upgrade | Rebuild pages and indexes. Remap changed coordinates without guessing | Recheck exceptions when timing changes. Review output differences. Approval never transfers to changed output |

Maintain separate monotonic source and image change sequences per library in the device working directory (`change-sequences.json`) so saves and watchers never dirty the knowledge Git tree. Changes detected on save, commit, watch or export invalidate old approval. Restoring previous bytes cannot rewind a sequence. Before reuse prove continuous history since approval, matching scope and versions and identical paths and bytes for every delivered file. Require review again if history is absent or continuity is uncertain. Approval covers only the reviewed candidate. Compare inputs and output again before switching and stop on change.

### Text coordinates

From the parse tree derive ordered blocks, canonical text and bidirectional rendered-node mappings shared by search, reading positions and annotations. Mark paragraphs, headings, code, table cells, captions, disclosure bodies and footnotes separately. Expand collapsed hits first. Collapse ordinary inline whitespace to a rendered space, preserve hard breaks as LF and normalize only line endings in code. Separate blocks by one LF. Server-side AST extraction and browser selection mapping share an explicit `data-grove-ignore` DOM exclusion rule so navigation, line numbers, copy buttons, highlighting markup, UI pins, duplicate assistive math and footnote return links never skew code point offsets. Treat figures and formulas without stable text as indivisible blocks. Preserve original text and combining characters. Maintain a separate reverse mapping for search normalization.

Use zero-based Unicode code point offsets in half-open ranges within start and end blocks. Join across blocks in order. Convert browser UTF-16 text offsets and element child positions without splitting character clusters. In “甲😀乙”, “乙” occupies [2,3). A current build block ID alone is never a durable anchor.

## Local web interface

Prefix /api/libraries/{libraryId}. Listen only on loopback (`127.0.0.1`) at a fixed configurable port (fail on conflict rather than silently drifting ports, so browser `localStorage` survives restarts). Validate allowed Host, port, session credentials, current bindingId, library, request type and fields. Mint an `HttpOnly; SameSite=Strict` session cookie per binding and accept local same-origin pages only. For writes also require matching origin plus `X-Grove-CSRF` and `X-Grove-Binding` headers. Reject missing or mismatched origins on writes. Bind reads to the current session without cross-origin access. Revoke previous sessions on every rebind, including A → B → A. Include binding and version in responses. Discard late results. Resolve controlled IDs only. Never offer arbitrary file, article write, Git, batch processing or agent reply endpoints. Static Mode never loads or calls these APIs.

| Interface | Inputs, results and constraints |
|---|---|
| GET /session | Same-origin loopback read returning current `bindingId`, `buildId`, `scopeId` and session CSRF token. Never returns private note content |
| GET /events | Same-origin Server-Sent Events stream bound to current session and `bindingId`, pushing only non-private lifecycle events (`build-ready` with `buildId` and changed `articleId`s, `build-error` summary, `binding-revoked`) to avoid background polling |
| GET /notes | Article, category, attachment, processing state and cursor. Optional view selects Highlights (active colored Bookmarks, optional color and date filters) or My Updates (explicit Archived, feedback categories under 05, include Resolution, sort by processing time descending then noteId ascending). Apply filters before pagination and reject conflicting states. Default Active. Request Withdrawn and Archived explicitly. Only the user can see protected records. No agent task discovery |
| POST /notes | articleId, category, body, protection, anchor and optional follow-up or highlightColor. Generate noteId and return the durable record. Default follow-ups to protected for protected parents. Links never bypass permission |
| PATCH /notes/{id} | Active category, body, highlightColor or manual reattachment only. Clear color when leaving Bookmark. Forbid identity, initial evidence, protection, state, time and outcome changes |
| PUT /notes/{id}/protection | Set boolean independently in all three states. Confirm removal separately. Return actual flag and new revision |
| POST /notes/{id}/withdraw, /notes/{id}/restore | Only Active → Withdrawn or reverse. Preserve protection and evidence. Invalidate old grants |
| GET, PUT, DELETE /note-drafts/{draftId} | Current user and library only. Restore or autosave by draft revision. Clear matching version after explicit discard or durable official save only. GET /note-drafts lists recoverable drafts by article |
| GET, PUT /favorites/{articleId} | Query or set explicitly without toggling. Show retirement and preserve original identity |
| GET, PUT /reading/{articleId} | Return both anchors and last display time. Distinguish foreground display from active reading. Merge under [09](09-search-and-navigation.md). Programmatic positioning cannot overwrite |
| GET /recent, GET /favorites | Descending display or favorite time within scope. Deduplicate Recent by article and cap at 100. Eviction preserves favorites and reading points |

Except for My Updates, sort notes and drafts by update time, favorites by favorite time and Recent by foreground display time, descending with stable ID ascending on ties. Bind cursors to query, scope and snapshot. Refresh invalid cursors. Empty lists return an empty array and empty cursor. Include operationId for creates and writes, expected revision for record updates and action sequence instead of revision for reading events. In Static Mode, coordinate cross-tab monotonic action sequence numbers per `(libraryId, mode, scopeId)` through `localStorage` and `storage` events or `BroadcastChannel` (with in-memory fallback when storage is restricted). Validate current permissions before deduplication. Replay the same operation and request by returning its existing result without execution or overwrite. Reject different requests under the same ID. Old results cannot revert protection in the UI. Recheck visibility on every processing retry. Never replay revoked content from cache.

Return 400 for invalid format, 403 for invalid origin or authorization, 404 for missing in-library targets, 409 for binding, revision or operation conflicts and 5xx for persistence failure. Provide conflict details only to authorized users. Preserve failed input and check actual state before retry. For a revision 3 save persisted as 4 with a lost response, the same operation returns that result. Another operation writing revision 3 conflicts. Exclude private bodies, raw requests and absolute paths from errors and logs.

## CLI and restricted IDE operations

Planned interfaces only. Ordinary commands accept explicit libraries or validated bindings. Report unknown formats read-only without automatic downgrade or rewrite. Distinguish denial, conflict, interruption and I/O failures with retry guidance. Never report failure as success.

| Entry | Input and allowed writes | Response and retry |
|---|---|---|
| grove bind / grove start | Library root and optional personal root. Validate real paths and identities. bind updates only device mappings. start binds a fixed configurable `127.0.0.1` loopback port (failing on conflict) and creates local session, cache, watcher and SSE event stream | Return library and mode. Binding errors deny personal access while allowing independent static builds |
| grove check | `--scope published | proposed | draft`. Read-only validation may rebuild derived caches. `proposed` reads exact staged Git index bytes (`git show :path`), supporting an unborn `HEAD` | Report object, rule, location, warnings and blockers. Recheck after repairs |
| grove build / grove export | build uses full library. export specifies full, category or selected and controlled destination. Generate only candidates and verified [02](02-system-architecture.md) outputs | Missing approval returns local pending review only. Recheck after user review of that candidate and external approval record. Preserve previous version and scope on failure |
| grove migrate | Authorized library and target format. Upgrade an isolated copy. Switch only after verifying counts, relationships, identity and original content | Keep original and backup on failure. Compare personal content by program only with text-free summary |
| `grove notes queue` / `grove notes read` | Restrict to user-initiated batch, library, state, permitted categories and revisions. List only allowed IDs, categories, revisions and attachment states. Check explicit individual instructions separately | Recheck each item before returning permitted content. Never enumerate then filter. Abort on protection, unknown status or change without revealing inaccessible targets |
| `grove notes begin` / `commit` / `archive` / `resume` | Operation ID, library, expected revision, stage and grant. Program persists phases and arbitrates isolated commit, results and state changes | Return only currently authorized results. Verify before resuming. Stop on uncertain completion without speculative retry |
| `grove notes snapshot` | User initiated with fixed cutoff and program-isolated staging. Include only eligible notes across all three states, favorites and batch changes, including protected data | Only added, updated, archived counts and commit ID. Withdrawal and restoration count as updates. No changes return zeros and empty ID without commit. Errors contain only text-free status codes |

### Transactions and recovery

- Share cross-process serialization by library and note ID between service and IDE via atomic lockfiles under `$GROVE_HOME/locks/` keyed by `(libraryId, noteId)` with PID/lease stale-lock recovery and deterministic lock ordering (note lock before knowledge commit lock). Reread current revision and protection inside the critical section. Prevent interleaving checks and writes. Durably write same-directory temporary files before atomic replacement. For partition moves record the single authoritative location, destination **UTC year** (`archive/{year}/{noteId}.json`) and stage. Never expose two entries during interrupted recovery. Preserve conflicting versions without latest-file overwrite.
- Before knowledge edits start a device journal tracking registered → preparing reply or isolated edit → replied or knowledge committed → result recorded → archived → snapshotted. Track replies and commits independently as applicable and mark skipped steps explicitly. Link knowledge events only by nonprivate batch number. Exclude note IDs and quotes. Reconcile journal and commit gaps by batch. Stop on uncertain delivery, commit or recovery evidence. Apply [05](05-annotation-system.md) at every interruption.
- Exclude drafts, isolated copies, journals and unrelated staging from snapshots. Preserve user staging. Defer post-cutoff writes to the next snapshot. Retry missing stages only. Never auto-push.

### Handoff examples

| Operation | Input and observable result |
|---|---|
| Share scope | selected contains only a. A caption names excluded b. Report a local block and preserve target. Choose a separate variant of a, generate a candidate manifest, bind approval and recheck actual bytes before replacement. Adding b requires scope review |
| Note permission | Filtered queue offers n1 revision 4. User enables protection at revision 5 first. Stop stale reads, commits and archival without returning protected text. Cancellation cannot revert to 4 |
| Interrupted commit | Program records operation and batch and commits knowledge before interruption prior to outcome recording. If still authorized with unique batch proof, complete only result and archive. If revoked notify user only. Stop on ambiguous batch |
| Reading event | In one binding action 8 at 30% arrives before action 7 at 80%. With both valid in the same version, latest active point is 30% and farthest is 80%. A new binding rejects both prior-session events |
