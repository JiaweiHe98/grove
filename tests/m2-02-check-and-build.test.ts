import { execFileSync } from "node:child_process";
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
import { afterEach, describe, expect, test } from "vitest";
import { buildStaticSite, verifyStaticOutputHygiene } from "../build/index.js";
import { runCheckCommand } from "../cli/check.js";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";
import {
  buildScopedSiteModel,
  checkKnowledgeLibrary,
  loadKnowledgeLibrary,
} from "../content/index.js";
import { resolveFragmentTarget } from "../reader/index.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const F01_F02 = JSON.parse(
  readFileSync("tests/expectations/f01-f02-content-and-identity.json", "utf8"),
) as {
  readonly f02NegativeControls: readonly {
    readonly id: string;
    readonly expected: string;
    readonly reason: string;
  }[];
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeLib(
  dir: string,
  files: Record<string, string>,
  libraryId = "lib-m202",
): string {
  mkdirSync(join(dir, "content"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        articleFormatVersion: 1,
        libraryId,
        name: "Library",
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
      },
      null,
      2,
    ),
  );
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function initGitRepo(dir: string): void {
  git(dir, "init");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test Agent");
}

function makeBatch(
  libraryId: string,
  batchId: string,
  events: readonly Record<string, unknown>[],
): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      libraryId,
      batchId,
      repositoryKind: "knowledge",
      recordedAt: "2026-12-29T00:00:00Z",
      events: events.map((ev) => ({
        batchId,
        time: "2026-12-29T00:00:00Z",
        visibility: "public",
        ...ev,
      })),
    },
    null,
    2,
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("M2-02 grove check scopes, f02NegativeControls, and retired routes", () => {
  test("passes lib-alpha published scope with stale-exception warning and blocks draft scope cleanly", () => {
    const pub = checkKnowledgeLibrary({
      libraryDir: LIB_ALPHA,
      scope: "published",
    });
    expect(pub.ok).toBe(true);
    expect(pub.blockers).toEqual([]);
    expect(
      pub.warnings.some(
        (w) =>
          w.articleId === "kb-lens-guide" &&
          w.message.includes("Stale exception"),
      ),
    ).toBe(true);

    // CLI wrapper returns exit 0 for published, exit 1 for draft.
    const pubCli = runCheckCommand([
      "--library",
      LIB_ALPHA,
      "--scope",
      "published",
      "--json",
    ]);
    expect(pubCli.exitCode).toBe(0);
    expect((JSON.parse(pubCli.stdout) as { ok: boolean }).ok).toBe(true);

    const draftCli = runCheckCommand([
      "--library",
      LIB_ALPHA,
      "--scope",
      "draft",
      "--json",
    ]);
    expect(draftCli.exitCode).toBe(1);
    const draftRes = JSON.parse(draftCli.stdout) as {
      ok: boolean;
      blockers: { articleId?: string; code: string }[];
    };
    expect(draftRes.ok).toBe(false);
    expect(
      draftRes.blockers.some(
        (b) =>
          b.articleId === "kb-draft-missing-img" &&
          b.code === GROVE_ERROR_CODES.MISSING_ASSET,
      ),
    ).toBe(true);
    expect(
      draftRes.blockers.some(
        (b) =>
          b.articleId === "kb-draft-overlong" &&
          b.code === GROVE_ERROR_CODES.READING_LIMIT_EXCEEDED,
      ),
    ).toBe(true);
  });

  test("blocks all 10 frozen f02NegativeControls", () => {
    const cases: Record<
      string,
      () => { code: string; dir?: string; scope?: "published" | "proposed" }
    > = {
      "duplicate-article-id": () => ({
        code: GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        dir: writeLib(makeTempDir("m202-dup-"), {
          "content/a.md":
            "---\nid: kb-retired-x\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nBody.",
          "records/identities.json": JSON.stringify({
            schemaVersion: 1,
            libraryId: "lib-m202",
            retiredArticles: [
              {
                articleId: "kb-retired-x",
                formerUrl: "/a/kb-retired-x/",
                retiredAt: "2026-12-28T00:00:00Z",
              },
            ],
            sectionMappings: [],
            assets: [],
          }),
        }),
      }),
      "broken-relative-link": () => ({
        code: GROVE_ERROR_CODES.BROKEN_LINK,
        dir: writeLib(makeTempDir("m202-link-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nSee [missing](nope.md).",
        }),
      }),
      "missing-image": () => ({
        code: GROVE_ERROR_CODES.MISSING_ASSET,
        dir: writeLib(makeTempDir("m202-img-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\n![x](assets/missing.svg)",
        }),
      }),
      "ambiguous-mermaid-caption": () => ({
        code: GROVE_ERROR_CODES.AMBIGUOUS_COMPLEX_FIGURE,
        dir: writeLib(makeTempDir("m202-mermaid-"), {
          "content/a.md": [
            "---",
            "id: kb-a",
            "title: A",
            "language: en",
            "type: concept",
            "summary: A",
            "complexFigures:",
            "  - Shared caption",
            "---",
            "```mermaid",
            "graph LR",
            "  A --> B",
            "```",
            "",
            "*Shared caption*",
            "",
            "```mermaid",
            "graph LR",
            "  C --> D",
            "```",
            "",
            "*Shared caption*",
          ].join("\n"),
        }),
      }),
      "undefined-footnote": () => ({
        code: GROVE_ERROR_CODES.BROKEN_LINK,
        dir: writeLib(makeTempDir("m202-fn-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nClaim[^missing].",
        }),
      }),
      "unclosed-math": () => ({
        code: GROVE_ERROR_CODES.INVALID_MATH,
        dir: writeLib(makeTempDir("m202-math-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nUnclosed $x + y",
        }),
      }),
      "unsafe-script-or-handler": () => ({
        code: GROVE_ERROR_CODES.UNSAFE_CONTENT,
        dir: writeLib(makeTempDir("m202-xss-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\n<script>alert(1)</script>",
        }),
      }),
      "malformed-aliases": () => ({
        code: GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        dir: writeLib(makeTempDir("m202-alias-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\naliases: [DOF, dof]\n---\nBody.",
        }),
      }),
      "expired-exception": () => {
        const longBody = Array.from({ length: 1200 }, () => "word").join(" ");
        return {
          code: GROVE_ERROR_CODES.INVALID_EXCEPTION,
          dir: writeLib(makeTempDir("m202-ex-"), {
            "content/a.md": `---\nid: kb-a\ntitle: A\nlanguage: en\ntype: quick-note\nsummary: A\n---\n${longBody}`,
            "records/exceptions/kb-a.json": JSON.stringify({
              schemaVersion: 1,
              libraryId: "lib-m202",
              articleId: "kb-a",
              rule: "quick-note-max-seconds",
              actualValue: 327,
              contentVersion: "sha256:" + "0".repeat(64),
              resourceVersion: "sha256:" + "0".repeat(64),
              readingParametersVersion: 1,
              reason: "Stale hash",
              userConfirmed: true,
              confirmedDate: "2026-12-28",
            }),
          }),
        };
      },
      "missing-minor-change-event": () => {
        const dir = writeLib(makeTempDir("m202-minor-"), {
          "content/a.md":
            "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nOriginal text.",
        });
        initGitRepo(dir);
        git(dir, "add", ".");
        git(dir, "commit", "-m", "initial");
        // One-word minor fix staged WITHOUT a current-batch event.
        writeFileSync(
          join(dir, "content/a.md"),
          "---\nid: kb-a\ntitle: A\nlanguage: en\ntype: concept\nsummary: A\n---\nUpdated text.",
        );
        git(dir, "add", "content/a.md");
        return {
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          dir,
          scope: "proposed" as const,
        };
      },
    };

    expect(Object.keys(cases).sort()).toEqual(
      F01_F02.f02NegativeControls.map((c) => c.id).sort(),
    );

    for (const ctrl of F01_F02.f02NegativeControls) {
      const entry = cases[ctrl.id]!();
      const res = checkKnowledgeLibrary({
        libraryDir: entry.dir!,
        scope: entry.scope ?? "published",
      });
      expect(res.ok, ctrl.id).toBe(false);
      expect(
        res.blockers.some((b) => b.code === entry.code),
        `${ctrl.id}: expected ${entry.code}, got ${JSON.stringify(res.blockers)}`,
      ).toBe(true);
    }
  });

  test("proposed checks unborn HEAD, isolates staged index from unstaged edits, and verifies D36 move/meta/shared-asset events", () => {
    const dir = writeLib(makeTempDir("m202-git-"), {
      "content/cat-a/one.md": [
        "---",
        "id: kb-one",
        "title: One",
        "language: en",
        "type: concept",
        "summary: First article.",
        "---",
        "Shared figure ![fig](assets/shared.svg).",
      ].join("\n"),
      "content/cat-a/two.md": [
        "---",
        "id: kb-two",
        "title: Two",
        "language: en",
        "type: concept",
        "summary: Second article.",
        "---",
        "Reuses ![fig](assets/shared.svg).",
      ].join("\n"),
      "content/cat-a/assets/shared.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40"><rect width="40" height="40" fill="#eee"/></svg>',
    });
    initGitRepo(dir);
    git(dir, "add", ".");

    // 1. Unborn HEAD without Added events -> blocked.
    const unbornFail = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(unbornFail.ok).toBe(false);
    expect(
      unbornFail.blockers.some(
        (b) => b.code === GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
      ),
    ).toBe(true);

    // 2. Unborn HEAD WITH Added events -> passes, even if working tree has unstaged <script>!
    mkdirSync(join(dir, "records/changes"), { recursive: true });
    writeFileSync(
      join(dir, "records/changes/batch-001.json"),
      makeBatch("lib-m202", "batch-001", [
        {
          eventId: "ev-1",
          subjectType: "article",
          subjectId: "kb-one",
          affectedArticleIds: ["kb-one"],
          kind: "Added",
          summary: "Add one",
          promotesReaderUpdate: true,
        },
        {
          eventId: "ev-2",
          subjectType: "article",
          subjectId: "kb-two",
          affectedArticleIds: ["kb-two"],
          kind: "Added",
          summary: "Add two",
          promotesReaderUpdate: true,
        },
      ]),
    );
    git(dir, "add", "records/changes/batch-001.json");
    // Unstaged XSS in working tree must NOT affect proposed index check!
    writeFileSync(
      join(dir, "content/cat-a/one.md"),
      "---\nid: kb-one\ntitle: One\nlanguage: en\ntype: concept\nsummary: First article.\n---\n<script>alert(1)</script>",
    );
    const unbornPass = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(unbornPass.ok, JSON.stringify(unbornPass.blockers)).toBe(true);

    // Restore working tree & commit baseline.
    git(dir, "checkout", "--", "content/cat-a/one.md");
    git(dir, "commit", "-m", "initial commit");

    // 3. Move-only change preserving ID & contentVersion with promotesReaderUpdate: false passes; true blocks.
    mkdirSync(join(dir, "content/cat-b/assets"), { recursive: true });
    writeFileSync(
      join(dir, "content/cat-b/one.md"),
      readFileSync(join(dir, "content/cat-a/one.md"), "utf8").replace(
        "assets/shared.svg",
        "../cat-a/assets/shared.svg",
      ),
    );
    rmSync(join(dir, "content/cat-a/one.md"));
    writeFileSync(
      join(dir, "records/changes/batch-002.json"),
      makeBatch("lib-m202", "batch-002", [
        {
          eventId: "ev-move-bad",
          subjectType: "article",
          subjectId: "kb-one",
          affectedArticleIds: ["kb-one"],
          kind: "Moved",
          summary: "Move one",
          promotesReaderUpdate: true,
        },
      ]),
    );
    git(dir, "add", "-A");
    const moveBad = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(moveBad.ok).toBe(false);
    expect(
      moveBad.blockers.some((b) =>
        b.message.includes("promotesReaderUpdate: false"),
      ),
    ).toBe(true);

    writeFileSync(
      join(dir, "records/changes/batch-002.json"),
      makeBatch("lib-m202", "batch-002", [
        {
          eventId: "ev-move-ok",
          subjectType: "article",
          subjectId: "kb-one",
          affectedArticleIds: ["kb-one"],
          kind: "Moved",
          summary: "Move one",
          promotesReaderUpdate: false,
        },
      ]),
    );
    git(dir, "add", "records/changes/batch-002.json");
    const moveOk = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(moveOk.ok, JSON.stringify(moveOk.blockers)).toBe(true);
    git(dir, "commit", "-m", "move kb-one");

    // 4. Shared asset same-name replacement (D36): omitting kb-two blocks; covering both kb-one + kb-two passes!
    const beforeBuild = buildScopedSiteModel(loadKnowledgeLibrary(dir));
    writeFileSync(
      join(dir, "content/cat-a/assets/shared.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40" width="60" height="40"><rect width="60" height="40" fill="#cde"/></svg>',
    );
    const afterBuild = buildScopedSiteModel(loadKnowledgeLibrary(dir));
    expect(afterBuild.buildId).not.toBe(beforeBuild.buildId);
    expect(afterBuild.assetsToCopy[0]?.resourceVersion).not.toBe(
      beforeBuild.assetsToCopy[0]?.resourceVersion,
    );

    const sharedAssetId = afterBuild.assetsToCopy[0]!.assetId;
    writeFileSync(
      join(dir, "records/changes/batch-003.json"),
      makeBatch("lib-m202", "batch-003", [
        {
          eventId: "ev-asset-partial",
          subjectType: "asset",
          subjectId: sharedAssetId,
          affectedArticleIds: ["kb-one"],
          kind: "Updated",
          summary: "Replace shared svg",
          promotesReaderUpdate: true,
        },
      ]),
    );
    git(dir, "add", "-A");
    const assetPartial = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(assetPartial.ok).toBe(false);
    expect(
      assetPartial.blockers.some((b) => b.message.includes("kb-two")),
    ).toBe(true);

    writeFileSync(
      join(dir, "records/changes/batch-003.json"),
      makeBatch("lib-m202", "batch-003", [
        {
          eventId: "ev-asset-all",
          subjectType: "asset",
          subjectId: sharedAssetId,
          affectedArticleIds: ["kb-one", "kb-two"],
          kind: "Updated",
          summary: "Replace shared svg",
          promotesReaderUpdate: true,
        },
      ]),
    );
    git(dir, "add", "records/changes/batch-003.json");
    const assetAll = checkKnowledgeLibrary({
      libraryDir: dir,
      scope: "proposed",
    });
    expect(assetAll.ok, JSON.stringify(assetAll.blockers)).toBe(true);
  });

  test("emits D07 retired notices strictly in full build (excluded from tree/counts/backlinks/selected) and preserves outDir on check failure", async () => {
    const fullOut = join(makeTempDir("m202-full-"), "site");
    const res = await buildStaticSite({
      libraryDir: LIB_ALPHA,
      outDir: fullOut,
    });
    expect(res.articleCount).toBe(13);
    expect(res.retiredCount).toBe(2);

    const ret1 = readFileSync(
      join(fullOut, "a/kb-retired-01/index.html"),
      "utf8",
    );
    expect(ret1).toContain("data-pagefind-ignore");
    expect(ret1).toContain("Article retired");
    expect(ret1).toContain("/a/kb-aperture/");
    const ret2 = readFileSync(
      join(fullOut, "a/kb-retired-02/index.html"),
      "utf8",
    );
    expect(ret2).toContain("data-pagefind-ignore");
    expect(ret2).not.toContain("Suggested replacement");

    // Excluded from tree & random pool.
    const alphaSite = buildScopedSiteModel(loadKnowledgeLibrary(LIB_ALPHA));
    expect(alphaSite.tree.randomPoolIds).not.toContain("kb-retired-01");
    expect(alphaSite.tree.randomPoolIds).not.toContain("kb-retired-02");
    expect(JSON.stringify(alphaSite.tree)).not.toContain("kb-retired-01");

    // Selected scope emits zero retired pages.
    const selOut = join(makeTempDir("m202-sel-"), "site");
    const selRes = await buildStaticSite({
      libraryDir: LIB_ALPHA,
      outDir: selOut,
      mode: "selected",
      memberArticleIds: ["kb-aperture"],
    });
    expect(selRes.retiredCount).toBe(0);
    expect(existsSync(join(selOut, "a/kb-retired-01/index.html"))).toBe(false);
    // Draft sentinel never leaks into published site.
    expect(
      readFileSync(join(selOut, "a/kb-aperture/index.html"), "utf8"),
    ).not.toContain("DraftOnlySentinelTerm");

    // Check failure preserves prior output directory intact.
    const copyLib = makeTempDir("m202-bad-build-");
    cpSync(LIB_ALPHA, copyLib, { recursive: true });
    writeFileSync(
      join(copyLib, "content/optics/broken.md"),
      "---\nid: kb-broken\ntitle: Broken\nlanguage: en\ntype: concept\nsummary: Broken.\n---\n![x](assets/nope.png)",
    );
    await expect(
      buildStaticSite({ libraryDir: copyLib, outDir: selOut }),
    ).rejects.toThrow(GroveError);
    expect(existsSync(join(selOut, "a/kb-aperture/index.html"))).toBe(true);
  }, 60_000);

  test("checks D19 cross-category suggestion (no auto-move), relations, and D25 fragment mapping vs ambiguity", () => {
    const dir = writeLib(makeTempDir("m202-org-"), {
      "content/cat-a/en.md":
        "---\nid: kb-en\ntitle: EN\nlanguage: en\ntype: concept\nsummary: EN\ntranslationGroupId: tg-1\ntranslationPrimary: true\nrelations:\n  - kind: prerequisites\n    target: kb-fr\n---\nBody.",
      "content/cat-b/fr.md":
        "---\nid: kb-fr\ntitle: FR\nlanguage: fr\ntype: concept\nsummary: FR\ntranslationGroupId: tg-1\ntranslationPrimary: false\nrelations:\n  - kind: prerequisites\n    target: kb-en\n---\nCorps.",
    });
    const res = checkKnowledgeLibrary({ libraryDir: dir, scope: "published" });
    expect(res.ok).toBe(false);
    expect(
      res.blockers.some(
        (b) =>
          b.code === GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP &&
          b.suggestion?.includes("cross-category index"),
      ),
    ).toBe(true);
    expect(
      res.warnings.some((w) => w.message.includes("Prerequisite cycle")),
    ).toBe(true);
    // Files stay untouched (no auto-move).
    expect(existsSync(join(dir, "content/cat-b/fr.md"))).toBe(true);

    // D25: swapped/removed duplicate heading without mapping explains & opens top; explicit mapping resolves.
    const unmapped = resolveFragmentTarget("#old-dup-2", ["alpha", "beta"], []);
    expect(unmapped.status).toBe("missing");
    expect(unmapped.notice).toContain("Opened the article at the top");

    const mapped = resolveFragmentTarget(
      "#old-dup-2",
      ["alpha", "beta"],
      [
        {
          articleId: "kb-x",
          oldFragment: "old-dup-2",
          newFragment: "beta",
          confirmationBasis: "explicit-author-confirmation",
        },
      ],
    );
    expect(mapped).toEqual({
      status: "mapped",
      targetAnchor: "beta",
      notice: null,
    });
  });

  test("hardening: sanitizes emitted SVG assets, escapes </script> in inline JSON, and rejects unused Pagefind UI bundles", async () => {
    const dir = writeLib(makeTempDir("m202-harden-"), {
      "content/cat/doc.md": [
        "---",
        "id: kb-script-title",
        'title: "Break </script><script>alert(1)</script> test"',
        "language: en",
        "type: concept",
        "summary: Escaped JSON script test.",
        'tags: ["tag</script>"]',
        "---",
        "Image ![diagram](assets/fig.svg).",
      ].join("\n"),
      "content/cat/assets/fig.svg":
        '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" width="40" height="20"><!-- strip me --><rect width="40" height="20" fill="#eee"/></svg>',
    });
    const out = join(makeTempDir("m202-harden-out-"), "site");
    await buildStaticSite({ libraryDir: dir, outDir: out });

    const html = readFileSync(
      join(out, "a/kb-script-title/index.html"),
      "utf8",
    );
    const facetsMatch =
      /<script[^>]*id="grove-search-facets"[^>]*>([\s\S]*?)<\/script>/.exec(
        html,
      );
    expect(facetsMatch?.[1]).toBeTruthy();
    expect(facetsMatch![1]).not.toContain("</script>");
    expect(facetsMatch![1]).toContain("\\u003c/script>");
    expect(JSON.parse(facetsMatch![1]!)).toMatchObject({
      tags: ["tag</script>"],
    });

    const overviewHtml = readFileSync(join(out, "overview/index.html"), "utf8");
    const catalogMatch =
      /<script[^>]*id="grove-list-catalog"[^>]*>([\s\S]*?)<\/script>/.exec(
        overviewHtml,
      );
    expect(catalogMatch?.[1]).toBeTruthy();
    expect(catalogMatch![1]).not.toContain("</script>");
    expect(catalogMatch![1]).toContain("\\u003c/script>");

    // Emitted SVG was re-serialized through sanitizeSvg (XML prolog and comment stripped).
    const model = buildScopedSiteModel(loadKnowledgeLibrary(dir));
    const svgRef = model.assetsToCopy[0]!;
    const emittedSvg = readFileSync(
      join(out, svgRef.outputRelativePath),
      "utf8",
    );
    expect(emittedSvg).not.toContain("<?xml");
    expect(emittedSvg).not.toContain("<!-- strip me -->");
    expect(emittedSvg).toContain("<svg");

    // Injecting an unused Pagefind UI bundle fails hygiene check.
    writeFileSync(join(out, "_grove/pagefind/pagefind-ui.js"), "/* unused */");
    const report = verifyStaticOutputHygiene(out, { forbiddenPaths: [dir] });
    expect(report.ok).toBe(false);
    expect(
      report.violations.some((v) =>
        v.reason.includes("Unused Pagefind UI bundle"),
      ),
    ).toBe(true);
  }, 60_000);
});
