# Grove changelog

## Unreleased

### Reader design

- Specify ten static-compatible reading tools and two private note views for the first release. Extend existing acceptance cases and phase evidence, and schedule two later batches without starting implementation.

### Development

- Complete M1-04 (approval `m1-baseline-20261229-v1`, run `m1-04-20261229-v1`): add `tests/m1-04-visual-candidates.browser.test.ts` capturing 66 Chromium (`161.0.8219.4`) and WebKit (`27.2`) screenshots across 5 synthetic builds, core viewports, breakpoint edges (`320`, `759/760/761`, `1099/1100/1101`), `200%` zoom, light/dark themes, Search overlay, mobile drawer, 250ms delayed image, and Continue reading landing frames; 32/32 motion traces passed (`0 CSS px` peak/final, `<=50 ms` gap after one transient initial WebKit overlay spike), min contrast `6.42:1`, `0 px` overflow, and `0` `/api/`, `/notes/`, or external requests. Fixed 3 defects found during visual inspection (drawer tree footer overlap, 320px inline Related Topics wrapping, duplicate category heading). User confirmed baseline (`visual-baselines/m1-static/`); close M1 and mark `M2-01` `READY` (`V03` mobile software keyboard remains `Blocked`).
- Complete M1-03 (approval `m1-baseline-20261229-v1`): add pure browser-safe `reader/reading-state.ts` (monotonic `actionSequence`, `viewportOffsetPx` tie-breaker, D09 `lastActivePoint`/`farthestActivePoint` separation, D10 `relocateSelectionAnchor` remap and `needs-relocation`), `reader/history.ts` (per-visit `visitId` snapshot store capped at 100), and `reader/navigation.ts` (intent resolution and D25 `sectionMappings`); wire single positioning owner, pre-`ClientRouter` `popstate` hook in `reader/bootstrap.ts`, active-gesture tracking, Home Continue reading & Overview Farthest hydration, `ResizeObserver` + capture-phase image `load` anchor pinning, and abortable generation-checked shard preview loading into `reader/client.ts`; add `tests/m1-03-navigation-state.test.ts` (6/6) and `tests/m1-03-navigation.browser.test.ts` (4/4 in Chromium & WebKit).
- Complete M1-02 (approval `m1-baseline-20261229-v1`): add minimal static `grove build` CLI (`build/`, `cli/`), Astro 7 static shared reading shell (`reader/`, `build/astro/`) with `<ClientRouter />`, `transition:animate="none"`, `transition:persist` header/sidebar, `#viewport` sole scroll container, `.grove-tree-scroll` independent scroller, all 9 static routes (Home, Category, Article, Favorites, Recent, Read Later, Changelog, Overview, 404 — zero `/notes/` or personal code), light/dark themes, responsive breakpoints, atomic swap with rollback, output hygiene verification, `tests/m1-02-build-and-shell.test.ts` (3/3), and `tests/m1-02-shell.browser.test.ts` (4/4 in Chromium & WebKit).
- Complete M1-01: add zero-dependency `core/site-model.ts` and `core/targets.ts` (scope-aware page models, 256-bucket SHA-256 discovery shards, D18/D20 group selection, RT-02 citation escaping/fallback), `content/` module (Zod v4 schemas, single unified/remark/rehype/sanitize AST pipeline with `data-grove-ignore` Unicode coordinates and intrinsic SVG/PNG dimensions, realpath-contained loader, `layoutDigest` for move-only `buildId` invalidation), pinned M1 dependencies (`astro@7.5.3`, `@astrojs/markdown-remark@7.4.0`, `zod@4.6.7`, unified/remark/rehype, `yaml`), and `tests/m1-01-site-model.test.ts` (19/19 files / 133/133 tests on Node v26.13.1 and v24.24.0).
- Complete M0-10: record M0 feasibility review, selected strategies (ADR 0002/0003/0004), measured 1k/10k benchmarks, open gaps and rollback notes; close M0 and mark M1-01 READY awaiting explicit authorization.
- Complete M0-09: add deterministic 1,000/10,000 synthetic load generator, strict D39 validator, `pnpm probe:scale`, ADR 0003 256-bucket `previews/` and `block-map/` sharding with clean-vs-incremental parity (10,515 files, 0 mismatches), and explicit probe caveats; document M0 test suites in `tests/AGENTS.md`.
- Complete M0-08: add Playwright Chromium and WebKit frame-by-frame motion harness in `tests/motion-harness/` enforcing `<= 1 CSS px` peak displacement, `MISSING_FRAME` continuity and `50 ms` gap detection (verified via injected 24 px jump-and-return and real ~120 ms long-task drops), and serialize `test:browser` with `--no-file-parallelism`.
- Complete M0-07: add program-only Agent Keep Out protection simulation in `tests/privacy-sim/` with isolated temp copies, code-unit sorting, temporary `GIT_INDEX_FILE` staging preservation, and zero-leak audits across all seven forbidden channels (12/12 passed).
- Complete M0-06: verify D23 filter intersections, alias filtering, zero-result offer-clear semantics, `page.route` delayed stale A->B discard through `rankSearchResults`, cross-library isolation, HTTP 500 index-failure fallback with real nav and DOM `TreeWalker` local Find, pre-UI IME smoke check, and nested-`basePath` target landing.
- Complete M0-05: pin `pagefind@1.6.0`, add data-driven F03 v1.0.1 search evaluation comparing unified `forceLanguage: "zh"` vs parallel per-language indexes (22/22 passed for both, auto-split control failed from `<html lang="en">`), separate index-data vs runtime bytes, and record ADR 0004.
- Clarify M0-01 `f03-search-and-navigation.json` to `expectationSetVersion: 1.0.1`: align `d15-*` expectations with `docs/09` `rankingContract` by splitting `expectedRequiredTargets` and `expectedOrderedTopHits` (user-authorized resolution of independent M0-05 review finding B1).
- Complete M0-04: add zero-dependency `core/` module (errors, pure-TS FIPS 180-4 SHA-256 and canonical JSON with code-unit ordering, entity identity, NFC POSIX paths, routes, scope/build IDs, `contentVersion` vs `metaVersion` vs `resourceVersion`, Unicode code-point coordinates, `data-grove-ignore` DOM mapping, indivisible block anchors, overlapping highlight segments and contextual relocation with `Detached` fallback), `core/AGENTS.md`, dual TS config inclusion and `tests/core-contracts/`.
- Complete M0-03: add deterministic generator `tests/fixtures/generate-libraries.ts` producing 59 reproducible synthetic files across dual libraries (`lib-alpha`, `lib-beta`) with distinct `libraryId`, overlapping `articleId`s (`kb-aperture`, `kb-bayes-mixed`), multilingual translations, mixed paragraphs, missing assets, out-of-scope controls, synthetic personal stores and SHA-256 manifest, verified against frozen M0-02 schemas and negative controls.
- Complete M0-02: reproduce locked install and checks on Node v26.13.1 and v24.24.0 (`pnpm 11.25.0`), record ADR 0002 (single-package layout and enforced module boundaries) and ADR 0003 (Astro `ClientRouter`, `#viewport` scrolling and sharded static discovery payloads), freeze 12 Draft 2020-12 schemas and validators under `tests/schemas/`, split Node and browser TypeScript configs, add AST import boundary checks in `tooling/boundaries.ts` and prove wrong-expectation failure.
- Complete M0-01: freeze synthetic expectation sets v1.0.0 under `tests/expectations/` covering F01/F02/F03/F06, D15–D25, D30, D34, D36–D39, all twelve mandatory first-release reader checks (RT-01–RT-12) and negative controls, add `tests/AGENTS.md` and wire `tests/expectations/` into `pnpm verify`.
- Align pre-development contracts across specifications 02–04, 08, 10 and 13: specify directory-based articles, member-only missing categories, complete built-in directory-index routes, the restricted `grove notes` subcommand family, Personal Mode fixed-port binding, cookie/CSRF session handshake, SSE lifecycle events, cross-process `$GROVE_HOME/locks/` serialization, UTC archive years, `contentVersion` versus `metaVersion`, device-stored change sequences, `data-grove-ignore` coordinate exclusion, `grove check --scope` index reading, SVG/raster metadata scan scope, sharded static discovery payloads, reading-budget edge cases and real mobile device/simulator `V03` keyboard verification.
- Add M0 architecture/feasibility gates (navigation and data-sharding ADR, frozen schemas, early 10,000-article build/incremental probe, accent-reranking and sub-result checks), align `coverage.md` (`V02`, `V05` Personal Mode retests; `V07` `M2-01` partial check), sync `03` module list and glossary, note `@types/node` Node 24 caveat, integrate `prototypes/` into `pnpm verify` and add a `format` script.

