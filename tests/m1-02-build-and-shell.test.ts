import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  BUILD_MARKER_FILE,
  buildStaticSite,
  verifyStaticOutputHygiene,
} from "../build/index.js";
import { runGroveCli } from "../cli/index.js";
import {
  checkPublishedLibraryForBuild,
  loadKnowledgeLibrary,
} from "../content/index.js";
import { GroveError } from "../core/index.js";

const FIXTURES_DIR = resolve("tests/fixtures/libraries");
const LIB_ALPHA = join(FIXTURES_DIR, "lib-alpha");
const LIB_BETA = join(FIXTURES_DIR, "lib-beta");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("M1-02 minimal static grove build and output hygiene", () => {
  test("builds lib-alpha full, lib-beta no-feature, empty library, and selected subpath cleanly", async () => {
    // 1. lib-alpha full via CLI
    const alphaOut = join(makeTempDir("grove-m102-alpha-"), "site");
    const cliRes = await runGroveCli([
      "build",
      "--library",
      LIB_ALPHA,
      "--out",
      alphaOut,
      "--json",
    ]);
    expect(cliRes.exitCode).toBe(0);
    const parsed = JSON.parse(cliRes.stdout) as {
      readonly libraryId: string;
      readonly articleCount: number;
      readonly categoryCount: number;
    };
    expect(parsed.libraryId).toBe("lib-alpha");
    expect(parsed.articleCount).toBe(13);
    expect(parsed.categoryCount).toBe(2);
    expect(existsSync(join(alphaOut, "index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "a/kb-aperture/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "c/kb-cat-optics/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "favorites/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "recent/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "read-later/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "changelog/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "overview/index.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "404.html"))).toBe(true);
    expect(existsSync(join(alphaOut, "notes"))).toBe(false);
    expect(existsSync(join(alphaOut, BUILD_MARKER_FILE))).toBe(true);
    expect(existsSync(join(alphaOut, "_grove/manifest.json"))).toBe(true);

    // 2. Atomic replacement with reduced selected scope + nested basePath on same target
    const selectedRes = await buildStaticSite({
      libraryDir: LIB_ALPHA,
      outDir: alphaOut,
      mode: "selected",
      memberArticleIds: ["kb-depth-en"],
      basePath: "/docs/grove",
    });
    expect(selectedRes.articleCount).toBe(1);
    expect(selectedRes.basePath).toBe("/docs/grove");
    expect(existsSync(join(alphaOut, "a/kb-depth-en/index.html"))).toBe(true);
    // Old full-build pages must be completely gone after atomic swap.
    expect(existsSync(join(alphaOut, "a/kb-aperture/index.html"))).toBe(false);
    expect(existsSync(join(alphaOut, "a/kb-secret-partner/index.html"))).toBe(
      false,
    );
    expect(existsSync(join(alphaOut, "c/kb-cat-optics/index.html"))).toBe(
      false,
    );
    const selectedHtml = readFileSync(
      join(alphaOut, "a/kb-depth-en/index.html"),
      "utf8",
    );
    expect(selectedHtml).toContain("/docs/grove/_grove/manifest.json");
    expect(selectedHtml).toContain("History not included in this export");
    expect(selectedHtml).not.toContain("BorealisSentinelTerm");

    // 3. lib-beta without content/index.md renders Category guide fallback
    const betaOut = join(makeTempDir("grove-m102-beta-"), "site");
    await buildStaticSite({ libraryDir: LIB_BETA, outDir: betaOut });
    const betaHome = readFileSync(join(betaOut, "index.html"), "utf8");
    expect(betaHome).toContain("Category guide");
    expect(betaHome).toContain("Acoustics");

    // 4. Empty library disables Random article button
    const emptyLib = makeTempDir("grove-m102-empty-lib-");
    mkdirSync(join(emptyLib, "content"), { recursive: true });
    writeFileSync(
      join(emptyLib, "knowledge.config.json"),
      JSON.stringify({
        schemaVersion: 1,
        articleFormatVersion: 1,
        libraryId: "lib-empty",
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
      }),
    );
    const emptyOut = join(makeTempDir("grove-m102-empty-out-"), "site");
    await buildStaticSite({ libraryDir: emptyLib, outDir: emptyOut });
    const emptyHome = readFileSync(join(emptyOut, "index.html"), "utf8");
    expect(emptyHome).toContain("no published articles yet");
    expect(emptyHome).toContain('aria-disabled="true"');
  }, 60_000);

  test("preserves prior output on build failure and rejects unsafe target directories", async () => {
    const targetOut = join(makeTempDir("grove-m102-keep-"), "site");
    await buildStaticSite({
      libraryDir: LIB_BETA,
      outDir: targetOut,
    });
    const markerBefore = readFileSync(
      join(targetOut, BUILD_MARKER_FILE),
      "utf8",
    );

    // Rebuild with an invalid selected ID -> must fail and preserve prior output intact.
    await expect(
      buildStaticSite({
        libraryDir: LIB_BETA,
        outDir: targetOut,
        mode: "selected",
        memberArticleIds: ["kb-does-not-exist"],
      }),
    ).rejects.toThrow(GroveError);
    expect(readFileSync(join(targetOut, BUILD_MARKER_FILE), "utf8")).toBe(
      markerBefore,
    );
    expect(existsSync(join(targetOut, "a/kb-aperture/index.html"))).toBe(true);

    // Reject unknown non-empty directory without build marker.
    const unknownDir = makeTempDir("grove-m102-unknown-");
    writeFileSync(join(unknownDir, "important.txt"), "do not wipe");
    await expect(
      buildStaticSite({
        libraryDir: LIB_BETA,
        outDir: unknownDir,
      }),
    ).rejects.toThrow(GroveError);
    expect(readFileSync(join(unknownDir, "important.txt"), "utf8")).toBe(
      "do not wipe",
    );

    // Reject nested output inside library root.
    await expect(
      buildStaticSite({
        libraryDir: LIB_BETA,
        outDir: join(LIB_BETA, "nested-out"),
      }),
    ).rejects.toThrow(GroveError);

    // CLI rejects unknown command and missing required flags cleanly.
    const badCmd = await runGroveCli(["unknown-cmd"]);
    expect(badCmd.exitCode).toBe(2);
    const missingFlags = await runGroveCli(["build", "--json"]);
    expect(missingFlags.exitCode).toBe(1);
  }, 60_000);

  test("output hygiene check catches personal routes, API prefixes, and machine path leaks", () => {
    const fake = makeTempDir("grove-m102-hygiene-");
    writeFileSync(
      join(fake, "index.html"),
      '<a href="/api/libraries/x">bad</a><p>/secret/machine/path</p>',
    );
    mkdirSync(join(fake, "notes"), { recursive: true });
    const report = verifyStaticOutputHygiene(fake, {
      forbiddenPaths: ["/secret/machine/path"],
    });
    expect(report.ok).toBe(false);
    expect(report.violations.length).toBeGreaterThanOrEqual(3);
  });

  test("verifyStaticOutputHygiene catches basePath /notes/ and homedir/engine-root leaks, and checkPublishedLibraryForBuild matches loadKnowledgeLibrary", () => {
    const fakeSub = makeTempDir("grove-hygiene-sub-");
    writeFileSync(
      join(fakeSub, "index.html"),
      '<a href="/docs/notes/">Notes</a>',
    );
    const subReport = verifyStaticOutputHygiene(fakeSub, {
      forbiddenPaths: [],
      basePath: "/docs",
    });
    expect(subReport.ok).toBe(false);
    expect(
      subReport.violations.some((v) =>
        v.reason.includes("Personal notes link"),
      ),
    ).toBe(true);

    // External https://example.com/notes/ must not trigger false positive.
    const fakeExt = makeTempDir("grove-hygiene-ext-");
    writeFileSync(
      join(fakeExt, "index.html"),
      '<a href="https://example.com/notes/">External notes</a>',
    );
    const extReport = verifyStaticOutputHygiene(fakeExt, {
      forbiddenPaths: [],
      basePath: "/docs",
    });
    expect(extReport.ok).toBe(true);

    // Home directory and engine root absolute paths must be caught even with empty forbiddenPaths.
    const fakeHome = makeTempDir("grove-hygiene-home-");
    writeFileSync(
      join(fakeHome, "index.html"),
      `<p>Leaked ${homedir()}/something</p>`,
    );
    const homeReport = verifyStaticOutputHygiene(fakeHome, {
      forbiddenPaths: [],
    });
    expect(homeReport.ok).toBe(false);

    const fakeEngine = makeTempDir("grove-hygiene-engine-");
    writeFileSync(
      join(fakeEngine, "index.html"),
      `<p>Leaked ${resolve(".")}/build/astro</p>`,
    );
    const engineReport = verifyStaticOutputHygiene(fakeEngine, {
      forbiddenPaths: [],
    });
    expect(engineReport.ok).toBe(false);

    // Shared check + load path produces the exact same articles and assets as loadKnowledgeLibrary.
    const combined = checkPublishedLibraryForBuild(LIB_ALPHA);
    expect(combined.check.ok).toBe(true);
    expect(combined.library).toBeDefined();
    const standalone = loadKnowledgeLibrary(LIB_ALPHA);
    expect(combined.library!.config).toEqual(standalone.config);
    expect(combined.library!.articles.map((a) => a.frontmatter.id)).toEqual(
      standalone.articles.map((a) => a.frontmatter.id),
    );
    expect([...combined.library!.assetByRelativePath.keys()].sort()).toEqual(
      [...standalone.assetByRelativePath.keys()].sort(),
    );
  });
});
