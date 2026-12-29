import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  buildScopedSiteModel,
  calculateReadingSeconds,
  loadKnowledgeLibrary,
  renderMarkdownDocument,
  type ReadingUnitCounts,
} from "../content/index.js";
import {
  TEXT_VERSION,
  buildCitationTarget,
  type CanonicalBlock,
} from "../core/index.js";
import {
  computeRemainingSeconds,
  createMemoryStorage,
  createScopedStaticStore,
  filterAndSortReadLater,
  formatRemainingTimeLabel,
  mergeActiveReadingEvent,
  moveReadLaterItem,
  relocateReadingPoint,
  type ReadLaterCatalogEntry,
  type ReadingAnchorPoint,
} from "../reader/index.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m204-unit-"));

afterAll(() => {
  rmSync(WORK_ROOT, { recursive: true, force: true });
});

function makeAnchor(
  overrides: Partial<ReadingAnchorPoint> & {
    readonly articleId: string;
    readonly blockId: string;
    readonly blockOrder: number;
    readonly actionSequence: number;
  },
): ReadingAnchorPoint {
  return {
    contentVersion: "sha256:v1",
    textVersion: TEXT_VERSION,
    blockKind: "paragraph",
    headingPath: ["Section A"],
    headingAnchor: "section-a",
    codePointOffset: 0,
    viewportOffsetPx: 12,
    selectedSnippet: "Unique passage anchor",
    prefixContext: "Before ",
    suffixContext: " after",
    totalBlocks: 10,
    updatedAt: `2026-12-29T00:00:${String(overrides.actionSequence).padStart(2, "0")}Z`,
    ...overrides,
  };
}

