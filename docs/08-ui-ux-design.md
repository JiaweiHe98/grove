# 08 · Reading interface and interaction stability

The prototype established forest green, whitespace, lightweight controls and reading typography. Its page reconstruction, shifts, temporary copy, example numbers and missing states carry no acceptance authority. Users approve initial implementation screenshots. Treat dimensions below as starting values and maintain them with the approved design.

## Shared shell

| Region | Stable across routes | Variable |
|---|---|---|
| Left sidebar | Keep Grove mark, Search, Library, Favorites, Recent, category tree, bottom Random article and Overview in order. Mark selection with background and indicator without changing text width | Personal Mode adds Notes. Preserve tree expansion and scroll independently. Scroll minimally only for offscreen destinations |
| Top bar | Fixed height and margins. Keep sidebar toggle and Library at left and theme control at right | Shorten middle breadcrumbs. Reserve equal width for article actions without displaying empty buttons for absent features |
| Body | Shared content origin, title baseline and spacing. Wrap long titles without pushing tools | Limit reading line width. Allow wider indexes and management lists |
| Right sidebar | With recommendations show Related Topics first above the fold, then On this page and Backlinks. Maintain width during body scrolling | Hide empty groups. Notes must not displace this column. Keep long outlines accessible inside it |

### Visual parameters

- Light defaults for page, sidebar, text and accent are #FFFFFF, #F7F7F5, #37352F and #35765A. Dark defaults are #191919, #202020, #E6E6E4 and #79B898. Test muted text, links and selection on actual backgrounds. Share icon meaning, stroke, hit areas and state labels.
- Base spacing on 4 px with common steps 8, 12, 16, 24 and 32. Desktop top bar 56 px, left sidebar 224 px, right approximately 208 px, default body maximum 680 px. Use 16–18 px icons, desktop buttons at least 32 px and touch targets at least 44 px.
- Use system sans-serif for navigation and controls. Default body 18 px with 1.75 line height. English articles may use a serif with matching local Chinese fallback. Share heading, quote, list, caption, code, table and formula styles. Size, spacing and width settings affect only the reading area.
- Distinguish default, hover, keyboard focus, pressed, selected, disabled, loading and failure. Keep action names and locations consistent. Focus outlines cannot change dimensions. Highlights preserve letter spacing, line height and border space. Test English UI with multilingual content.
- Normal text requires at least 4.5:1 contrast on actual backgrounds. Check muted text, overlapping annotations, transparency, disabled controls, focus and figure text separately. Inspect rendered images in addition to calculating colors.

### Responsive behavior

Prioritize readable line width. Start with 1100 and 760 CSS px breakpoints. Wide screens use three columns. Medium screens retain the left sidebar and move the first related item and expansion control to the start of the body. Narrow screens use an overlay drawer and retain first-screen related access. Never move all recommendations to the bottom. Confine horizontal scrolling to tables, code and wide math. Test both sides of each breakpoint and 320 px. Reflow to usable width after zoom. At 1100 px only about 668 px remain before body gutters. Keep related access reachable on the first screen even with 320 px, long titles, zoom and focus mode combined.

## Page contracts

| Page | Order and behavior | Missing data and failures |
|---|---|---|
| Library | Optional feature, Read Later entry, Continue reading, recent additions and updates, category links. Group each event list separately and target the changed visible version | Show category guide without feature. Disable random selection for empty libraries. Never invent progress. Resolve section presence before first frame |
| Category and article | Index path, title, reading time, history, language switch, body and images. Tree chooses last read, primary, then ascending language tag. Hide single-version switch | Derive missing parent entries from package members. Full library retirement notices offer only approved manual replacements. Support zoom, fullscreen and return to image |
| Search | Cmd/Ctrl + K or button. Full text or titles, tags, subtree, language and preview in one overlay. Keyboard selection and Esc | Distinguish loading, no hits and failed index. Allow clearing filters. Suppress submission during IME composition |
| Notes | Sidebar list enters history. Filter by category and attachment, inspect withdrawn and archived records. Inline popovers stay outside history, flip near edges and use a bottom sheet on mobile | Retain input on failure. Reattach active Detached records, restore withdrawals and create archive follow-ups. No static entry |
| Favorites, Recent, Changelog | Shared lists, aligned dates and empty states. Mark retired favorites inactive. Deduplicate Recent by articleId with 100 entries. Show only eligible events in scope | Show “History not included in this export” for missing safe summaries in partial packages. Never expose outside objects |
| Library Overview | Category distribution, growth and farthest active position within scope. Count topics by group and versions separately. Open indexes from categories | Exclude home feature, category indexes and retired articles. Use only package data and available local state. No points, check-ins or ranks |

### Shared reading tools

Keep the shell order. Place Read Later in Library with an article action, tree commands in the tree header and secondary tools in the article menu. In Personal Mode expose Highlights and My Updates under Notes per [05](05-annotation-system.md). List pages enter history. Temporary tools do not. Provide named keyboard and touch controls alongside hover interactions. Esc dismisses the top overlay and restores focus. Keep the reading anchor fixed except during intentional navigation or find traversal.

