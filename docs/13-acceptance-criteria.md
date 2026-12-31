# 13 · Acceptance and screenshot delivery

UI completion requires correct end-to-end behavior, stable positions throughout interaction and actual agent inspection and sharing of screenshots. Initial baselines and intentional layout changes also require user approval. Prototypes establish direction only. The scenarios below have no product runtime results yet.

## Test conditions

- Use Playwright as the preferred browser runner. Pin synthetic library, browser and version, OS, viewport, pixel ratio, fonts, time, theme, zoom, language and progress. Describe screenshots in CSS pixels. Compare new environments separately. Avoid blind pixel comparisons across fonts or renderers.
- Core baselines use 1440×900, 900×1024 and 390×844 in light and dark. Also check 320 px, 759/760/761 and 1099/1100/1101 px, 200% zoom, keyboard and touch. Cross-check main paths in Chromium and WebKit for the first release. Each UI edit covers affected pages, states, modes and adjacent entry points. Shell changes require the full suite.
- Use synthetic content and an independent temporary personal repository. Reproduce long and short titles, empty lists, multi-screen articles, slow images, multiple selections in one article, mixed Chinese, English and French and local service outages. Wait for fonts and images for fixed baselines. Test real animations, delays and first frames separately. Never hide shifts by disabling animation throughout or capturing final frames alone.
- Record Pass, Fail, Blocked or Not run per case. List Pending approval separately for visual cases. Missing runs, missing evidence, failures and pending confirmation preclude full acceptance.

## Scenario matrix

| ID | Action | Assertions and required evidence |
|---|---|---|
| V01 | Home → article → category → list → back. Add Notes in Personal Mode. Alternate title lengths | Compare top bar, theme button, sidebar, selected row and content origin at equal viewports. Provide side-by-side first screens and shared anchor coordinates. Lists enter history and inline popovers do not |
| V02 | Mid-article favorite, change theme, open and cancel search, open and exit an image | Keep text and triggers fixed. Restore focus. Supply open and closed views and peak displacement |
| V03 | Open a highlight, switch overlapping notes, flip at edges, type with mobile keyboard and exit | No text displacement, unreachable controls or lost input. Supply desktop and mobile open and closed views and a recorded sequence |
| V04 | Open previously read articles through tree and recommendations. Compare Continue reading, search, section links, forward and back | Follow [09](09-search-and-navigation.md). Supply first readable and stable frames, target block ID and actual offset |
| V05 | Mid-article change size, spacing, width, focus and sidebar | Rewrapping is allowed. Preserve reading point without secondary jump. Mark the same reading point in before and after views |
| V06 | Delay fonts, images, formulas, notes and hot updates. Switch articles twice quickly | Reserved space holds. Obsolete responses never overwrite. Supply loading and final views and frame traces. Failed preview remains readable |
| V07 | Test breakpoint edges, dark theme, 200% zoom, keyboard and reduced motion | No page-wide horizontal scrolling or obstruction. Discoverable right column or first-screen related access. Drawer dismisses, focus visible, captions and code readable |
| V08 | Empty library, missing feature or recommendations, zero hits, failures, Detached, withdrawn, archived and statistics | No static note controls or personal requests. Keep browser favorites, recent, continue and settings. Supply images per state. Explain storage fallback |
| F01 | Read standard Markdown offline, move articles and load translations | ID routes, relative assets, entries and backlinks work. Each translation has independent targeting, search and history |
| F02 | Duplicate ID, broken link, escaping path, missing image, exact and exceeded maximum, expired exception and missing minor edit | Check pass, warning and blocking reasons separately. Preserve prior output on validation failure |
| F03 | In both modes run search corpus, directory and tag filters, rapid input and library switches | Preview matches target. No stale override or cross-library pollution. Supply hit and empty-state screenshots |
| F04 | Disconnect personal data. Replace full with category then selected at one target. Include, decline and invalidate approvals | Serve independently on ordinary static hosting. Check files, network, pages, index, navigation, assets and history. After successful replacement no identifiable unselected items, stale packages, review materials or personal APIs |
| F05 | Save at all three granularities, restart, conflict, reattach ambiguous selections and retry IDE reply and archive failures | Preserve revisions. Never duplicate knowledge commits. Pure answers can archive. No web Git. Snapshot returns allowed summary only |
| F06 | Programmatically synthesize initial protection or unknown status, protection after queuing and protection after an authorized read | Never deliver initial cases. Invalidate queued grants. After read stop further reads, quoting, replies, commits and archive under D04/D05. Only programs inspect logs, errors, traces, screenshots and snapshots. No sample output. Isolate leaking evidence before agent access |
| F07 | Partially ingest shared-image batch, change sources, collide names and resume after interruption | Never move incomplete packages. Preserve original digests and relative paths. Authorize retirement first. Keep all three archives separate |
| F08 | Favorites, 101 recent articles, device preferences and second library | Keep only current library's latest 100, no per-scroll commits, restart recovery and clear storage fallback |
| F09 | Delete, move, replace same-name image, switch library and roll back builds | Incremental and clean builds agree for the same scope. Nested input and output, unknown target ownership or failed switch preserve existing output. No mixed versions during handoff |
| F10 | Check content rendering and personal service boundaries with synthetic data | Reject or sanitize prohibited structures and URLs. No article scripts or automatic external fetches. Reject wrong host, origin, credentials, library and expired bindings |
| F11 | Lose device state, use unknown format, fail upgrade and restore repositories separately | Knowledge alone restores reading. Personal restores committed records. Git cannot recover drafts, parked copies or uncommitted data. Wrong paths never reset data |
| F12 | Measure cold and warm caches and writes on both synthetic sizes | Record environment, raw duration distributions, sample sizes and anomaly retests under D39. Investigation thresholds cannot replace functional acceptance |

