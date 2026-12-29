# 01 · Grove product requirements

First-release baseline incorporating the pre-implementation review. See [13](13-acceptance-criteria.md) for D01–D39. Ask about unresolved choices that change product behavior. Reuse settled decisions.

## Operating boundaries

- Start with local use and retain the option of server deployment. One engine can load different conforming libraries. Engine, knowledge and personal annotations have independent Git repositories.
- Static Mode needs only static hosting. It includes text, images, diagrams, indexes, search and knowledge links. Favorites, recent articles, reading positions, progress and preferences stay in the browser. Clearly indicate session-only fallback when storage is restricted. Ship no private data, annotation controls, personal service code or requests.
- Personal Mode adds persistent annotations through a backend. The engine displays and records information. It never runs an agent, generates recommendations or answers on the agent's behalf.
- The web interface supports reading, search and note management. Only the IDE agent maintains article content. Direct user edits in the repository are outside the protection model.

## Reading and discovery

- Use an English interface with a Notion-inspired read-only experience. Offer light and dark themes, font size, line spacing, text width, focus mode and mobile layouts. Leave tabs to the browser.
- Support favorites, recent reading, progress, position restoration and random articles. Show recently added and updated articles on the home page.
- In both modes, search Chinese, English, French and mixed paragraphs from the English UI. Cmd/Ctrl + K opens full-text or title-only search with tags, directory subtrees, languages, previews and direct paragraph navigation. Exact spelling precedes matches requiring French accent folding. Exclude semantic search.
- Each article occupies one location in the tree. Major categories maintain indexes. Index and body links may cross categories. Large topics include overviews, learning paths, module navigation and diagrams.
- YAML frontmatter provides a permanent unique ID that survives moves and renames. Paragraph targets and legacy redirects require additional evidence.
- Agents select prerequisites, related topics, further reading, applications, next steps and see-also links, optionally with concise reasons. Leave recommendations empty when appropriate. Derive backlinks from actual citations.
- Make Related Topics discoverable on the first screen when available, optionally on the right on desktop. Never confine them to the end.

### First-release reading tools

Both modes support internal link previews, article and section links with Markdown citations, Read Later, Find in article, multilingual term aliases, code and formula copying, footnote previews, tree location and collapse, estimated remaining reading time and shortcut help. Keep these ten tools usable on ordinary static hosting. Preserve direct links, browser shortcuts and the ability to read without opening any tool. See [interaction rules](08-ui-ux-design.md) and [search semantics](09-search-and-navigation.md).

Personal Mode adds Highlights for collecting passages without commentary and My Updates for reviewing outcomes of submitted feedback. Keep both inside the existing private annotation boundary. The [later batches](12-implementation-roadmap.md) are outside first-release acceptance.

## Annotations and privacy

- Support article, section and selection notes. Use subtle highlights and dismissible popovers.
- Question, Correction, Improvement and Discussion enter the eligible active queue. Personal Note and Bookmark require an explicit individual request and successful filtering. Only Bookmark may omit text.
- Agent Keep Out takes precedence over every category. AGENTS.md and skills prohibit reading or processing marked material even for maintenance or archival. This is a behavioral restriction without a technical isolation guarantee.
- Users initiate processing in the IDE. Isolate derived edits and recheck authorization and revision before commit. Stop the item when protection or withdrawal takes effect. Only the user may handle uncommitted parked copies. Preserve committed knowledge and report unfinished work only to the user.
- Personal Mode autosaves device drafts for restart recovery. Exclude them from agent access, Git, search and exports. Save protection independently and immediately for existing notes. It takes effect on acknowledgment, survives cancellation and requires separate confirmation to remove.
- Users may withdraw and restore active notes. Withdrawal does not resolve a note. Archive the original, outcome and record after an IDE answer or completed change. Hide highlights and keep archived material read-only. A linked follow-up inherits protection by default. See [05](05-annotation-system.md).

## From source to published knowledge

1. Users place Markdown and images in Drop Off. Handle other formats within existing capabilities. Dedicated converters are unnecessary.
2. Preprocess, check existing knowledge, consult sources, verify corrections and propose specific improvements. Agree on organization and review with the user.
3. Confirm writing language per batch unless specified. Keep technical terms in English. Support mixed languages and optional separate translations.
4. Keep immature records in Drafts until refined together. Label subjective claims at article or passage level even when mature. Only mature records may omit extra status. Distinguish opinions, hypotheses, unverified, controversial, outdated and historical material.
5. Loose material may enter the library before archival. Move originals intact to Source Archive only as a safe complete package. Otherwise track pending archival outside the package and avoid duplicate work. Never edit or delete originals. Preserve source links.
6. Move retired articles to Knowledge Archive after user approval. In a complete library show only a retirement notice at the old URL with an optional manual link to an approved replacement. Remove old bodies from reading, search and random selection. Do not transfer notes, favorites or progress. Separate knowledge, source and note archives.