describe("M2-04 unit & build integration invariants", () => {
  test("RT-09: remaining reading time matches exact 75 s formula, sub-minute label, and omits uncertain/uncalibrated states", () => {
    const counts: ReadingUnitCounts = {
      enWords: 110,
      frWords: 0,
      zhChars: 0,
      codeNonBlankLines: 15,
      displayMathCount: 0,
      ordinaryFigures: 1,
      complexFigures: 0,
    };
    const totalFromCounts = calculateReadingSeconds(counts, {
      enWordsPerMin: 220,
      frWordsPerMin: 220,
      zhCharsPerMin: 350,
      codeNonBlankLinesPerMin: 30,
      displayMathSeconds: 12,
      ordinaryFigureSeconds: 15,
      complexFigureSeconds: 30,
    });
    expect(totalFromCounts).toBe(75);

    const blocks = [
      {
        blockId: "blk-1",
        readSeconds: 60,
        totalCodePoints: 100,
        isPartialSplittable: true,
      },
      {
        blockId: "blk-2",
        readSeconds: 30,
        totalCodePoints: 40,
        isPartialSplittable: false,
      },
      {
        blockId: "blk-3",
        readSeconds: 15,
        totalCodePoints: 0,
        isPartialSplittable: false,
      },
    ];
    // 0.5 of blk-1 (30s) + blk-2 (30s) + blk-3 (15s) = 75s
    const rem75 = computeRemainingSeconds(
      blocks,
      { blockIndex: 0, codePointOffset: 50 },
      { isUncalibratedLanguage: false },
    );
    expect(rem75).toBe(75);
    expect(formatRemainingTimeLabel(rem75)).toBe("2 min left");

    // Below 60s returns "<1 min left"
    const rem45 = computeRemainingSeconds(
      blocks,
      { blockIndex: 1, codePointOffset: 0 },
      { isUncalibratedLanguage: false },
    );
    expect(rem45).toBe(45);
    expect(formatRemainingTimeLabel(rem45)).toBe("<1 min left");

    // Uncalibrated language or uncertain anchor strictly returns null (no "0 min")
    expect(
      computeRemainingSeconds(
        blocks,
        { blockIndex: 0, codePointOffset: 0 },
        { isUncalibratedLanguage: true },
      ),
    ).toBeNull();
    expect(
      computeRemainingSeconds(
        blocks,
        { blockIndex: 0, codePointOffset: 0, isUncertain: true },
        { isUncalibratedLanguage: false },
      ),
    ).toBeNull();
    expect(formatRemainingTimeLabel(null)).toBeNull();
  });

  test("RT-03: Read Later deduplicates, filters out-of-scope before totals/next, and restores manual order after sort/clear", () => {
    const quick: ReadLaterCatalogEntry = {
      articleId: "kb-exposure-quick",
      title: "Exposure quick note",
      route: "/a/kb-exposure-quick/",
      language: "en",
      categoryPath: "optics",
      categoryLabel: "Optics",
      readSeconds: 240,
      type: "concept",
      contentVersion: "sha256:q1",
      tags: [],
    };
    const guide: ReadLaterCatalogEntry = {
      articleId: "kb-lens-guide",
      title: "Lens guide",
      route: "/a/kb-lens-guide/",
      language: "en",
      categoryPath: "optics",
      categoryLabel: "Optics",
      readSeconds: 420,
      type: "guide",
      contentVersion: "sha256:g1",
      tags: [],
    };
    const catalog = new Map<string, ReadLaterCatalogEntry>([
      [quick.articleId, quick],
      [guide.articleId, guide],
    ]);

    const queueWithDupAndExcluded = [
      "kb-lens-guide",
      "kb-out-of-scope",
      "kb-exposure-quick",
      "kb-exposure-quick",
    ];
    const manual = filterAndSortReadLater(queueWithDupAndExcluded, catalog, {
      maxMinutes: null,
      sort: "manual",
    });
    expect(manual.excludedCount).toBe(1);
    expect(manual.totalVisibleCount).toBe(2);
    expect(manual.totalVisibleMinutes).toBe(11);
    expect(manual.nextEntry?.articleId).toBe("kb-lens-guide");

    const filtered5 = filterAndSortReadLater(queueWithDupAndExcluded, catalog, {
      maxMinutes: 5,
      sort: "manual",
    });
    expect(filtered5.totalVisibleCount).toBe(1);
    expect(filtered5.totalVisibleMinutes).toBe(4);
    expect(filtered5.nextEntry?.articleId).toBe("kb-exposure-quick");

    const sortedShortest = filterAndSortReadLater(
      queueWithDupAndExcluded,
      catalog,
      { maxMinutes: null, sort: "shortest" },
    );
    expect(sortedShortest.visibleEntries.map((e) => e.articleId)).toEqual([
      "kb-exposure-quick",
      "kb-lens-guide",
    ]);

    const cleared = filterAndSortReadLater(queueWithDupAndExcluded, catalog, {
      maxMinutes: null,
      sort: "manual",
    });
    expect(cleared.visibleEntries.map((e) => e.articleId)).toEqual([
      "kb-lens-guide",
      "kb-exposure-quick",
    ]);

    expect(moveReadLaterItem(["a", "b", "c", "a"], "c", 0)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  test("RT-02: Markdown citation escapes brackets under nested /docs/grove basePath, strips query/blk-*, and marks article-fallback", () => {
    const cited = buildCitationTarget({
      articleId: "kb-aperture",
      title: "Aperture [f-stop] guide",
      basePath: "/docs/grove",
      heading: "Light path",
      headingFragment: "light-path",
      quote: "Moving from f/4 to f/2.8 [approx.] doubles opening area.",
      verifiedFragments: ["light-path"],
    });
    expect(cited.url).toBe("/docs/grove/a/kb-aperture/#light-path");
    expect(cited.markdownCitation).toBe(
      "[Aperture \\[f-stop\\] guide — Light path](/docs/grove/a/kb-aperture/#light-path)\n\n> Moving from f/4 to f/2.8 \\[approx.\\] doubles opening area.",
    );
    expect(cited.fallbackLabel).toBeNull();

    const fallback = buildCitationTarget({
      articleId: "kb-aperture",
      title: "Aperture [f-stop] guide",
      basePath: "/docs/grove",
      headingFragment: "blk-temp-99?token=secret",
      verifiedFragments: ["light-path"],
    });
    expect(fallback.url).toBe("/docs/grove/a/kb-aperture/");
    expect(fallback.url).not.toContain("token");
    expect(fallback.url).not.toContain("blk-");
    expect(fallback.fallbackKind).toBe("article-fallback");
    expect(fallback.fallbackLabel).toBe(
      "Article fallback (section unavailable)",
    );
  });

  test("D08/D09/D10: preserves monotonic backtrack, remaps shifted passages, and marks deleted passages needs-relocation", () => {
    const at80 = makeAnchor({
      articleId: "kb-reloc",
      blockId: "blk-old-8",
      blockOrder: 8,
      actionSequence: 1,
      selectedSnippet: "Unique prism sentence 42",
    });
    const back30 = makeAnchor({
      articleId: "kb-reloc",
      blockId: "blk-old-3",
      blockOrder: 3,
      actionSequence: 2,
      selectedSnippet: "Early intro sentence 09",
    });
    const staleOutOfOrder = makeAnchor({
      articleId: "kb-reloc",
      blockId: "blk-old-5",
      blockOrder: 5,
      actionSequence: 1,
      selectedSnippet: "Stale passage",
    });

    let rec = mergeActiveReadingEvent(null, at80);
    rec = mergeActiveReadingEvent(rec, back30);
    rec = mergeActiveReadingEvent(rec, staleOutOfOrder);
    expect(rec.lastActivePoint.blockId).toBe("blk-old-3");
    expect(rec.farthestActivePoint.blockId).toBe("blk-old-8");

    const shiftedBlocks: CanonicalBlock[] = [
      ...Array.from({ length: 4 }, (_, i) => ({
        blockId: `blk-new-${String(i)}`,
        kind: "paragraph" as const,
        order: i,
        text: `Filler paragraph number ${String(i)}`,
      })),
      {
        blockId: "blk-new-4",
        kind: "paragraph",
        order: 4,
        text: "Before Unique prism sentence 42 after",
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        blockId: `blk-new-${String(i + 5)}`,
        kind: "paragraph" as const,
        order: i + 5,
        text: `Appended tail section ${String(i)}`,
      })),
    ];

    const remapped = relocateReadingPoint(at80, shiftedBlocks, "sha256:v2");
    expect(remapped.status).toBe("remapped");
    expect(remapped.blockId).toBe("blk-new-4");

    const deletedBlocks = shiftedBlocks.filter(
      (b) => b.blockId !== "blk-new-4",
    );
    const lost = relocateReadingPoint(at80, deletedBlocks, "sha256:v3");
    expect(lost.status).toBe("needs-relocation");
    expect(lost.blockId).toBeNull();
  });

  test("D21: random pool deduplicates translation groups and excludes home/category index pages", () => {
    const libDir = join(WORK_ROOT, "lib-d21");
    mkdirSync(join(libDir, "content", "topic"), { recursive: true });
    mkdirSync(join(libDir, "records"), { recursive: true });
    writeFileSync(
      join(libDir, "knowledge.config.json"),
      readFileSync(join(LIB_ALPHA, "knowledge.config.json"), "utf8").replace(
        "lib-alpha",
        "lib-d21",
      ),
    );
    writeFileSync(
      join(libDir, "content", "index.md"),
      "---\nid: kb-home-index\ntitle: Library\nlanguage: en\ntype: index\nsummary: Synthetic root library index.\n---\n\n# Library\n",
    );
    writeFileSync(
      join(libDir, "content", "topic", "index.md"),
      "---\nid: kb-topic-index\ntitle: Topic\nlanguage: en\ntype: index\nsummary: Synthetic topic category index.\n---\n\n# Topic\n",
    );
    for (const lang of ["en", "zh", "fr"]) {
      writeFileSync(
        join(libDir, "content", "topic", `wave-${lang}.md`),
        `---\nid: kb-wave-${lang}\ntitle: Wave ${lang}\nlanguage: ${lang}\ntype: concept\nsummary: Wave summary ${lang}\ntranslationGroupId: tg-wave\ntranslationPrimary: ${lang === "en" ? "true" : "false"}\n---\n\n# Wave ${lang}\n\nWave body text in ${lang}.\n`,
      );
    }
    writeFileSync(
      join(libDir, "content", "topic", "solo.md"),
      "---\nid: kb-solo\ntitle: Solo topic\nlanguage: en\ntype: concept\nsummary: Standalone note.\n---\n\n# Solo topic\n\nStandalone body.\n",
    );
    writeFileSync(
      join(libDir, "records", "translations.json"),
      JSON.stringify({
        schemaVersion: 1,
        libraryId: "lib-d21",
        groups: [
          {
            groupId: "tg-wave",
            categoryPath: "topic",
            primaryArticleId: "kb-wave-en",
            members: [
              {
                articleId: "kb-wave-en",
                language: "en",
                isPrimary: true,
                lastReviewedSourceVersion:
                  "sha256:0000000000000000000000000000000000000000000000000000000000000000",
              },
              {
                articleId: "kb-wave-zh",
                language: "zh",
                isPrimary: false,
                lastReviewedSourceVersion:
                  "sha256:0000000000000000000000000000000000000000000000000000000000000000",
              },
              {
                articleId: "kb-wave-fr",
                language: "fr",
                isPrimary: false,
                lastReviewedSourceVersion:
                  "sha256:0000000000000000000000000000000000000000000000000000000000000000",
              },
            ],
          },
        ],
      }),
    );

    const library = loadKnowledgeLibrary(libDir);
    const model = buildScopedSiteModel(library, { mode: "full", basePath: "" });
    // 3 translations collapsed into 1 topic + 1 standalone = 2 random pool entries (excluding root & category index)
    const nonIndexArticles = model.articles.filter((a) => a.type !== "index");
    expect(nonIndexArticles).toHaveLength(4);
    expect(model.tree.randomPoolIds).toHaveLength(2);
    expect(model.tree.randomPoolIds).toContain("kb-wave-en");
    expect(model.tree.randomPoolIds).toContain("kb-solo");
  });

  test("D34: caps Recent at 100 foreground displays while preserving Favorites, reading state, and partition isolation", () => {
    const sharedStorage = createMemoryStorage();
    const storeA = createScopedStaticStore(
      { libraryId: "lib-a", scopeId: "full", mode: "static" },
      sharedStorage,
    );
    const storeReduced = createScopedStaticStore(
      { libraryId: "lib-a", scopeId: "reduced", mode: "static" },
      sharedStorage,
    );

    storeA.setFavorite("kb-001", true, "2026-12-29T00:00:00Z");
    storeA.writeReadLater(["kb-001", "kb-002"]);
    for (let i = 1; i <= 101; i++) {
      storeA.recordForegroundDisplay(
        `kb-${String(i).padStart(3, "0")}`,
        `2026-12-29T01:00:${String(i % 60).padStart(2, "0")}Z`,
      );
    }

    const recent = storeA.readRecent();
    expect(recent).toHaveLength(100);
    expect(recent[0]?.articleId).toBe("kb-101");
    expect(recent.some((r) => r.articleId === "kb-001")).toBe(false);
    expect(storeA.isFavorite("kb-001")).toBe(true);
    expect(storeA.readReadLater()).toEqual(["kb-001", "kb-002"]);
    expect(storeReduced.readRecent()).toEqual([]);
    expect(storeReduced.readFavorites()).toEqual([]);
  });

  test("renderMarkdownDocument emits data-read-seconds, heading actions, and preview target without breaking contentVersion", async () => {
    const rendered = renderMarkdownDocument(
      "## Overview\n\nRead [Exposure](exposure-quick.md) carefully.\n\n![Diagram](assets/d.svg)\n\n*Caption note.*\n",
      {
        title: "Sample tools note",
        language: "en",
        sourceRelativePath: "content/optics/sample.md",
        complexFigures: [],
        readingParameters: {
          version: 1,
          enWordsPerMin: 220,
          frWordsPerMin: 220,
          zhCharsPerMin: 350,
          codeNonBlankLinesPerMin: 30,
          displayMathSeconds: 12,
          ordinaryFigureSeconds: 15,
          complexFigureSeconds: 30,
        },
        resolveHref: (href: string) =>
          href === "exposure-quick.md"
            ? {
                href: "/a/kb-exposure-quick/#intro",
                isExternal: false,
                articleId: "kb-exposure-quick",
                fragment: "intro",
              }
            : { href, isExternal: false },
        resolveAsset: (src: string) => ({ src }),
      },
    );
    expect(rendered.html).toContain(
      'data-grove-preview-target="kb-exposure-quick"',
    );
    expect(rendered.html).toContain('data-grove-preview-fragment="intro"');
    expect(rendered.html).toContain('data-grove-copy-link="section"');
    expect(rendered.html).toContain('data-grove-copy-citation="section"');
    expect(rendered.html).toMatch(
      /data-block-id="[^"]+"[^>]*data-read-seconds="/,
    );

    // Full build integration check emits retired catalog and random groups JSON.
    const libCopy = join(WORK_ROOT, "lib-build-check");
    const outDir = join(WORK_ROOT, "out-build-check");
    cpSync(LIB_ALPHA, libCopy, { recursive: true });
    await buildStaticSite({
      libraryDir: libCopy,
      outDir,
      basePath: "/docs/grove",
      mode: "full",
    });
    const favHtml = readFileSync(
      join(outDir, "favorites", "index.html"),
      "utf8",
    );
    expect(favHtml).toContain('id="grove-retired-catalog"');
    expect(favHtml).toContain('id="grove-random-groups"');
    expect(favHtml).toContain('id="grove-reading-settings-panel"');
    expect(favHtml).toContain('id="grove-image-viewer"');
    expect(favHtml).toContain('id="grove-page-preview"');
    expect(existsSync(join(outDir, "a", "kb-aperture", "index.html"))).toBe(
      true,
    );
  });
});