## Required first-release reader checks

These are mandatory assertions within the existing cases. Record each row separately under its parent cases. A missing assertion blocks the parent. Run the first ten in Static Mode and repeat them in Personal Mode under V07 and F10 during integration and the last two with synthetic Personal Mode data plus static absence checks. Apply V01–V08 and D38 as applicable, including keyboard, touch, narrow layouts, focus recovery and peak motion. Use program-only evidence for protection tests.

| Parent cases | Synthetic action | Required result |
|---|---|---|
| V02, V07, F04 | Preview a tree item, related link, backlink and section link. Delay A past B, dismiss and reduce scope | Correct in-scope preview only. No visit, position change or obsolete content. Direct links work after failure |
| F01, F04, V04 | Copy article and section links and a Markdown quotation with brackets under a nested base path. Move an article and remove a fragment | Reopen the exact visible version and valid heading. Escape Markdown. Label article fallback for uncertain targets. No transient or private identifiers |
| F08, V08 | Queue 4 and 7 minute articles twice, reorder by keyboard and touch, sort, filter to 5 minutes, reload, finish one entry, reduce scope and switch libraries | Two entries totaling 11 minutes before filtering, one totaling 4 after. Restore manual order and next destination. Exclude removed or out-of-scope entries from totals and next actions. Preserve favorites and progress. Restricted storage signals session fallback |
| F03, V04 | Find two occurrences in one paragraph and one in collapsed content with global index offline. Cycle both ways, try a miss and close | Three distinct stops, correct count, no IME submission or stale highlight. Restore disclosures, position and focus without progress writes |
| F02, F03, F04 | Give 景深 aliases DOF and Profondeur de champ. Add a shared alias, literal hit, accent pair, excluded translation and malformed list | Reject invalid input. Verify tier order, filters, deduplication, labeled article targets, title-only exclusion and zero excluded names in assets or results |
| F01, F10, V02 | Copy indented code, inline and display math. Deny clipboard for each copy type including citations | Compare exact source and manual fallback text. No false success, markup execution or service request |
| F01, V02, V07 | Preview one footnote from two references near opposite edges and follow its link | Readable preview in both themes, dismissal and return to the invoking reference, no external fetch |
| V01, V07 | Locate a deeply nested article with closed drawer, collapse all and locate again | Correct selection and focus, only tree scroll moves, no duplicate visit |
| F08, V05 | Read forward and backward across text, code and figures, resize and invalidate the anchor | Match independent remaining weights, including sub-minute display. Reflow alone preserves estimate. Omit uncertain time without inventing completion |
| V07, V08 | Open shortcut help by button and keyboard, then type the trigger in a field and during composition | Only available commands shown. Esc restores focus. Native Find, typing and composition remain intact |
| F05, F06, V03 | Highlight overlapping selections without comments, retry a lost acknowledgment, filter by article, category, color and date, reopen the selected passage, withdraw, restore and delete the passage | One durable record per action, original evidence retained, Detached on ambiguity, no automatic queue entry. Reject color on invalid anchors and enforce protection |
| F05, F06, V08 | Page through archived answers and corrections, an open discussion, withdrawn feedback and a retired target. Interrupt reads and rebind | Only eligible outcomes in processing order, no invented commit or replacement. Read-only detail, safe retry and no stale response or agent access grant |

