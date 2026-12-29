# 02 · System architecture

Local single-user first release. See [requirements](01-product-requirements.md). Product components, paths and commands remain design choices pending implementation and testing. The configurable reader name defaults to Library.

## 1. System boundaries

One build pipeline produces read-only pages. Personal Mode adds a local annotation service. Complete static builds and all three export modes work without a personal repository. Partial scopes still require approval.

```mermaid
flowchart LR
  K[Knowledge repository] --> C[Parse and validate]
  C --> S[Select export scope]
  S --> G[Resolve links and assets in scope]
  G --> H[Generate Astro pages]
  H --> I[Build Pagefind index]
  I --> V[Inspect output and review partial shares]
  V --> W[Static reading site]
  W --> B[Browser]
  B <-->|Personal Mode only| P[Local personal service]
  P <--> N[Personal repository]
  A[IDE agent] -->|Knowledge maintenance| K
  A -->|Authorized only| F[Restricted processing]
  F <--> N
  F --> X[Isolated changes and commit verification]
  X --> K
```

| Boundary | Owns | Excludes |
|---|---|---|
| Grove engine | CLI, validation, reader, search, personal service and format contracts | Actual user content, names and absolute library paths |
| Knowledge repository | Published content, drafts, originals, retired material, variants, external records, rules and skills | Personal annotations, generated site and device settings |
| Personal repository | active, withdrawn, archive, favorites and personal changes | Engine code and article copies except required note snapshots |
| Device | Path mappings, build cache, reading state, independent note drafts, isolated copies and recovery journals | Static export and Git |

Assign each library a fixed libraryId. The CLI maps it locally to knowledge and personal roots. Validate identity on switches and isolate search caches, reading positions and annotations. Portable knowledge files contain no device paths. The builder only receives knowledge inputs and never needs to open the personal repository.

## 2. Technology choices

| Layer | Choice | Constraint |
|---|---|---|
| CLI and build | Node.js LTS, TypeScript, Zod | Validate configuration and content contracts. Pin compatible versions during implementation |
| Pages | Astro static output, CSS Modules, CSS variables | Prerender articles and navigation with adjustable themes |
| Interaction | React islands | Load only for interactive regions such as search, reading controls and annotations |
| Content | unified, remark, rehype, GFM | Share one tree across validation, rendering and link extraction. Disable article scripts and arbitrary JSX |
| Specialized rendering | KaTeX, Shiki, Mermaid | Render math, code and diagrams at build time. Bundle required resources and sanitize SVG |
| Search | Extended Pagefind with an independent adapter | Index only this output. Verify multilingual recall first |
| Personal service | Fastify, file storage | Same origin, loopback only, no initial synchronization service |

Astro's default static HTML prerendering fits backend-free delivery. [Astro documentation](https://docs.astro.build/en/guides/on-demand-rendering/)

## 3. Identity and portability

Use ordinary relative Markdown paths. Modules normally contain index.md, articles and assets/. Image-heavy articles may have their own directory and assets/. Preserve essential explanations outside engine-specific components. Keep originals intact and copy published images independently. Private source mappings remain in the IDE. Never emit local paths on the web.

- Paths determine categories. Use `/a/{articleId}/` for articles, `/` for the root feature and `/c/{articleId}/` for category indexes, consistently prefixed with the build-time site `basePath` (default `/`, supplied to build/export commands rather than stored in `knowledge.config.json`). Built-in directory-index routes also include `/favorites/`, `/recent/`, `/read-later/`, `/changelog/`, `/overview/` and `/404.html`, plus Personal-Mode-only routes `/notes/`, `/notes/highlights/`, `/notes/updates/`, `/notes/withdrawn/` and `/notes/archive/` (supporting `#noteId` fragment deep-links; omitted entirely from Static Mode builds and exports). Directory-based media-heavy articles use `content/<category>/<topic>/index.md` with a non-`index` `type` and local `assets/`, render at `/a/{articleId}/`, cannot nest child `.md` files and cannot share a logical location with `<topic>.md`. Categories without an in-scope `index.md` (optional in complete libraries or excluded in partial exports) appear as member-only tree folder entries derived from visible paths without exposing out-of-scope IDs, titles or `/c/{articleId}/` URLs. Complete libraries retain retirement notices and approved replacement links at former URLs without automatic navigation or private record transfers. Partial packages omit out-of-scope aliases, URLs and tombstones.
- On a move update relative links and indexes. Validate broken links and target identity. Name or directory changes preserve article URLs. Review anchors separately after heading changes.
- Mixed-language articles use one ID. Each translation has its own ID. A group shares one category and exactly one primary version. Choose the last read visible version, primary, then first language tag in order. See [10](10-data-and-storage.md) for identity, assets, coordinates, builds and approval validity.
- Derive the agent inventory from metadata into build cache. Agents write recommendations and reasons. The engine displays them and derives backlinks from body citations. Keep indexes, recommendations and backlinks separate to avoid feedback loops.

## 4. CLI and build pipeline

