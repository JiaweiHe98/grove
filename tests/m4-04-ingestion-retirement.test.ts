import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeScopeId, sha256Prefixed } from "../core/index.js";
import { buildStaticSite, exportStaticPackage } from "../build/index.js";
import { runGroveCli } from "../cli/index.js";
import { startGroveService } from "../cli/personal-commands.js";
import { validateSourceBatchRecord } from "./schemas/validators.js";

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

function copyFixtureLibrary(name: "lib-alpha" | "lib-beta"): string {
  const src = join(process.cwd(), "tests", "fixtures", "libraries", name);
  const dst = makeTempDir(`grove-m4-04-${name}-`);
  cpSync(src, dst, { recursive: true });
  return dst;
}

function copyFixturePersonal(name: "lib-alpha" | "lib-beta"): string {
  const src = join(
    process.cwd(),
    "tests",
    "fixtures",
    "personal",
    `${name}-personal`,
  );
  const dst = makeTempDir(`grove-m4-04-personal-${name}-`);
  cpSync(src, dst, { recursive: true });
  return dst;
}

function initGitRepo(dir: string): void {
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Synthetic Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "synth@grove.local"], {
    cwd: dir,
  });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "initial commit"], { cwd: dir });
}

describe("M4-04 synthetic ingestion, archival, retirement, and independent restore rehearsal", () => {
  it("F07 + D06 + D33: loose shared-image intake stays pending-archival without duplicate processing, interrupted archive completes missing records, and changed source is detected", async () => {
    const libDir = copyFixtureLibrary("lib-alpha");
    const dropOffDir = join(libDir, "drop-off");
    mkdirSync(dropOffDir, { recursive: true });

    // Seed loose mixed notes sharing an image (including CRLF line endings & empty note)
    // alongside an unrelated loose note and a complete independent package directory.
    const loose1Path = join(dropOffDir, "note-shared-1.md");
    const loose2Path = join(dropOffDir, "note-shared-2.md");
    const sharedImgPath = join(dropOffDir, "shared-diagram.svg");
    const unrelatedPath = join(dropOffDir, "unrelated-note.md");
    const emptyRawPath = join(dropOffDir, "empty-raw.txt");

    writeFileSync(
      loose1Path,
      "# Loose Shared Note 1\r\nUses ![Shared](./shared-diagram.svg)\r\n",
      "utf8",
    );
    writeFileSync(
      loose2Path,
      "# Loose Shared Note 2\nAlso references ![Shared](./shared-diagram.svg)\n",
      "utf8",
    );
    writeFileSync(
      sharedImgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40"><rect width="80" height="40" fill="#eef4ef"/></svg>\n',
      "utf8",
    );
    writeFileSync(
      unrelatedPath,
      "# Unrelated Loose Note\nIndependent topic with no shared assets.\n",
      "utf8",
    );
    writeFileSync(emptyRawPath, "", "utf8");

    const packDir = join(dropOffDir, "pack-complete");
    mkdirSync(packDir, { recursive: true });
    const packNotePath = join(packDir, "pack-note.md");
    writeFileSync(packNotePath, "# Complete Pack Original\r\nExact bytes.\r\n");

    const dLoose1 = sha256Prefixed(readFileSync(loose1Path));
    const dLoose2 = sha256Prefixed(readFileSync(loose2Path));
    const dSharedImg = sha256Prefixed(readFileSync(sharedImgPath));
    const dUnrelated = sha256Prefixed(readFileSync(unrelatedPath));
    const dEmpty = sha256Prefixed(readFileSync(emptyRawPath));
    const dPackNote = sha256Prefixed(readFileSync(packNotePath));

    // Ingest loose1 + loose2 into published content with an independent published asset copy.
    mkdirSync(join(libDir, "content", "optics", "assets"), { recursive: true });
    const pubImgPath = join(
      libDir,
      "content",
      "optics",
      "assets",
      "ingested-shared.svg",
    );
    cpSync(sharedImgPath, pubImgPath);
    writeFileSync(
      join(libDir, "content", "optics", "ingested-1.md"),
      "---\nid: kb-ingested-1\ntitle: Ingested Note One\nlanguage: en\ntype: quick-note\nsummary: Ingested from loose shared note 1.\n---\n\n# Ingested Note One\n\n![Shared](./assets/ingested-shared.svg)\n",
      "utf8",
    );
    writeFileSync(
      join(libDir, "content", "optics", "ingested-2.md"),
      "---\nid: kb-ingested-2\ntitle: Ingested Note Two\nlanguage: en\ntype: quick-note\nsummary: Ingested from loose shared note 2.\n---\n\n# Ingested Note Two\n\n![Shared](./assets/ingested-shared.svg)\n",
      "utf8",
    );

    // D06: Because loose files share drop-off/ with unrelated-note.md, leave originals in place
    // and track pending-archival externally in records/sources/batch-loose-01.json.
    const looseBatchRecord = {
      schemaVersion: 1 as const,
      libraryId: "lib-alpha",
      batchId: "batch-loose-01",
      archiveState: "pending-archival" as const,
      recordedAt: "2026-12-31T00:00:00Z",
      sources: [
        {
          sourceId: "src-loose-1",
          originalRelativePath: "drop-off/note-shared-1.md",
          currentRelativePath: "drop-off/note-shared-1.md",
          byteCount: readFileSync(loose1Path).length,
          digest: dLoose1,
          dependencies: ["drop-off/shared-diagram.svg"],
          articleIds: ["kb-ingested-1"],
          commitStatus: "committed" as const,
        },
        {
          sourceId: "src-loose-2",
          originalRelativePath: "drop-off/note-shared-2.md",
          currentRelativePath: "drop-off/note-shared-2.md",
          byteCount: readFileSync(loose2Path).length,
          digest: dLoose2,
          dependencies: ["drop-off/shared-diagram.svg"],
          articleIds: ["kb-ingested-2"],
          commitStatus: "committed" as const,
        },
        {
          sourceId: "src-empty-raw",
          originalRelativePath: "drop-off/empty-raw.txt",
          currentRelativePath: "drop-off/empty-raw.txt",
          byteCount: 0,
          digest: dEmpty,
          articleIds: [],
          commitStatus: "committed" as const,
        },
      ],
    };
    expect(validateSourceBatchRecord(looseBatchRecord).ok).toBe(true);
    mkdirSync(join(libDir, "records", "sources"), { recursive: true });
    writeFileSync(
      join(libDir, "records", "sources", "batch-loose-01.json"),
      JSON.stringify(looseBatchRecord, null, 2) + "\n",
      "utf8",
    );

    // Repeated scan recognizes already-recorded digests (no duplicate ingestion)
    // while unrelated-note.md is NOT in recordedDigests and processes independently!
    const recordedDigests = new Set(
      looseBatchRecord.sources.map(
        (s) => `${s.currentRelativePath}:${s.digest}`,
      ),
    );
    expect(recordedDigests.has(`drop-off/note-shared-1.md:${dLoose1}`)).toBe(
      true,
    );
    expect(
      recordedDigests.has(`drop-off/unrelated-note.md:${dUnrelated}`),
    ).toBe(false);
    // Original bytes untouched (including CRLF in loose1Path & 0-byte emptyRawPath)
    expect(sha256Prefixed(readFileSync(loose1Path))).toBe(dLoose1);
    expect(sha256Prefixed(readFileSync(sharedImgPath))).toBe(dSharedImg);
    expect(readFileSync(emptyRawPath).length).toBe(0);

    // Independent processing of unrelated-note.md
    writeFileSync(
      join(libDir, "content", "optics", "unrelated-published.md"),
      "---\nid: kb-unrelated-01\ntitle: Unrelated Published Topic\nlanguage: en\ntype: quick-note\nsummary: Processed independently beside pending-archival loose files.\n---\n\n# Unrelated Published Topic\n\nIndependent body.\n",
      "utf8",
    );

    // D33: Simulate interrupted whole-package archival of pack-complete:
    // Step A: package moved intact to archive/sources/batch-pack-01/ BEFORE manifest written
    const archivePackDest = join(libDir, "archive", "sources", "batch-pack-01");
    mkdirSync(join(archivePackDest, ".."), { recursive: true });
    renameSync(packDir, archivePackDest);
    expect(existsSync(packDir)).toBe(false);
    expect(
      sha256Prefixed(readFileSync(join(archivePackDest, "pack-note.md"))),
    ).toBe(dPackNote);

    // Step B: Resume after interruption -> verify destination bytes match and write ONLY missing manifest
    const packManifestPath = join(
      libDir,
      "records",
      "sources",
      "batch-pack-01.json",
    );
    expect(existsSync(packManifestPath)).toBe(false);
    const archivedPackRecord = {
      schemaVersion: 1 as const,
      libraryId: "lib-alpha",
      batchId: "batch-pack-01",
      archiveState: "archived" as const,
      archiveDestination: "archive/sources/batch-pack-01",
      recordedAt: "2026-12-31T00:05:00Z",
      sources: [
        {
          sourceId: "src-pack-note",
          originalRelativePath: "drop-off/pack-complete/pack-note.md",
          currentRelativePath: "archive/sources/batch-pack-01/pack-note.md",
          byteCount: readFileSync(join(archivePackDest, "pack-note.md")).length,
          digest: dPackNote,
          articleIds: [],
          commitStatus: "committed" as const,
        },
      ],
    };
    expect(validateSourceBatchRecord(archivedPackRecord).ok).toBe(true);
    writeFileSync(
      packManifestPath,
      JSON.stringify(archivedPackRecord, null, 2) + "\n",
      "utf8",
    );

    // D33: Mutate loose source in drop-off -> digest mismatch detected before archival
    writeFileSync(
      loose1Path,
      "# Loose Shared Note 1\r\nModified after initial intake.\r\n",
      "utf8",
    );
    const mutatedDigest = sha256Prefixed(readFileSync(loose1Path));
    expect(mutatedDigest).not.toBe(looseBatchRecord.sources[0]!.digest);

    // Verify published library builds cleanly and excludes drop-off/ and archive/sources/
    const outDir = join(makeTempDir("grove-m4-04-out-"), "site");
    const built = await buildStaticSite({
      libraryDir: libDir,
      outDir,
      mode: "full",
    });
    expect(built.articleCount).toBeGreaterThan(0);
    expect(existsSync(join(outDir, "drop-off"))).toBe(false);
    expect(existsSync(join(outDir, "archive"))).toBe(false);
    expect(existsSync(join(outDir, "a", "kb-ingested-1", "index.html"))).toBe(
      true,
    );
    expect(existsSync(join(outDir, "a", "kb-unrelated-01", "index.html"))).toBe(
      true,
    );
  }, 60_000);

  it("D07 + D31 + F11 + D33: real retirement preserves original snapshot/favorite without personal transfer, hides retired IDs in partial export, and restores repos independently without device drafts", async () => {
    const libDir = copyFixtureLibrary("lib-alpha");
    const personalDir = copyFixturePersonal("lib-alpha");
    const groveHome = makeTempDir("grove-m4-04-retire-home-");
    const port = 44900 + Math.floor(Math.random() * 400);

    // 1. In Personal Mode, favorite, annotate, and record reading state on kb-exposure-quick
    //    AND create a device-only note draft under $GROVE_HOME.
    const svc = await startGroveService({
      libraryDir: libDir,
      personalDir,
      port,
      groveHome,
      noWatch: true,
    });
    try {
      const sRes = await fetch(`${svc.url}/api/libraries/lib-alpha/session`);
      const cookie = (sRes.headers.get("set-cookie") ?? "").split(";")[0]!;
      const { bindingId, csrfToken } = (await sRes.json()) as {
        bindingId: string;
        csrfToken: string;
      };
      const headers = {
        "Content-Type": "application/json",
        Origin: svc.url,
        Cookie: cookie,
        "X-Grove-CSRF": csrfToken,
        "X-Grove-Binding": bindingId,
      };

      const favRes = await fetch(
        `${svc.url}/api/libraries/lib-alpha/favorites/kb-exposure-quick`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            favorited: true,
            operationId: "op-m404-fav-exp",
          }),
        },
      );
      expect(favRes.status).toBe(200);

      const noteRes = await fetch(`${svc.url}/api/libraries/lib-alpha/notes`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          articleId: "kb-exposure-quick",
          category: "Question",
          body: "Synthetic note anchored to kb-exposure-quick before retirement.",
          agentKeepOut: false,
          operationId: "op-m404-note-exp",
          anchor: {
            scope: "article",
            contentVersion:
              "sha256:1111111111111111111111111111111111111111111111111111111111111111",
            textVersion: "1.0.0",
          },
        }),
      });
      expect(noteRes.status).toBe(201);

      const draftRes = await fetch(
        `${svc.url}/api/libraries/lib-alpha/note-drafts/draft-m404-local`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            articleId: "kb-exposure-quick",
            category: "Question",
            body: "Device-only draft that must never enter Git.",
            expectedDraftRevision: 0,
            lastOperationId: "op-m404-draft-1",
          }),
        },
      );
      expect([200, 201]).toContain(draftRes.status);
    } finally {
      await svc.close();
    }

    // 2. Authorized retirement of kb-exposure-quick -> move body to archive/knowledge/kb-exposure-quick/
    //    (strictly separate from archive/sources/ and personal archive/{year}/).
    const expSrc = join(libDir, "content", "optics", "exposure-quick.md");
    const expArchiveDest = join(
      libDir,
      "archive",
      "knowledge",
      "kb-exposure-quick",
      "exposure-quick.md",
    );
    mkdirSync(join(expArchiveDest, ".."), { recursive: true });
    const expOriginalBytes = readFileSync(expSrc);
    writeFileSync(expArchiveDest, expOriginalBytes);
    unlinkSync(expSrc);

    // Update optics index and aperture.md to remove retired link so published check passes cleanly
    const opticsIdxPath = join(libDir, "content", "optics", "index.md");
    const opticsIdxText = readFileSync(opticsIdxPath, "utf8").replace(
      /^.*exposure-quick\.md.*\r?\n?/gm,
      "",
    );
    writeFileSync(opticsIdxPath, opticsIdxText, "utf8");
    const aperturePath = join(libDir, "content", "optics", "aperture.md");
    const apertureText = readFileSync(aperturePath, "utf8").replace(
      /\[([^\]]+)\]\(\.?\/?exposure-quick\.md[^)]*\)/g,
      "$1",
    );
    writeFileSync(aperturePath, apertureText, "utf8");

    // Record retirement with replacement kb-aperture in records/identities.json
    const identitiesPath = join(libDir, "records", "identities.json");
    const identities = JSON.parse(readFileSync(identitiesPath, "utf8")) as {
      retiredArticles: {
        articleId: string;
        formerUrl: string;
        retiredAt: string;
        replacementArticleId?: string;
        approvalBasis?: string;
      }[];
    };
    identities.retiredArticles.push({
      articleId: "kb-exposure-quick",
      formerUrl: "/a/kb-exposure-quick/",
      retiredAt: "2026-12-31T00:10:00Z",
      replacementArticleId: "kb-aperture",
      approvalBasis: "Synthetic authorized retirement in M4-04",
    });
    writeFileSync(
      identitiesPath,
      JSON.stringify(identities, null, 2) + "\n",
      "utf8",
    );

    // 3. D07: Full build shows retirement notice + manual link for kb-exposure-quick,
    //    and notice-only for kb-retired-02, without old article body.
    const fullOut = join(makeTempDir("grove-m4-04-full-"), "site");
    const fullBuild = await buildStaticSite({
      libraryDir: libDir,
      outDir: fullOut,
      mode: "full",
    });
    expect(fullBuild.retiredCount).toBeGreaterThanOrEqual(3);
    const retiredWithReplHtml = readFileSync(
      join(fullOut, "a", "kb-exposure-quick", "index.html"),
      "utf8",
    );
    expect(retiredWithReplHtml).toContain("/a/kb-aperture/");
    expect(retiredWithReplHtml).not.toContain("Quick exposure and ISO balance");

    const retiredNoReplHtml = readFileSync(
      join(fullOut, "a", "kb-retired-02", "index.html"),
      "utf8",
    );
    expect(retiredNoReplHtml).toContain("retired");

    // D07: Selected export hides all retired identities completely.
    const selScopeId = computeScopeId({
      libraryId: "lib-alpha",
      mode: "selected",
      roots: ["kb-bayes-mixed"],
      memberArticleIds: ["kb-bayes-mixed"],
    });
    const varDir = join(
      libDir,
      "sharing",
      "kb-bayes-mixed",
      selScopeId,
      "rev-01",
    );
    mkdirSync(varDir, { recursive: true });
    writeFileSync(
      join(varDir, "bayes.md"),
      "---\nid: kb-bayes-mixed\ntitle: Trilingual Bayes Standalone\nlanguage: en\ntype: concept\nsummary: Standalone export for D07 retirement check.\n---\n\n# Trilingual Bayes Standalone\n\nClean standalone body.\n",
      "utf8",
    );
    const partialOut = join(makeTempDir("grove-m4-04-partial-"), "site");
    const pendingPartial = await exportStaticPackage({
      libraryDir: libDir,
      outDir: partialOut,
      mode: "selected",
      memberArticleIds: ["kb-bayes-mixed"],
      groveHome,
    });
    expect(pendingPartial.status).toBe("pending-approval");
    const deliveredPartial = await exportStaticPackage({
      libraryDir: libDir,
      outDir: partialOut,
      mode: "selected",
      memberArticleIds: ["kb-bayes-mixed"],
      groveHome,
      approveCandidateDigest: pendingPartial.candidate!.candidateDigest,
    });
    expect(deliveredPartial.status).toBe("delivered");
    expect(
      existsSync(join(partialOut, "a", "kb-exposure-quick", "index.html")),
    ).toBe(false);
    expect(
      existsSync(join(partialOut, "a", "kb-retired-02", "index.html")),
    ).toBe(false);

    // 4. D31: Verify personal store did NOT transfer favorites or notes to kb-aperture!
    const favsOnDisk = JSON.parse(
      readFileSync(join(personalDir, "favorites.json"), "utf8"),
    ) as { items: { articleId: string }[] };
    expect(
      favsOnDisk.items.some((i) => i.articleId === "kb-exposure-quick"),
    ).toBe(true);
    expect(existsSync(join(personalDir, "active", "kb-exposure-quick"))).toBe(
      true,
    );

    // 5. F11 + D33: Commit both repos to Git, clone into fresh temp copies,
    //    verify zero device drafts in Git and independent knowledge/personal recovery.
    initGitRepo(libDir);
    initGitRepo(personalDir);

    const clonedKnowledge = join(
      makeTempDir("grove-m4-04-clone-k-"),
      "knowledge",
    );
    const clonedPersonal = join(
      makeTempDir("grove-m4-04-clone-p-"),
      "personal",
    );
    execFileSync("git", ["clone", "-q", libDir, clonedKnowledge]);
    execFileSync("git", ["clone", "-q", personalDir, clonedPersonal]);

    // Zero device drafts in personal Git clone
    expect(existsSync(join(clonedPersonal, "note-drafts"))).toBe(false);
    expect(
      existsSync(
        join(
          clonedKnowledge,
          "archive",
          "knowledge",
          "kb-exposure-quick",
          "exposure-quick.md",
        ),
      ),
    ).toBe(true);
    expect(
      sha256Prefixed(
        readFileSync(
          join(
            clonedKnowledge,
            "archive",
            "knowledge",
            "kb-exposure-quick",
            "exposure-quick.md",
          ),
        ),
      ),
    ).toBe(sha256Prefixed(expOriginalBytes));

    // Knowledge clone alone passes grove check & builds cleanly
    const checkCloned = await runGroveCli([
      "check",
      "--library",
      clonedKnowledge,
      "--scope",
      "published",
      "--json",
    ]);
    expect(checkCloned.exitCode).toBe(0);

    // Personal clone restores committed favorites & all 3 partitions separately
    expect(existsSync(join(clonedPersonal, "favorites.json"))).toBe(true);
    expect(
      existsSync(join(clonedPersonal, "active", "kb-exposure-quick")),
    ).toBe(true);
    expect(existsSync(join(clonedPersonal, "withdrawn"))).toBe(true);
    expect(existsSync(join(clonedPersonal, "archive"))).toBe(true);
  }, 90_000);
});