Under F04 and F10 inspect full, category and selected builds with the personal store disconnected. Exercise all shared actions on simple static hosting. Allow scoped static asset reads. Fail on any personal control, private payload, personal bundle or API request. In Personal Mode verify durable saves and paged reads through [10](10-data-and-storage.md), with no new service traffic from hovering, typing a find query or updating the time display. Include scoped lookup and preview asset costs in F12.

## Detecting a jump that returns to its starting point

1. At nonzero scroll capture the first visible text position, fixed header, trigger, sidebar and viewport width before input. Use actual element rectangles and text ranges relative to the viewport. Capture pre-click, press, first paint, asynchronous completion and settled states.
2. Sample continuously per rendered frame from before input through animation, fonts, images and a stable interval after the final relevant request. Record peak offset, frame and final offset. On navigation compare shared shell and first readable target frame separately. Neither a final screenshot nor a single cumulative layout metric suffices.
3. Initial limit for stationary anchors is 1 CSS px peak per axis. A body moving from y=328 to y=352 and back to y=328 fails. For expected reflow compare the same text point. Record the reachable target where scroll bounds apply. Never compare absolute body positions across distinct articles.
4. Investigate visible flashes, transient wrong pages, obstruction, focus errors and unintended movement. Capture peak and neighboring frames. Rerun with identical data after repair. Never expand tolerances, mask the body or replace references to hide failures.
5. Before sampling register stationary coordinates, allowed reflow, completion signals, stable observation time and timeout per action. Freeze parameters in reproducible configuration. Keep departure and first readable frames separately. Timeouts, missing key frames or interrupted sampling cannot pass. At M0 inject a transient displacement and return to prove peak detection. Report missing real software-keyboard evidence as untested. Desktop emulation cannot substitute; `V03` software-keyboard verification requires a real mobile device or platform iOS/Android simulator session against the local preview with recorded viewport and focus evidence (mark Blocked/Not run until captured).

## Screenshot delivery

- Open original-size screenshots for every UI delivery. Check clipping, layout, state, alignment, contrast and focus. Provide current key viewports and an accessible full evidence index. Long screenshots supplement first screens.
- For first baselines share candidates and scenarios. With existing baselines provide same-size reference, current and diff images. For interaction issues include before, peak and settled frames or a short recording with position data. Explain intentional differences and each mask individually.
- Organize by run ID, case, browser, viewport, theme and mode. Index build, fixture version, reproduction, expected and actual results, E2E outcome, evidence links, conclusions and untested cases. Share only local evidence free of private material with the current user.
- For initial baselines and deliberate layout changes wait for explicit user approval before replacing affected references. Record approved scope, date and version. For unchanged layouts self-check against approved references and share without further approval. Repair unexpected differences and rerun.

### Delivery template

| Scenario and environment | Action and expectation | Peak and final movement | E2E | Reference, current, sequence and diff links | Visual inspection | User approval |
|---|---|---|---|---|---|---|
| Case, build, device, mode, theme | Steps and anchors | Values or missing evidence reason | Observed status | Local evidence | Differences and retest | Pending, approved or unnecessary |

## Critical failure cases