| Planned command | Behavior |
|---|---|
| grove bind | Validate library identity and directories and write device mappings |
| grove migrate | Validate authorized upgrades and recovery on copies |
| grove notes | Restricted IDE subcommand family (`queue`, `read`, `begin`, `commit`, `archive`, `resume` and `snapshot`) for filtered annotation processing and programmatic personal snapshots within allowed paths |
| grove start | Load the specified library, bind only to a fixed configurable loopback port on `127.0.0.1` (fail on conflict rather than drifting ports), start local reading and personal services, watch content and push non-private lifecycle events via SSE |
| grove check | Run `--scope published | proposed | draft` offline checks for IDs, paths, metadata, assets, links, length and change records without invoking an agent (`proposed` reads staged Git index bytes via `git show :path`, supporting an unborn `HEAD`) |
| grove build | Generate a complete static site in a clean directory |
| grove export | Produce a standalone static package for explicit full, category or selected scope |

See [10](10-data-and-storage.md) for permissions, inputs, outputs and failures. Share the unified/remark/rehype rendering and text-coordinate pipeline between `grove start` and `grove build` so saving an article incrementally recomputes only changed articles, affected references, categories, home and indexes (avoiding full 10,000-article static rebuilds) while keeping `F09` clean-vs-incremental parity. Search may rebuild. Push non-private build-ready, build-error and binding-revoked lifecycle events over SSE without background polling. Compare deletions, moves, shared asset replacements and library switches with clean builds. Preserve old pages on failure and explain locally. Retain reading positions and unsaved input across refresh. Users initiate manual library-wide audits.

### Building, approving and switching

1. Define membership from published content only. Build and full use published versions. Category follows the physical subtree. Selected uses exact IDs and may include a single translation. List dependencies locally for explicit inclusion and recompute after every addition. Never expand through cross-category indexes, recommendations, translations or shared assets. Freeze scope, source, dependency revisions and build configuration.
2. Complete builds skip sharing approval. Partial exports prefer reviewed variants valid for that scope. Unchanged published versions may be reviewed and bound directly. Block delivery when authored material identifies an unselected item. If the user declines inclusion, create and review a separate variant. Never silently rewrite text, strip links or disable navigation as a substitute. Variants replace only rendering input for that run. Preserve originals, published knowledge, IDs and normal statistics.
3. Rebuild home, tree, switchers, random pool, recommendations, backlinks, statistics, preview excerpts, alias lookup and history from actual inputs. Partial packages include only internal relationships and approved summaries. Rewrite or explicitly omit multi-article descriptions. Without safe summaries show “History not included in this export”. Collect only permitted local dependencies. Reject broken links, missing images, path escapes, external symlink targets and direct archive dependencies.
4. Render in separate staging and index only its pages. Sanitize final HTML, SVG and diagrams with element, attribute and URL protocol allowlists. Prevent injected scripts and automatic remote requests. Scan pages, footnotes, code, alt text, tags, aliases, captions, image text and embedded metadata, names, paths, JSON, metadata, indexes and previews. Programmatic scanning of image text and embedded metadata covers SVG `text`/`title`/`desc` elements and raster embedded metadata (EXIF/XMP/IPTC/PNG text chunks) without requiring OCR, while human review of actual partial candidates inspects visual raster pixels. Exclude source paths, personal data and services, management files, previous packages and identifiable out-of-scope material. Users review actual partial candidates for namesakes, aliases, paraphrases and images even with zero scan hits.
5. For partial exports recheck candidate and current inputs under [10](10-data-and-storage.md). Scope additions or removals, any delivery change or source or image change require review again, even after restoring old bytes. Reuse only an exact valid approval. Exclude manifests, approvals and parked material. Never serve staging as delivered output.
6. Switch pages, assets, index and configuration as one generation at a controlled destination. Never overlay the old directory. On validation, review or switch failure keep the prior version, identify its remaining scope and do not report delivery. Old pages cannot use new indexes. Output local files only. Never deploy or push. Separate trust scopes by origin. Same-origin paths cannot ensure confidentiality and downloaded packages cannot be recalled.

## 5. Reading and search

Build shared reader tools from approved article markup, navigation data, reading weights and scoped search assets. Emit shared discovery payloads (`tree`, `aliases` and sharded on-demand per-article `previews`) as external scoped static assets rather than inlining them wholesale into every HTML page, keeping 10,000-article static output compact. Render essential links directly. Load small in-scope previews on demand when the page lacks the data. Validate scope and build before display, discard stale responses and leave navigation usable on failure. Never fetch external destinations for previews or require a live query, clipboard, timing or queue service.

Keep interaction responsive in the browser. Personal Mode may request filtered note lists, individual details and archived outcomes on demand and must use acknowledged revisioned writes for highlights. Reuse note operations and binding checks. Avoid per-hover, per-keystroke and per-scroll service calls, background polling and duplicate stores. Static output excludes the personal entry point entirely.