## Authoring and review

- Use the appropriate content skill. Move from intuition, everyday examples and diagrams to definitions, mechanisms, applications and misconceptions as needed. Preserve rigor, exceptions and limitations while remaining approachable.
- Cover one topic per article and split at self-contained knowledge units. Avoid filler, mechanical summaries, rigid templates, repetition, decorative charts and weak associations. Link existing concepts. Applications may retain a distinct perspective.
- Favor standard Markdown and GFM. Support tables, highlighted code, math, Mermaid, footnotes, disclosures, callouts, images, captions and SVG. Preserve room for interactive teaching extensions.
- Illustrate abstract concepts proactively. Store AI illustrations, screenshots and photographs locally. Offer zoom and fullscreen. Give substantive images captions and text explanations.
- Prefer official documentation, standards, textbooks and papers. Cross-check historical material. Date time-sensitive verification and record relevant versions. Retain sources unobtrusively and respect personal experience and opinion.

| Type | Target minutes | Maximum minutes |
|---|---|---|
| Quick Note | 1–3 | 5 |
| Concept | 3–8 | 12 |
| Tutorial | 5–10 | 15 |
| Deep Dive | 8–15 | 20 |

Aim for 5–10 minutes generally, subject to type. Include language, code, math and figures. Warn above target and block publication above the limit. Only user approval can exempt material that cannot reasonably be split. See [02](02-system-architecture.md) section 8 for special types.

## Agent maintenance and commits

- Log every subsequent edit to committed material, including minor and automatically committed fixes. Respect Agent Keep Out and exclude private material from public records.
- Verify and fix clear minor errors directly. Ask before major factual corrections and retain evidence. Internal link repairs, index and recommendation updates and confirmed ingestion may be committed automatically in the knowledge repository. Ask before large refactors, article merges and retirement. Never auto-push.
- Before a knowledge commit review changes, consult the lightweight library inventory, read candidates as needed, update links, curated suggestions and indexes and check quality. Derive IDs, titles, summaries, keywords, categories, prerequisites, relations and update times from metadata.
- Only users initiate library-wide health checks. Cover internal and external links, images, orphan articles, duplication, length, freshness, indexes, pending notes, contradictions, sources and archive integrity. Diagnostic permission does not expand write access.

## Operations

- The engine is Grove. The configurable library name defaults to Library and omits personal names. Start with a CLI. Defer desktop launchers, cross-device sync and public publishing. Allow future sync.
- Knowledge remains readable outside Grove. Use relative links and module assets/ by default. Media-heavy articles may have their own directory. Published assets have independent copies.
- Export all published material, a category subtree or selected articles. Exclude personal data, drafts, incoming material, archives and agent files.
- Persist each note immediately as JSON. Commit the batch during the next IDE processing session. Retain selection, context, version and coordinates. Preserve uncertain positions as Detached Notes. Users can reattach active notes.
- Persist favorites, progress and reading positions. Keep 100 recent articles. Store theme, font size and sidebar state in the browser. Search history defaults to session scope. Scrolling never generates per-event Git changes.
- Keep repository histories separate. Derive library and article changelogs from the same records. Show only summaries on the web. Git owns historical bodies and diffs.

## Sharing and discovery

- Complete builds use published content. List partial dependencies for explicit inclusion. Block identifiable unselected references, including names. Prepare separate variants for human review. Reuse approval only for identical scope and delivered content with unchanged sources and images. See [02](02-system-architecture.md) section 4.
- Separate translations share a category and have distinct IDs. Collapse the tree entry and choose the last read visible version, then primary, then first visible language tag in order. Preserve explicit targets. Configure Chinese, English and French timing independently.
- Combine fixed home features with agent-maintained Markdown. Library Overview shows distribution and reading statistics without points, check-ins or leaderboards.
- Use muted forest green, light controls, whitespace and comfortable typography. Prototypes establish style. Confirm layout using the first actual screenshots.

## Confirmed navigation and review

Regular opens start at the top. Continue reading restores the last active position. Progress tracks the farthest active position, remapped after edits with a relocation prompt on uncertainty. Direct targets take precedence. Back and forward restore individual history entries. Opening, jumping and reflow never advance progress. See [08](08-ui-ux-design.md) and [09](09-search-and-navigation.md).

Run E2E, measure movement throughout interaction, inspect images and share screenshots. Obtain approval for initial baselines and intentional layout changes. Verify other iterations against approved baselines under [13](13-acceptance-criteria.md).