- F01/F02 cover every [04](04-content-specification.md) extension, valid and invalid examples and readability in ordinary viewers. Compare identity, versions, anchors, translations, exceptions and approval for a move, body change, same-name image replacement and renderer upgrade. Cover stale event reuse, partial staging, just-over-limit timing, sites without Git and draft isolation.
- F03 fixes expected version, block, exclusions, ranking and preview per query in M0. Include Chinese on English pages, English on Chinese pages, collapsed text, terms only in tags or navigation, same names across directories, stale indexes and late responses. Missing results and wrong landings fail independently. Retest both modes when M2 and M3 are ready and partial packages in M4.
- F04 seed outside clues in plain mentions, links alone, screenshots or image metadata, historical summaries and search metadata separately. Verify blocking, variant edits, renewed review and changed inputs after approval. Test fresh sessions and the same browser without clearing cache, including old tabs, back and offline. Verify exclusion in the new package without promising revocation of prior downloads.
- F05/F06 interrupt before and after registration, reply, commit, result recording, partition migration and snapshot writes. Retry twice consecutively. Perform proven steps once and stop on uncertainty. Check concurrent edits, archive, withdrawal, unprotection, cross-year retries, ID collisions, failed writes, reused IDs with different arguments, lost success responses and post-cutoff additions. Preserve user staging. Without filtered entry never discover or read tasks. Test protection by program only.
- F07 verify independent directories, loose mixed files, shared dependencies, filesystem boundaries, changed sources, same names with different bytes, empty files and mixed line endings. Compare relative paths, bytes and provenance across intake, archive, repository and temporary restore.
- F08–F11 include different libraryId with matching articleId, wrong personal library, late A → B → A requests, site base paths, expired tabs and interrupted upgrades. Never display or write another binding's data. V03/V04 additionally check refresh, keyboard dismissal, hot updates, back after opening search hits and Esc. Verify history, focus and drafts step by step.

## Decision regression table

D01–D18 reflect user rulings and D19–D39 delegated choices. Use synthetic material with F and V scenarios. Index evidence by ID. No product scenarios have run.