| Tool | Interaction and recovery |
|---|---|
| Page preview | Offer delayed hover and explicit preview on internal body links, tree articles, related items and backlinks. Show title, summary or targeted section excerpt, reading time, Open and Read Later. Keep direct link clicks intact. Allow moving into the preview. Cancel stale work on dismissal or target change. Preview alone never records a visit |
| Copy link and Markdown citation | Offer article and section links and escaped Markdown with title, optional heading and optional selected visible quotation. Use the current publication base and language version. Strip query, credentials, private state and temporary block IDs. If no verified fragment exists, label the article fallback before copying |
| Read Later | Add once, explicitly finish and remove from the queue, reorder by drag or accessible move actions, filter by time budget, sort by duration and open next in displayed order. Show count and summed reading time for visible entries. Preserve manual order when clearing sort. Finishing removes only the queue entry without setting a global read status. Opening never removes an item or implies completion. Keep Favorites independent |
| Find in article | Provide a dedicated menu entry and controls under [09](09-search-and-navigation.md). Preserve native browser Find and global search |
| Term aliases | Label alias matches separately in global search. Keep the destination title, language and directory visible for ambiguous names |
| Copy code and formulas | Copy original code including indentation and line breaks, without fences, UI or line numbers. Copy LaTeX source for inline and display math without delimiters or rendered accessibility text |
| Footnote preview | Open the sanitized note beside its reference or in a narrow-screen sheet. Retain direct navigation and return to the exact invoking reference even for repeated references |
| Locate in tree and Collapse all | Reveal the current article by expanding ancestors and scrolling only the tree. Open the drawer if needed. Collapse branches without navigating or losing selection identity. Keep focus reachable when a focused descendant hides |
| Remaining time | Estimate remaining weighted content after the current active point under [02](02-system-architecture.md), including partial text blocks. Recalculate on backward reading and version changes. Show an estimate under one minute near the end. Omit uncertain estimates and uncalibrated languages relying on a manually recorded total duration. Never derive completion from time or overwrite progress during reflow |
| Keyboard shortcuts | Provide visible help and a question-mark shortcut listing available actions for this mode and platform. Ignore text entry, editable controls and IME composition. Preserve system and browser bindings |

For every copy action require an explicit gesture. Confirm only successful clipboard writes. On denial or unavailable clipboard, present the exact selectable plain text for manual copying. No copy action sends data to a service.

### Feedback

- Both modes have favorites, Recent, Continue reading and preferences. Static Mode uses browser storage with explicit session-only fallback. Personal service outages cannot silently write into static state. Filter old state to current scope before rendering.
- Label progress Farthest position. Never imply completion. Reading backward updates only the continue point. Recalculate after content changes or show Needs relocation if uncertain. See [09](09-search-and-navigation.md).
- Distinguish local drafts and official saves under [05](05-annotation-system.md). Recover durable drafts on restart. Save protection independently and immediately, display only after confirmation, preserve on cancel and confirm removal separately. Withdrawal does not resolve. Restoration preserves protection. Archive content and outcomes are read-only. Follow-ups to protected items default to protected. Preserve original selections on anchor loss.

## Viewport after interaction

| Action | Intended position | Forbidden behavior |
|---|---|---|
| Tree, recommendations, ordinary entries | Top with sidebar expansion preserved | Restoring prior progress then jumping back |
| Continue reading | Directly restore the version's last active point and within-block position. Explain fallback to verified section or top | Substituting farthest position or flashing the top before traversing the page |
| Search hit, section, attached note | Target visible below fixed header | Progress or focus scrolling overriding the target |
| Forward and back | Restore entry-specific scroll, filters, tree and focus | Global progress replacing distinct history entries |
| Favorite, theme, note or search toggles, exit zoom | Body anchor and shared control coordinates remain fixed. Return focus to trigger | Width shift from scrollbar removal, inline overlay insertion or focus at page start |
| Font size, spacing, width, focus mode, sidebar | Allow expected reflow while preserving reading point in first visible block and viewport offset | Reset, repeated reflow or overshooting the point |
| Agent save, late images, slow personal service | Preserve reading point and unsubmitted input. Retain old view on failure | Alternating versions or stale responses overwriting new pages |

Assign one positioning owner per navigation. Apply saved theme and reading layout variables before first paint to prevent visual flashes, and preserve shell and sidebar state across route transitions. Determine intent and target, apply layout preferences, reserve image ratios, diagram and font space, then restore anchor and focus. Opens and programmatic movements never create active reading points. Reserve scrollbar space when locking the background. Keep mobile input visible as the keyboard changes the viewport and restore position on dismissal. Respect reduced motion.

## Verification

Follow [13](13-acceptance-criteria.md) and [UI verification](../skills/development/ui-verification/SKILL.md). Compare shared controls at equal dimensions across home, article and list. A successful click or attractive single page cannot establish stability.
