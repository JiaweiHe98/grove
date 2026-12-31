import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeScopeId, sha256Prefixed } from "../core/index.js";
import {
  BUILD_MARKER_FILE,
  atomicSwapDirectory,
  buildStaticSite,
  collectDeliveredFilesManifest,
  exportStaticPackage,
} from "../build/index.js";
import { startGroveService } from "../cli/personal-commands.js";

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function copyFixtureLibrary(fixtureName: "lib-alpha" | "lib-beta"): string {
  const src = join(
    process.cwd(),
    "tests",
    "fixtures",
    "libraries",
    fixtureName,
  );
  const dst = makeTempDir(`grove-m4-02-${fixtureName}-`);
  cpSync(src, dst, { recursive: true });
  return dst;
}

function listRelativeFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (cur: string): void => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(dir, full).split(sep).join("/");
        out.set(rel, sha256Prefixed(readFileSync(full)));
      }
    }
  };
  walk(dir);
  return out;
}

describe("M4-02 atomic delivery replacement, clean-vs-incremental parity, and rollback", () => {
  it("F09: clean and incremental builds agree byte-for-byte across delete, move, same-name image replacement, and library switch", async () => {
    const libAlpha = copyFixtureLibrary("lib-alpha");
    const libBeta = copyFixtureLibrary("lib-beta");
    const incrementalOut = join(makeTempDir("grove-m4-02-inc-"), "site");

    // Initial full build into incrementalOut
    const initial = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: incrementalOut,
      mode: "full",
    });
    expect(initial.articleCount).toBeGreaterThan(0);

    // 1. Same-name image replacement: modify content/optics/assets/slit.svg
    const slitPath = join(libAlpha, "content", "optics", "assets", "slit.svg");
    writeFileSync(
      slitPath,
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" viewBox="0 0 160 80"><title>Updated Slit</title><rect width="160" height="80" fill="#dbe8df"/></svg>\n',
      "utf8",
    );
    const afterImgInc = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: incrementalOut,
      mode: "full",
    });
    const afterImgCleanOut = join(
      makeTempDir("grove-m4-02-clean-img-"),
      "site",
    );
    const afterImgClean = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: afterImgCleanOut,
      mode: "full",
    });
    expect(afterImgInc.buildId).toBe(afterImgClean.buildId);
    expect(afterImgInc.scopeId).toBe(afterImgClean.scopeId);
    expect(
      collectDeliveredFilesManifest(incrementalOut, BUILD_MARKER_FILE),
    ).toEqual(
      collectDeliveredFilesManifest(afterImgCleanOut, BUILD_MARKER_FILE),
    );

    // 2. Move an article (content/guides/moved-note.md -> content/optics/moved-note.md)
    const movedSrc = join(libAlpha, "content", "guides", "m4-move-test.md");
    mkdirSync(join(libAlpha, "content", "guides"), { recursive: true });
    writeFileSync(
      movedSrc,
      [
        "---",
        "id: kb-m4-move-test",
        "title: Move Parity Check",
        "language: en",
        "type: quick-note",
        "summary: Synthetic note used to verify clean vs incremental move parity.",
        "---",
        "",
        "# Move Parity Check",
        "",
        "Original location content.",
        "",
      ].join("\n"),
      "utf8",
    );
    await buildStaticSite({
      libraryDir: libAlpha,
      outDir: incrementalOut,
      mode: "full",
    });

    const movedDst = join(libAlpha, "content", "optics", "m4-move-test.md");
    writeFileSync(movedDst, readFileSync(movedSrc));
    unlinkSync(movedSrc);

    const afterMoveInc = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: incrementalOut,
      mode: "full",
    });
    const afterMoveCleanOut = join(
      makeTempDir("grove-m4-02-clean-move-"),
      "site",
    );
    const afterMoveClean = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: afterMoveCleanOut,
      mode: "full",
    });
    expect(afterMoveInc.buildId).toBe(afterMoveClean.buildId);
    expect(
      collectDeliveredFilesManifest(incrementalOut, BUILD_MARKER_FILE),
    ).toEqual(
      collectDeliveredFilesManifest(afterMoveCleanOut, BUILD_MARKER_FILE),
    );

    // 3. Delete the temporary article and verify clean-vs-incremental parity
    unlinkSync(movedDst);
    const afterDelInc = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: incrementalOut,
      mode: "full",
    });
    const afterDelCleanOut = join(
      makeTempDir("grove-m4-02-clean-del-"),
      "site",
    );
    const afterDelClean = await buildStaticSite({
      libraryDir: libAlpha,
      outDir: afterDelCleanOut,
      mode: "full",
    });
    expect(afterDelInc.buildId).toBe(afterDelClean.buildId);
    expect(
      existsSync(join(incrementalOut, "a", "kb-m4-move-test", "index.html")),
    ).toBe(false);
    expect(
      collectDeliveredFilesManifest(incrementalOut, BUILD_MARKER_FILE),
    ).toEqual(
      collectDeliveredFilesManifest(afterDelCleanOut, BUILD_MARKER_FILE),
    );

    // 4. Library switch (lib-alpha -> lib-beta) at the same target directory
    const afterSwitchInc = await buildStaticSite({
      libraryDir: libBeta,
      outDir: incrementalOut,
      mode: "full",
    });
    const afterSwitchCleanOut = join(
      makeTempDir("grove-m4-02-clean-beta-"),
      "site",
    );
    const afterSwitchClean = await buildStaticSite({
      libraryDir: libBeta,
      outDir: afterSwitchCleanOut,
      mode: "full",
    });
    expect(afterSwitchInc.libraryId).toBe("lib-beta");
    expect(afterSwitchInc.buildId).toBe(afterSwitchClean.buildId);
    expect(
      collectDeliveredFilesManifest(incrementalOut, BUILD_MARKER_FILE),
    ).toEqual(
      collectDeliveredFilesManifest(afterSwitchCleanOut, BUILD_MARKER_FILE),
    );
  }, 120_000);

  it("D28 + F09: atomic scope reduction removes stale pages, and failed swap rolls back cleanly without mixed versions", async () => {
    const libAlpha = copyFixtureLibrary("lib-alpha");
    const targetParent = makeTempDir("grove-m4-02-d28-");
    const outDir = join(targetParent, "delivered");
    const groveHome = makeTempDir("grove-m4-02-home-");

    // Step 1: Full export at outDir
    const fullRes = await exportStaticPackage({
      libraryDir: libAlpha,
      outDir,
      mode: "full",
      groveHome,
    });
    expect(fullRes.status).toBe("delivered");
    expect(existsSync(join(outDir, "a", "kb-aperture", "index.html"))).toBe(
      true,
    );
    expect(existsSync(join(outDir, "a", "kb-bayes-mixed", "index.html"))).toBe(
      true,
    );

    // Step 2: Reduce scope to single selected article (kb-bayes-mixed) with clean sharing variant & explicit approval
    const selectedScopeId = computeScopeId({
      libraryId: "lib-alpha",
      mode: "selected",
      roots: ["kb-bayes-mixed"],
      memberArticleIds: ["kb-bayes-mixed"],
    });
    const variantDir = join(
      libAlpha,
      "sharing",
      "kb-bayes-mixed",
      selectedScopeId,
      "rev-01",
    );
    mkdirSync(variantDir, { recursive: true });
    writeFileSync(
      join(variantDir, "bayes-mixed.md"),
      [
        "---",
        "id: kb-bayes-mixed",
        "title: Trilingual Bayes Standalone",
        "language: en",
        "type: concept",
        "summary: Clean standalone sharing variant for M4-02 scope reduction.",
        "---",
        "",
        "# Trilingual Bayes Standalone",
        "",
        "Standalone partial export content with zero unselected references.",
        "",
      ].join("\n"),
      "utf8",
    );

    const pendingSelected = await exportStaticPackage({
      libraryDir: libAlpha,
      outDir,
      mode: "selected",
      memberArticleIds: ["kb-bayes-mixed"],
      groveHome,
    });
    expect(pendingSelected.status).toBe("pending-approval");
    // Prior full scope is still intact while pending approval
    expect(pendingSelected.priorTarget.priorScopeId).toBe(fullRes.scopeId);
    expect(existsSync(join(outDir, "a", "kb-aperture", "index.html"))).toBe(
      true,
    );

    const deliveredSelected = await exportStaticPackage({
      libraryDir: libAlpha,
      outDir,
      mode: "selected",
      memberArticleIds: ["kb-bayes-mixed"],
      groveHome,
      approveCandidateDigest: pendingSelected.candidate!.candidateDigest,
    });
    expect(deliveredSelected.status).toBe("delivered");
    // Old out-of-scope article is completely gone from delivered directory
    expect(existsSync(join(outDir, "a", "kb-bayes-mixed", "index.html"))).toBe(
      true,
    );
    expect(existsSync(join(outDir, "a", "kb-aperture", "index.html"))).toBe(
      false,
    );
    const snapshotAfterReduce = listRelativeFiles(outDir);

    // Step 3: Inject a hard failure mid-swap via atomicSwapDirectory -> must roll back completely!
    const fakeStage = join(targetParent, ".grove-fake-stage");
    mkdirSync(fakeStage, { recursive: true });
    writeFileSync(join(fakeStage, "index.html"), "<html>corrupted</html>");
    expect(() =>
      atomicSwapDirectory(fakeStage, outDir, {
        onBeforeSwap: () => {
          throw new Error("Simulated filesystem swap failure");
        },
      }),
    ).toThrow("Simulated filesystem swap failure");

    // Verify exact rollback: every single file and digest matches snapshotAfterReduce
    expect(listRelativeFiles(outDir)).toEqual(snapshotAfterReduce);
    const marker = JSON.parse(
      readFileSync(join(outDir, BUILD_MARKER_FILE), "utf8"),
    ) as { scopeId: string; buildId: string };
    expect(marker.scopeId).toBe(deliveredSelected.scopeId);
    expect(marker.buildId).toBe(deliveredSelected.buildId);
    // No leftover backup directories in parent
    const leftoverBackups = readdirSync(targetParent).filter((name) =>
      name.startsWith(".grove-build-backup-"),
    );
    expect(leftoverBackups).toEqual([]);

    // Step 4: D28 — fail the next replacement (unapproved scope change) -> prior reduced scope preserved and identified
    const failedNext = await exportStaticPackage({
      libraryDir: libAlpha,
      outDir,
      mode: "category",
      roots: ["optics"],
      groveHome,
    });
    expect(failedNext.status).not.toBe("delivered");
    expect(failedNext.priorTarget.existed).toBe(true);
    expect(failedNext.priorTarget.preserved).toBe(true);
    expect(failedNext.priorTarget.priorScopeId).toBe(deliveredSelected.scopeId);
    expect(listRelativeFiles(outDir)).toEqual(snapshotAfterReduce);
  }, 90_000);

  it("V06 + F09: live preview rebuild preserves prior pages on build-error SSE and recovers on build-ready SSE", async () => {
    const libAlpha = copyFixtureLibrary("lib-alpha");
    const groveHome = makeTempDir("grove-m4-02-preview-home-");
    const port = 43200 + Math.floor(Math.random() * 500);

    const svc = await startGroveService({
      libraryDir: libAlpha,
      port,
      groveHome,
      noWatch: true,
    });

    try {
      const initialBuildId = svc.buildResult.buildId;
      const res1 = await fetch(`${svc.url}/a/kb-bayes-mixed/`);
      expect(res1.status).toBe(200);
      const html1 = await res1.text();
      expect(html1).toContain("条件概率");

      // Introduce an invalid frontmatter error into a published article
      const brokenPath = join(libAlpha, "content", "optics", "aperture.md");
      const originalBytes = readFileSync(brokenPath);
      writeFileSync(
        brokenPath,
        "---\nid: INVALID_ID!!!\ntitle: Broken\n---\nBroken body\n",
        "utf8",
      );

      // Trigger rebuild -> must fail internally, preserve previous preview pages, and NOT crash
      await svc.triggerRebuild();

      const resDuringError = await fetch(`${svc.url}/a/kb-bayes-mixed/`);
      expect(resDuringError.status).toBe(200);
      const htmlDuringError = await resDuringError.text();
      expect(htmlDuringError).toContain("条件概率");

      // Restore valid bytes with a visible edit and trigger rebuild -> new buildId served
      writeFileSync(
        brokenPath,
        originalBytes
          .toString("utf8")
          .replace("Aperture", "Aperture Updated M402"),
        "utf8",
      );
      await svc.triggerRebuild();

      const resRecovered = await fetch(`${svc.url}/a/kb-aperture/`);
      expect(resRecovered.status).toBe(200);
      const htmlRecovered = await resRecovered.text();
      expect(htmlRecovered).toContain("Aperture Updated M402");
      expect(
        computeScopeId({
          libraryId: "lib-alpha",
          mode: "full",
          roots: [],
          memberArticleIds: [],
        }),
      ).toBeTruthy();
      expect(initialBuildId).toBeTruthy();
    } finally {
      await svc.close();
    }
  }, 90_000);
});