Desktop places the tree on the left, body in the center and Related Topics above the page outline and backlinks on the right. Preserve first-screen related access on narrow screens. Closed annotation popovers leave only inline markers. Static Mode renders no note controls and never probes personal APIs.

Mark English UI and body languages independently. Pagefind normally separates indexes by page language and queries the current language. Chinese segmentation requires the extended edition. [Pagefind multilingual documentation](https://pagefind.app/docs/multilingual/)

At M0 test a unified extended index with Chinese segmentation while preserving semantic page languages. If recall or order fails, try parallel language indexes and merge results. Index mixed paragraphs for recall in every target language. Map blocks, source and positions through an adapter with filtering, deduplication and French accent ordering under [09](09-search-and-navigation.md). Reach the correct paragraph in pure and mixed Chinese, English and French from an English home page. If both strategies fail, stop at M0 and reconsider technology. Never relax F03. No backend or semantic model dependency.

## 6. Personal data and annotations

Only restricted note and reading operations are accepted. Validate request origin, format and library identity. Resolve paths server-side from IDs. Prohibit arbitrary file access, article writes and web-triggered Git. Browser-local static preferences never write back into exports.

| Data | Storage and timing |
|---|---|
| Notes | One valid JSON record across Active, Withdrawn and Archived partitions. Acknowledge independent protection changes only after durable atomic writes |
| Drafts | Private device autosave with restart recovery. Clear on successful save or explicit discard. Exclude from processing, Git, search and exports |
| Outcomes | Archive with processing time, result and applicable knowledge commit |
| Favorites | Browser only in static mode. Personal repository by library and article ID in personal mode, committed with the next IDE snapshot |
| Recent, continue and farthest | Keep 100 foreground displays. Only active reading updates positions. Stopping or leaving flushes existing actions. Browser in static mode and device in personal mode. Exclude from Git |
| Theme, size, spacing, width, sidebar | Browser per library, mode and publication scope. No persistent search history by default |

Centralize personal writes behind the data interface for future synchronization. Check revisions across tabs and preserve unsaved text on conflicts. Never report failed writes as successful. Uncommitted local data has no Git recovery point.

### Anchoring and processing

1. Preserve initial evidence and current anchor under [05](05-annotation-system.md). Validate code points under [10](10-data-and-storage.md). Detach on ambiguity independently of processing state.
2. Users initiate IDE work through filtered queues and individual grants. Persist operation stages locally before changes. Use isolated copies for note-derived work. Revalidate permissions and revisions before replies, writes, commits and archive. Serialize protection, withdrawal and commit. Park if protection or withdrawal wins. If commit wins preserve knowledge and stop further processing on revocation.
3. Commit knowledge before recording results and archiving. For pure questions record an IDE answer alone. Verify operation batch and commit on recovery. Never repeat edits or replies. Keep open discussions Active. Retry only a failed snapshot.
4. Web never commits. IDE uses only grove notes snapshot for allowed paths. Include protected records programmatically but return only added, updated and archived counts and commit ID. Avoid empty commits and raw diffs. Never auto-push any repository.

## 7. Changes and handoff

Maintain separate repository histories. Record knowledge events per object and link affected articles. Use Added for first publication. Cover indexes, recommendations, assets, configuration, private mappings, exceptions and sharing records. Exclude private events from sites. Event files do not recursively generate events. Derive home dates under [06](06-knowledge-organization.md).

Compare proposed changes to event coverage before commit and fail on omissions. Commit events with content. Resolve references through Git history to avoid self-referential hashes. Show summaries even without Git. Exclude historical bodies, diffs and engine or personal history from the knowledge site.

| Acceptance scenario | Expected outcome |
|---|---|
| Disconnect personal repository and use a static server | Read, search and navigate with no personal requests |
| Replace a complete export with one article at the same target | No stale articles, indexes, images or other change summaries |
| Move and rename an article | Stable URL, relative links, favorites and article notes |
| Duplicate or delete selected text | Preserve an uncertain note as Detached without misattachment or loss |
| Restart after note creation | Durable file, no automatic Git commit, later IDE batch possible |
| Overlong article or missing minor change | Block publication or commit with a locatable reason |
| Search three languages and mixed terms in English UI | Both modes reach target paragraphs with correct filters and accent ranking |

These are future checks without product runtime results.

## 8. Reading budgets

- Use 350 Chinese characters per minute, 220 English and 220 French words per minute, independently adjustable. Count 30 non-blank code lines per minute (non-Mermaid fenced blocks only), 12 seconds per display formula, 15 per ordinary figure and 30 per explicitly complex figure. Count Mermaid fenced blocks as figures (15 s ordinary, 30 s when listed in `complexFigures`), never as code lines. Exclude inline math markup from prose word splitting without adding separate display-math time. Count each item once. See [04](04-content-specification.md).
- Special-type limits are hard limits without a separate warning target: Index explanations allow 3 minutes and 15 entries per group. Overview allows 8 minutes, Roadmap 10. Reference allows 5 minutes per section and 30 total. Split Glossaries above 50 terms and FAQs above 15 questions (bounded by entry count rather than minutes).
