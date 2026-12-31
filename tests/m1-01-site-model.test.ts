import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  GroveError,
  buildCitationTarget,
  getShardBucket,
  resolveGroupEntryArticleId,
  sliceByCodePoints,
  validateDiscoveryEnvelope,
  type TreeVersionEntry,
} from "../core/index.js";
import {
  HISTORY_OMITTED_MESSAGE,
  buildScopedSiteModel,
  loadKnowledgeLibrary,
  parseImageDimensions,
  splitFrontmatter,
} from "../content/index.js";

const FIXTURES_DIR = resolve("tests/fixtures/libraries");
const LIB_ALPHA = join(FIXTURES_DIR, "lib-alpha");
const LIB_BETA = join(FIXTURES_DIR, "lib-beta");
const RT_FIXTURE = JSON.parse(
  readFileSync("tests/expectations/reader-tools-12.json", "utf8"),
) as {
  readonly tools: readonly {
    readonly id: string;
    readonly basePath?: string;
    readonly sample?: {
      readonly articleId: string;
      readonly title: string;
      readonly heading: string;
      readonly headingFragment: string;
      readonly quote: string;
    };
    readonly expected?: {
      readonly articleUrl?: string;
      readonly sectionUrl?: string;
      readonly markdownCitation?: string;
    };
  }[];
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeMinimalLibrary(
  dir: string,
  opts: {
    readonly libraryId?: string;
    readonly name?: string;
    readonly extraConfig?: Record<string, unknown>;
    readonly files?: Record<string, string>;
  } = {},
): string {
  mkdirSync(join(dir, "content"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        articleFormatVersion: 1,
        libraryId: opts.libraryId ?? "lib-temp",
        name: opts.name ?? "Library",
        readingParameters: {
          version: 1,
          zhCharsPerMin: 350,
          enWordsPerMin: 220,
          frWordsPerMin: 220,
          codeNonBlankLinesPerMin: 30,
          displayMathSeconds: 12,
          ordinaryFigureSeconds: 15,
          complexFigureSeconds: 30,
        },
        ...(opts.extraConfig ?? {}),
      },
      null,
      2,
    ),
  );
  for (const [rel, body] of Object.entries(opts.files ?? {})) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M1-01 scope-aware page models, sharding, coordinates, and targets", () => {
  test("builds full lib-alpha with sharded discovery payloads, coordinates, and D21/D22 rules", () => {
    const lib = loadKnowledgeLibrary(LIB_ALPHA);
    const site = buildScopedSiteModel(lib, { mode: "full" });

    expect(site.config.libraryId).toBe("lib-alpha");
    expect(site.config.name).toBe("Library");
    expect(site.home.feature?.articleId).toBe("kb-home");
    expect(site.home.isEmptyLibrary).toBe(false);
    expect(site.lists.map((l) => l.route)).toEqual([
      "/favorites/",
      "/recent/",
      "/read-later/",
      "/changelog/",
      "/overview/",
    ]);
    // Ensure zero personal routes appear anywhere in lists.
    expect(site.lists.some((l) => l.route.includes("notes"))).toBe(false);

    // Non-index articles excluded from drafts/drop-off/archive/sharing.
    const articleIds = site.articles.map((a) => a.articleId);
    expect(articleIds).toContain("kb-aperture");
    expect(articleIds).toContain("kb-lens-guide");
    expect(articleIds).toContain("kb-depth-zh");
    expect(articleIds).toContain("kb-depth-en");
    expect(articleIds).toContain("kb-depth-fr");
    expect(articleIds).not.toContain("kb-draft-missing-img");
    expect(articleIds).not.toContain("kb-draft-overlong");
    expect(articleIds).not.toContain("kb-retired-01");

    // Member-only category folder `field-notes` has null index ID & route (D22).
    const fieldNotes = site.tree.categories.find(
      (c) => c.categoryPath === "field-notes",
    );
    expect(fieldNotes).toBeDefined();
    expect(fieldNotes?.categoryIndexId).toBeNull();
    expect(fieldNotes?.categoryRoute).toBeNull();

    // Translation group counts collapse tg-dof (3 versions = 1 topic) and tg-bayes (3 versions = 1 topic).
    const dofCount = site.articles.filter(
      (a) => a.translationGroupId === "tg-dof",
    ).length;
    expect(dofCount).toBe(3);
    const bayesCount = site.articles.filter(
      (a) => a.translationGroupId === "tg-bayes",
    ).length;
    expect(bayesCount).toBe(3);
    expect(site.tree.topicCount).toBe(site.tree.versionCount - 4);
    expect(site.tree.randomPoolIds).toHaveLength(site.tree.topicCount);
    // Home feature and category indexes excluded from random pool.
    expect(site.tree.randomPoolIds).not.toContain("kb-home");
    expect(site.tree.randomPoolIds).not.toContain("kb-cat-optics");
    expect(site.tree.randomPoolIds).not.toContain("kb-cat-probability");

    // 256-bucket SHA-256 preview and block-map shards with envelope validation.
    const apertureBucket = getShardBucket("kb-aperture");
    const previewShard = site.previewShards[apertureBucket];
    expect(previewShard).toBeDefined();
    expect(
      validateDiscoveryEnvelope(previewShard, {
        libraryId: "lib-alpha",
        scopeId: site.scope.scopeId,
        buildId: site.buildId,
      }),
    ).toBe(true);
    expect(
      validateDiscoveryEnvelope(previewShard, {
        libraryId: "lib-beta",
        scopeId: site.scope.scopeId,
        buildId: site.buildId,
      }),
    ).toBe(false);
    expect(
      validateDiscoveryEnvelope(previewShard, {
        libraryId: "lib-alpha",
        scopeId: site.scope.scopeId,
        buildId: "build-stale",
      }),
    ).toBe(false);
    expect(
      previewShard?.entries["kb-aperture"]?.sections.length,
    ).toBeGreaterThan(0);

    // Intrinsic SVG dimensions reserved on rendered <img> tags.
    const aperture = site.articles.find((a) => a.articleId === "kb-aperture")!;
    expect(aperture.html).toContain('width="320"');
    expect(aperture.html).toContain('height="120"');
    expect(aperture.html).toContain("aspect-ratio: 320 / 120");
    expect(aperture.html).toContain('data-grove-ignore="true"');
    expect(
      aperture.backlinks.some((b) => b.articleId === "kb-lens-guide"),
    ).toBe(false);
    expect(
      aperture.backlinks.some((b) => b.articleId === "kb-cat-optics"),
    ).toBe(false);
    const exposureQuick = site.articles.find(
      (a) => a.articleId === "kb-exposure-quick",
    )!;
    expect(
      exposureQuick.backlinks.some((b) => b.articleId === "kb-aperture"),
    ).toBe(true);
    expect(
      aperture.relatedTopics.some((r) => r.articleId === "kb-depth-en"),
    ).toBe(true);

    // Shared Unicode coordinates preserve surrogate pairs & NFD combining marks verbatim.
    const depthZh = site.articles.find((a) => a.articleId === "kb-depth-zh")!;
    const coordBlock = depthZh.blocks.find((b) => b.text.includes("甲😀乙"));
    expect(coordBlock).toBeDefined();
    const idx = coordBlock!.text.indexOf("甲😀乙");
    const sample = coordBlock!.text.slice(idx, idx + 4); // UTF-16 length 4
    expect(sliceByCodePoints(sample, 2, 3)).toBe("乙");
    expect(coordBlock!.text).toContain("e\u0301cole");
    expect(coordBlock!.text).toContain("école");
  });

  test("falls back to Category Guide when content/index.md is absent (lib-beta, D22)", () => {
    const lib = loadKnowledgeLibrary(LIB_BETA);
    const site = buildScopedSiteModel(lib, { mode: "full" });

    expect(site.home.feature).toBeNull();
    expect(site.home.isEmptyLibrary).toBe(false);
    expect(site.home.categoryGuide.length).toBe(1);
    expect(site.home.categoryGuide[0]?.categoryPath).toBe("acoustics");
    expect(site.home.categoryGuide[0]?.categoryIndexId).toBeNull();
    expect(site.home.categoryGuide[0]?.categoryRoute).toBeNull();
    expect(site.tree.randomPoolIds.length).toBeGreaterThan(0);
  });

  test("handles empty library cleanly with disabled random pool (D22)", () => {
    const dir = writeMinimalLibrary(makeTempDir("grove-empty-"));
    const lib = loadKnowledgeLibrary(dir);
    const site = buildScopedSiteModel(lib, { mode: "full" });

    expect(site.home.feature).toBeNull();
    expect(site.home.isEmptyLibrary).toBe(true);
    expect(site.home.hasArticles).toBe(false);
    expect(site.home.randomPoolIds).toEqual([]);
    expect(site.tree.randomPoolIds).toEqual([]);
    expect(site.tree.topicCount).toBe(0);
    expect(site.tree.versionCount).toBe(0);
    expect(site.manifest.assets.previewBuckets).toEqual([]);
    expect(site.manifest.assets.blockMapBuckets).toEqual([]);
  });

  test("enforces selected and category isolation with nested basePath and D18/D20 rules", () => {
    const lib = loadKnowledgeLibrary(LIB_ALPHA);
    const selected = buildScopedSiteModel(lib, {
      mode: "selected",
      memberArticleIds: ["kb-depth-en"],
      basePath: "/docs/grove",
    });

    expect(selected.scope.basePath).toBe("/docs/grove");
    expect(selected.home.route).toBe("/docs/grove/");
    expect(selected.articles).toHaveLength(1);
    const art = selected.articles[0]!;
    expect(art.articleId).toBe("kb-depth-en");
    expect(art.route).toBe("/docs/grove/a/kb-depth-en/");
    expect(art.showLanguageSwitcher).toBe(false);
    expect(art.categoryIndexId).toBeNull();
    expect(art.categoryRoute).toBeNull();
    expect(art.historyOmittedReason).toBe(HISTORY_OMITTED_MESSAGE);
    expect(selected.manifest.assets.tree).toMatch(
      /^\/docs\/grove\/_grove\/tree\.[0-9a-f]{12}\.json$/,
    );

    // Ensure zero out-of-scope titles, IDs, or sentinels appear in discovery shards.
    const serialized = JSON.stringify({
      tree: selected.tree,
      aliases: selected.aliases,
      previews: selected.previewShards,
      blockMaps: selected.blockMapShards,
      home: selected.home,
    });
    expect(serialized).not.toContain("kb-depth-zh");
    expect(serialized).not.toContain("kb-depth-fr");
    expect(serialized).not.toContain("kb-cat-optics");
    expect(serialized).not.toContain("kb-secret-partner");
    expect(serialized).not.toContain("BorealisSentinelTerm");
    expect(serialized).not.toContain("Profondeur de champ");

    // Category scope selects only physical subtree (optics).
    const catScope = buildScopedSiteModel(lib, {
      mode: "category",
      roots: ["optics"],
    });
    expect(catScope.articles.every((a) => a.categoryPath === "optics")).toBe(
      true,
    );
    expect(
      catScope.articles.some((a) => a.articleId === "kb-bayes-mixed"),
    ).toBe(false);
    expect(catScope.home.feature).toBeNull();

    // D18/D20 group selection priority.
    const group: TreeVersionEntry[] = [
      {
        articleId: "kb-bayes-zh",
        title: "ZH",
        language: "zh",
        isPrimary: true,
        route: "/a/kb-bayes-zh/",
        type: "concept",
        readSeconds: 60,
      },
      {
        articleId: "kb-bayes-fr",
        title: "FR",
        language: "fr",
        isPrimary: false,
        route: "/a/kb-bayes-fr/",
        type: "concept",
        readSeconds: 60,
      },
      {
        articleId: "kb-bayes-en",
        title: "EN",
        language: "en",
        isPrimary: false,
        route: "/a/kb-bayes-en/",
        type: "concept",
        readSeconds: 60,
      },
    ];
    expect(resolveGroupEntryArticleId(group, "kb-bayes-fr")).toBe(
      "kb-bayes-fr",
    );
    expect(resolveGroupEntryArticleId(group, null)).toBe("kb-bayes-zh");
    expect(resolveGroupEntryArticleId(group.slice(1), null)).toBe(
      "kb-bayes-en",
    );
  });

  test("preserves articleId, route, and contentVersion on move-only copy (F01)", () => {
    const copyDir = makeTempDir("grove-move-");
    cpSync(LIB_ALPHA, copyDir, { recursive: true });
    const beforeSite = buildScopedSiteModel(loadKnowledgeLibrary(copyDir));
    const beforeArt = beforeSite.articles.find(
      (a) => a.articleId === "kb-shared-title-prob",
    )!;

    const targetDir = join(copyDir, "content", "moved-cat");
    mkdirSync(targetDir, { recursive: true });
    const originalMd = readFileSync(
      join(copyDir, "content", "probability", "shared-title.md"),
      "utf8",
    );
    rmSync(join(copyDir, "content", "probability", "shared-title.md"));
    writeFileSync(join(targetDir, "shared-title.md"), originalMd);
    const probIndexPath = join(copyDir, "content", "probability", "index.md");
    writeFileSync(
      probIndexPath,
      readFileSync(probIndexPath, "utf8").replace(
        "(shared-title.md)",
        "(../moved-cat/shared-title.md)",
      ),
    );

    const afterSite = buildScopedSiteModel(loadKnowledgeLibrary(copyDir));
    const afterArt = afterSite.articles.find(
      (a) => a.articleId === "kb-shared-title-prob",
    )!;

    expect(afterArt.articleId).toBe(beforeArt.articleId);
    expect(afterArt.route).toBe(beforeArt.route);
    expect(afterArt.contentVersion).toBe(beforeArt.contentVersion);
    expect(afterArt.metaVersion).toBe(beforeArt.metaVersion);
    expect(afterArt.categoryPath).toBe("moved-cat");
    expect(afterSite.buildId).not.toBe(beforeSite.buildId);
  });

  test("matches frozen RT-02 citation escaping and removed-fragment fallback", () => {
    const rt02 = RT_FIXTURE.tools.find((t) => t.id === "RT-02")!;
    const sample = rt02.sample!;
    const exact = buildCitationTarget({
      articleId: sample.articleId,
      title: sample.title,
      basePath: rt02.basePath ?? "/",
      heading: sample.heading,
      headingFragment: sample.headingFragment,
      verifiedFragments: [sample.headingFragment],
      quote: sample.quote,
    });
    expect(exact.articleUrl).toBe(rt02.expected?.articleUrl);
    expect(exact.url).toBe(rt02.expected?.sectionUrl);
    expect(exact.fallbackKind).toBe("exact");
    expect(exact.markdownCitation).toBe(rt02.expected?.markdownCitation);

    const fallback = buildCitationTarget({
      articleId: sample.articleId,
      title: sample.title,
      basePath: rt02.basePath ?? "/",
      heading: sample.heading,
      headingFragment: "removed-heading",
      verifiedFragments: [sample.headingFragment],
    });
    expect(fallback.url).toBe(rt02.expected?.articleUrl);
    expect(fallback.fallbackKind).toBe("article-fallback");
    expect(fallback.fallbackLabel).toBeTruthy();

    // Temporary block IDs are rejected as citation fragments.
    const blkFallback = buildCitationTarget({
      articleId: sample.articleId,
      title: sample.title,
      basePath: rt02.basePath ?? "/",
      headingFragment: "blk-0003",
      verifiedFragments: ["blk-0003", "light-path"],
    });
    expect(blkFallback.url).toBe(rt02.expected?.articleUrl);
    expect(blkFallback.fallbackKind).toBe("article-fallback");
  });

  test("rejects invalid configs, duplicates, malformed aliases, escapes, and unsafe markup", () => {
    // 1. basePath forbidden in knowledge.config.json
    const badCfg = writeMinimalLibrary(makeTempDir("grove-bad-cfg-"), {
      extraConfig: { basePath: "/docs" },
    });
    expect(() => loadKnowledgeLibrary(badCfg)).toThrow(GroveError);

    // 2. Malformed/duplicate aliases
    const badAliases = writeMinimalLibrary(makeTempDir("grove-bad-alias-"), {
      files: {
        "content/a.md": [
          "---",
          "id: kb-a",
          "title: A",
          "language: en",
          "type: concept",
          "summary: Test aliases.",
          "aliases: [DOF, dof]",
          "---",
          "## Section",
          "Body text.",
        ].join("\n"),
      },
    });
    expect(() => loadKnowledgeLibrary(badAliases)).toThrow(GroveError);

    // 3. Duplicate article ID
    const dupId = writeMinimalLibrary(makeTempDir("grove-dup-id-"), {
      files: {
        "content/a.md":
          "---\nid: kb-dup\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nBody A.",
        "content/b.md":
          "---\nid: kb-dup\ntitle: B\nlanguage: en\ntype: concept\nsummary: B\n---\nBody B.",
      },
    });
    expect(() => loadKnowledgeLibrary(dupId)).toThrow(GroveError);

    // 4. Cross-category translation group
    const badGroup = writeMinimalLibrary(makeTempDir("grove-bad-group-"), {
      files: {
        "content/cat-a/one.md":
          "---\nid: kb-one\ntitle: One\nlanguage: en\ntype: concept\nsummary: One\ntranslationGroupId: tg-x\ntranslationPrimary: true\n---\nBody.",
        "content/cat-b/two.md":
          "---\nid: kb-two\ntitle: Two\nlanguage: fr\ntype: concept\nsummary: Two\ntranslationGroupId: tg-x\ntranslationPrimary: false\n---\nCorps.",
      },
    });
    expect(() => loadKnowledgeLibrary(badGroup)).toThrow(GroveError);

    // 5. Missing image asset
    const missingImg = writeMinimalLibrary(makeTempDir("grove-miss-img-"), {
      files: {
        "content/a.md":
          "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\n![Missing](assets/nope.png)",
      },
    });
    expect(() =>
      buildScopedSiteModel(loadKnowledgeLibrary(missingImg)),
    ).toThrow(GroveError);

    // 6. Unsafe <script> tag
    const unsafeHtml = writeMinimalLibrary(makeTempDir("grove-xss-"), {
      files: {
        "content/a.md":
          "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\n<script>alert(1)</script>",
      },
    });
    expect(() =>
      buildScopedSiteModel(loadKnowledgeLibrary(unsafeHtml)),
    ).toThrow(GroveError);

    // 7. External symlink escaping library root
    const outsideDir = makeTempDir("grove-outside-");
    writeFileSync(join(outsideDir, "secret.md"), "secret");
    const symLib = writeMinimalLibrary(makeTempDir("grove-symlink-"));
    symlinkSync(
      join(outsideDir, "secret.md"),
      join(symLib, "content", "escape.md"),
    );
    expect(() => loadKnowledgeLibrary(symLib)).toThrow(GroveError);
  });

  test("parses JPEG/WebP/GIF dimensions, rejects internal directory symlink cycles, and accepts EOF frontmatter", () => {
    // 1. GIF89a 320x240
    const gif = Buffer.alloc(10);
    gif.write("GIF89a", 0, "ascii");
    gif.writeUInt16LE(320, 6);
    gif.writeUInt16LE(240, 8);
    expect(parseImageDimensions(gif, "diagram.gif")).toEqual({
      width: 320,
      height: 240,
    });

    // 2. JPEG SOF0 (640x480) and SOF2 progressive (800x600)
    const makeJpeg = (sofMarker: number, w: number, h: number): Buffer => {
      const buf = Buffer.alloc(2 + 2 + 4 + 2 + 9 + 2);
      let p = 0;
      buf[p++] = 0xff;
      buf[p++] = 0xd8; // SOI
      buf[p++] = 0xff;
      buf[p++] = 0xe0; // APP0 dummy
      buf.writeUInt16BE(4, p);
      p += 4;
      buf[p++] = 0xff;
      buf[p++] = sofMarker;
      buf.writeUInt16BE(9, p);
      buf[p + 2] = 8; // precision
      buf.writeUInt16BE(h, p + 3);
      buf.writeUInt16BE(w, p + 5);
      p += 9;
      buf[p++] = 0xff;
      buf[p] = 0xd9; // EOI
      return buf;
    };
    expect(parseImageDimensions(makeJpeg(0xc0, 640, 480), "photo.jpg")).toEqual(
      { width: 640, height: 480 },
    );
    expect(parseImageDimensions(makeJpeg(0xc2, 800, 600), "prog.jpeg")).toEqual(
      { width: 800, height: 600 },
    );

    // 3. WebP VP8, VP8L, VP8X
    const vp8 = Buffer.alloc(30);
    vp8.write("RIFF", 0, "ascii");
    vp8.write("WEBP", 8, "ascii");
    vp8.write("VP8 ", 12, "ascii");
    vp8[23] = 0x9d;
    vp8[24] = 0x01;
    vp8[25] = 0x2a;
    vp8.writeUInt16LE(512, 26);
    vp8.writeUInt16LE(256, 28);
    expect(parseImageDimensions(vp8, "lossy.webp")).toEqual({
      width: 512,
      height: 256,
    });

    const vp8l = Buffer.alloc(25);
    vp8l.write("RIFF", 0, "ascii");
    vp8l.write("WEBP", 8, "ascii");
    vp8l.write("VP8L", 12, "ascii");
    vp8l[20] = 0x2f;
    const packed = ((128 - 1) & 0x3fff) | (((64 - 1) & 0x3fff) << 14);
    vp8l.writeUInt32LE(packed >>> 0, 21);
    expect(parseImageDimensions(vp8l, "lossless.webp")).toEqual({
      width: 128,
      height: 64,
    });

    const vp8x = Buffer.alloc(30);
    vp8x.write("RIFF", 0, "ascii");
    vp8x.write("WEBP", 8, "ascii");
    vp8x.write("VP8X", 12, "ascii");
    const wMinus1 = 1024 - 1;
    const hMinus1 = 768 - 1;
    vp8x[24] = wMinus1 & 0xff;
    vp8x[25] = (wMinus1 >> 8) & 0xff;
    vp8x[26] = (wMinus1 >> 16) & 0xff;
    vp8x[27] = hMinus1 & 0xff;
    vp8x[28] = (hMinus1 >> 8) & 0xff;
    vp8x[29] = (hMinus1 >> 16) & 0xff;
    expect(parseImageDimensions(vp8x, "extended.webp")).toEqual({
      width: 1024,
      height: 768,
    });

    // 4. Internal directory symlink cycle must throw GroveError (not RangeError stack overflow).
    const loopLib = writeMinimalLibrary(makeTempDir("grove-symlink-loop-"));
    const subDir = join(loopLib, "content", "nested");
    mkdirSync(subDir, { recursive: true });
    symlinkSync(subDir, join(subDir, "self-loop"));
    expect(() => loadKnowledgeLibrary(loopLib)).toThrow(GroveError);

    // 5. Frontmatter closed with `---` at EOF without trailing newline.
    const eofParsed = splitFrontmatter(
      "---\nid: kb-eof\ntitle: EOF Only\n---",
      "content/eof.md",
    );
    expect(eofParsed.data).toEqual({ id: "kb-eof", title: "EOF Only" });
    expect(eofParsed.body).toBe("");
  });
});