| ID | Conditions and actions | Expected result |
|---|---|---|
| D01 | Select only A. A names B without linking | Block delivery for human review. Removing links or bypassing search is insufficient |
| D02 | Create a sharing variant of A, remove B's name and obtain review | Published A unchanged. One A in the tree. No identifying B information in pages, images, search or history |
| D03 | Prior approval for A+B, now select A only. Separately change image bytes with the same scope | Both require review. Reuse only identical output with valid approval records |
| D04 | Start authorized changes, enable protection before commit and reopen after restart | Published material unchanged. Only the user handles isolated copies. No content in preview, queue, snapshot receipt or test logs |
| D05 | Enable protection after knowledge commit before archival and rerun the batch | Preserve committed article. Personal program notifies only the user. No repeat edit or automatic archival |
| D06 | Receive two processed loose notes with a shared image beside an unrelated note again | Leave originals that cannot move safely as a package. Show pending archival without duplicate processing. Allow independent processing of the unrelated note |
| D07 | Visit old URLs with and without approved replacements in full library, then test selected scope | First offers notice and manual link, second notice only. No old text or private transfers. Selection hides outside identities |
| D08 | From 70% open title through tree then jump to 95% via search without active scroll | Continue still returns to 70%. Only active page movement advances progress. Back restores individual snapshots |
| D09 | Read actively to 80%, return to 30% and restart | Farthest is 80%, continue at 30%. Never infer complete reading of the first 80% |
| D10 | Section 8 moves from 80% to 40% after appending text. Then remove original paragraph | Remap to about 40%. Request relocation on uncertain evidence. Never force 80% |
| D11 | Withdraw an active note, try its old revision and restore. Repeat with protection | No highlight, pending work or invented outcome during withdrawal. Protection unchanged after restoration. Old grants invalid |
| D12 | Persist a partial draft, restart, switch library and simulate failed then successful save | Recover only in original library. Exclude from processing and snapshots. Retain on failure, clear on success and avoid duplicate retries |
| D13 | Enable protection while editing, cancel and restart. Test failed enablement, stale revision and canceled removal | Confirmed protection persists. Failure cannot claim protection. Canceling removal preserves it. Stale saves cannot lift it implicitly |
| D14 | Create a follow-up from a protected archived question then change its own protection | Original question and outcome unchanged. Follow-up starts protected. Links cannot expose the protected parent |
| D15 | Put “条件概率”, Bayes and probabilité conditionnelle in one paragraph and add three single-language articles | Search each from English home and reach the correct article and paragraph. Keep translations separate. Exclude unselected results |
| D16 | Search école, ecole, ou and où with two equivalent accent encodings | Exact spelling first, folded matches later. Deduplicate targets. Preserve source spelling in previews |
| D17 | Time 220 French words alone then add 350 Chinese characters and 220 English words without images or code | 60 seconds then 180 seconds. French parameter affects French only. Compare limits before rounding |
| D18 | Chinese primary, French last read, then an English-only selection | Full tree prefers French, first visit uses Chinese. English selection opens English without outside names or IDs |
| D19 | Add a translation in another category and export by category and individual ID | Reject cross-category grouping and suggest an index without moving automatically. After correction show one row. Category follows subtree. Single selection contains only target |
| D20 | Complete group missing a primary or with two primaries. Filter a valid group to nonprimary versions | Reject first two cases. Otherwise use visible last read or ascending language tag. Hide single-version switch |
| D21 | Three translations and one independent article plus home feature and index | Count 2 topics and 4 versions. Sample two groups equally. Exclude feature and index. Home group points to changed version |
| D22 | Missing home feature, selection without parent index and empty library | Category guide, member-only entries and no random jump respectively. One display entry each for home feature and category without duplicate indexing |
| D23 | Select two tags, two directories with descendants and two languages, then clear | Require both tags, union directories and union languages, intersect dimensions. Never broaden empty results automatically |
| D24 | Body-only term, two far-apart paragraphs in one section, repeated term in one paragraph, case and accent combinations | Title-only excludes body. Target paragraphs separately with one hit per paragraph. Rank accent tiers before exact title, title substring, section and body. Test inflection separately |
| D25 | Swap identical headings, then use explicit mapping. Index and body cite target | Explain ambiguity and return to top. Follow explicit mapping directly. Repair internal links. Count only published body backlinks |
| D26 | Maintain A and A+B variants of one source, build full library, change source then restore previous bytes | Independent variants. Full build uses published content. Restoration requires review again. Bind approval even for unchanged published input |
| D27 | A's history and recommendation rationale mention B | Deliver safe in-scope material only. Write approved summaries or explicitly omit history. Never silently edit authored material |
| D28 | Reduce scope at the same target and fail the next replacement | Successful switch excludes old lists, statistics and search. Failure preserves and identifies prior successful scope without reporting delivery |
| D29 | Submit empty Bookmark and whitespace-only Question. Withdraw during processing | Allow anchored bookmark, reject empty question. Invalidate authorization and park uncommitted edits |
| D30 | Select “乙” in “甲😀乙”, span paragraphs and tables, test code, text beside formulas and graphics, delete original and reattach | “乙” is [2,3). Avoid duplicate assistive text. Use whole blocks for unstable mapping. Preserve original snapshot and draft on failure. Keep initial evidence after reattachment |
| D31 | Retire a favorited and annotated article with a replacement | Mark original favorite retired, preserve snapshot access. No bulk relocation, false highlights or progress transfer |
| D32 | Request one private item. Test protected records, empty snapshot and prior user staging | Read only the explicitly permitted item. Hide protected content. Restrict snapshot paths and return only counts and commit ID. No empty commit |
| D33 | Interrupt shared archive movement, change loose source and restore repositories separately | Complete only missing records after move. Verify changed source first. Original bytes intact. No device drafts in Git |
| D34 | Display 101 articles in foreground, preload in background, position programmatically and drag body scrollbar | Keep 100 entries and preserve first article favorite and reading point. Exclude background loads. Only active body actions advance position |
| D35 | Disable static storage, use personal lists and popovers, read long titles on narrow screen and desktop focus mode | Explain session fallback with zero personal requests. Notes list enters history, inline popover does not. Related entry reachable above fold when present; Focus toggle hidden on narrow screens (`<=760px`) |
| D36 | Move only or change recommendations, then replace shared image | Record current events per object. First two leave content update date unchanged. Image replacement updates affected articles. Prefer tags for keywords |
| D37 | Test Index 15/16, Glossary 50/51, FAQ 15/16, Reference introduction and each section at 5 minutes, total 30 minutes and excesses | Permit exact limits. Block excess or require approved exception. Accumulate subsections. Avoid double counting Chinese in code. Use complex figure markers. Recheck changed parameters and manually review unknown languages |
| D38 | Three primary viewports, two themes, Chromium and WebKit main paths with a transient 24 px jump | Normal text at least 4.5:1. Measure muted text, overlap, transparency, disabled state, focus and figure text. Fail stationary axes above 1 CSS px peak. Visual approval remains separate |
| D39 | Fixed local environment with 1,000 and 10,000 synthetic articles and cold and warm caches | Record build, index, first screen, search and save. Warm search P95 300 ms and single save P95 500 ms trigger investigation. Explain and retest excesses. No capacity or release promise |
