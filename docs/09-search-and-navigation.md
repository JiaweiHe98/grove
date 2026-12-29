# 09 · Search and navigation state

## One input across two modes

Index only approved titles, headings and body content in scope. Keep approved aliases in a separate scoped lookup. Tags, directories and languages are filters and never automatically enter body text. Exclude generated navigation, recommendations, private data, changes, provenance, retirement notices and drafts. Explicitly restrict non-body metadata. Retain buildId, articleId, section, block ID, original text and position mapping per target block. Block IDs are build-local. Persist independent evidence for long-term positions.

English UI never restricts query language. Validate unified and, if necessary, per-language search at M0 under [02](02-system-architecture.md). Page language cannot constrain queries. Intersect scope and filters before ranking.

1. Default search covers titles, sections and body plus the separate alias lookup. Title-only excludes sections and body-only hits. Require all selected tags. Union selected directories including descendants and union languages. Intersect dimensions. Unselected dimensions impose no restriction. Offer clearing on zero results without silently widening.
2. Ignore English and French case and treat equivalent Unicode encodings equally. Rank accent-preserving matches before those requiring French accent folding. Within each tier order exact title, title substring, section and body. Break ties by article ID then block order. Guarantee literal terms and mixed paragraphs. Test inflections separately. Normalize only for matching. Show original text. Render query and preview safely as text.
3. Deduplicate by article ID and target block, retaining best match and actual context. Different paragraphs remain independently reachable. Keep translations distinct. Expand collapsed content before targeting it. Use real links with site base path. Never reuse block ordinals to guess targets across builds.

### Term aliases and Find in article

- For default search only, match the entire trimmed query against explicit aliases under [04](04-content-specification.md) using the same case and accent rules. Apply membership and all filters first. Within each accent tier place alias matches after literal results. Label the matched spelling and open the article at the top. Emit at most one alias result per version and suppress it if a literal result of equal or better accent priority already represents that version. Retain all distinct literal paragraph hits. Never expand a query automatically to other terms, translations or excluded versions. Title-only remains literal.
- Find in article works locally even when the global index fails. Match literal occurrences in the current title, headings and readable body, including collapsed sections, excluding navigation, private overlays and duplicate assistive text. Use document order, show current and total counts, highlight matches and support previous and next with wraparound. Respect IME composition. Reveal the selected hit below the header without writing history or progress. Dismiss to restore prior disclosure state, anchor and focus. Clear transient matches on navigation or rebuild.

## Single owner of page position

| Trigger | Intent | Check |
|---|---|---|
| Library, tree, Read Later, ordinary Recent, Favorites, recommendations, random, regular body links | New page at top | Existing progress cannot restore automatically |
| Continue reading | Reliable last active reading anchor | Explain fallback when unavailable |
| Search, fragments, section outline, notes | Explicit target first | Reach it despite old progress and clear the top bar |
| Forward or back | Restore that history snapshot | Two visits to one article can restore different positions |
| Sidebar Notes | Independent list page | Create history and restore article on return |
| Open or cancel Search, inline note popover or image viewer | Stay in place | No article navigation. Restore original trigger and background position |

History snapshots include route, filters, selected result, list scroll, current block, in-block text position and viewport offset. Record before leaving. Returning from a search hit restores list and keywords within the session only. Explicit navigation creates an entry. Closing overlays never rebuilds the page. Only one of native and application restoration may write scroll. Keyboard focus must not cause a second scroll.

## Required corpus and failures

- Search from the English home page for “条件概率”, Bayes, probabilité conditionnelle, ISO, “光圈” and French accent pairs. Cover title-only, body-only, trilingual paragraphs, distant occurrences under one heading and collapsed text. IME composition must never select the first result accidentally.
- Put identical article names in different directories. Apply tags, directories and title restriction in turn. Check previews against actual hits. Use real links for opening new tabs.
- Type A then B quickly. A late A response cannot overwrite B. Discard obsolete responses after library or build changes. Tree and body remain readable when indexing fails.
- Return zero hits for a term unique to excluded material in a partial package. Follow old sections only with unambiguous explicit mapping, otherwise explain and return to the top. Explain stale search blocks and fall back to a verified section or top. Retired full-library URLs show only retirement and authorized replacements. Partial packages conceal outside identities.

## Four independent positions

| Source | Trigger and storage | Invalidation |
|---|---|---|
| Recent and last read group version | Successful foreground display of published article. Deduplicate by articleId, retain 100 and record last group version | Eviction preserves favorites, group preference and reading points. Apply [06](06-knowledge-organization.md) visibility fallback |
| Continue reading | Active body scroll, scrollbar drag or reading page action saves latest active position, in-block location and viewport offset | Fall back to verified section or top with explanation |
| Farthest position | Store the farthest active point in document order. Display its position within the current scrollable body. Backtracking never reduces the same-version maximum | Remap using original evidence after edits. If uncertain retain evidence and request relocation. Never reuse old percentages or invent a ratio without scroll range |
| Browser history | Each visit has an independent snapshot including focus, sidebar, body, overlay origin, results and filters. Keywords stay in session | Verify identity and anchors after updates. Discard on library, mode or publication scope change. Never restore the old screen |

Opening, search jumps, explicit targets, programmatic scroll, overlay scrolling, font reflow, history restoration and departure never generate active reading. Scroll end and exit flush existing actions only. Merge in user action order independently of request arrival. Allocate monotonic sequence numbers across tabs in the same library and scope. Late events cannot overwrite a newer continue point. Earlier events in the same session may still contribute a farther point for the same version without regressing display time or group preference. Remap before comparing across versions. An A → B → A switch invalidates the first session.

Merged tree entries and random navigation choose last visible version read, then primary, then first ascending canonical language tag. Explicit links, search, favorites, Recent and Continue reading open the specified version directly. Refresh restores a valid current history entry, otherwise use an explicit target or ordinary open.