- Upgrade CI workflow checkout and Node setup actions to v7 for SHA-256 repository and Node 24 runner support.

- Align the offline preview with the six note categories, shared editor, highlights, outcomes and recovery flows. Add reader tools and document the remaining simulation limits.

- Add an offline Grove tab icon and replace browser selects throughout the preview with keyboard-accessible custom dropdowns.

- Add session-only selection notes to the preview, including cross-paragraph excerpts and overlapping marks. Move scrolling below the full-width reader header and check both empty and occupied scrollbar tracks.

- Add reader and library icons, six fictional inline annotations, mobile note sheets and links from Notes to quoted passages in the preview.

- Stabilize preview scrollbars, theme changes and reading position during reflow. Add a local browser regression check and a preview agent guide.

- Add a long Chinese essay to the interactive preview with section navigation and language-specific typography.

- Add a standalone interactive reader design preview with synthetic articles and offline illustrations. Document its location in the repository guide.

- Add scoped agent instructions, context routes, a project map, glossary, verified lessons and a public memory policy.
- Separate development and future engine workflows. Add debugging and handoff skills with repository-local discovery links.
- Verify active task summaries, scoped instructions, skill registration, public references and documented command availability.

- Map 59 acceptance cases to scoped checks, full verification and release regression. Separate independent M1 work from visual approval.
- Validate task records, phase status, prerequisites, approval references and case IDs. Add negative controls for missing evidence, unknown cases and missing tasks.
- Assign CLI and module setup work. Define interruption handling, defect tracking, dependency updates and release checks on both supported tooling runtimes.

- Add a locked contributor toolchain, repository checks and a read-only CI verification workflow.
- Define engine development and review practices, module boundaries, decision records and [phase tasks](plans/README.md).
- Translate the engine guide, specifications 01–13 and UI verification workflow into English. Preserve multilingual acceptance inputs. No product implementation is included.

### Design

- Define the boundaries between the rendering engine, knowledge library, and personal data.
- Specify Markdown authoring, source retention, translations, multilingual search, and reading positions.
- Document private annotations, recovery after interrupted writes, and approval of partial exports.
- Map 28 design review findings to [implementation phases](docs/12-implementation-roadmap.md) and [acceptance scenarios](docs/13-acceptance-criteria.md).
- Keep UI verification in the engine and content maintenance workflows in the separate library repository.

These entries describe specifications. Implementation and runtime verification are pending.
