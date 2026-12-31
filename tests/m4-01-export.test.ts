import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeScopeId, sha256Prefixed } from "../core/index.js";
import {
  HISTORY_OMITTED_MESSAGE,
  analyzeExportScope,
  extractImageEmbeddedMetadata,
  loadKnowledgeLibrary,
  parseApprovalRecord,
  parseChangeSequencesRecord,
} from "../content/index.js";
import {
  BUILD_MARKER_FILE,
  exportStaticPackage,
  getApprovalRecordPath,
  getChangeSequencesPath,
} from "../build/index.js";
import { runGroveCli } from "../cli/index.js";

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

/**
 * Builds a minimal valid 1x1 PNG buffer with optional `tEXt` chunk metadata
 * (used to verify raster embedded-metadata scanning without OCR).
 */
function buildSyntheticPng(textChunk?: {
  readonly keyword: string;
  readonly text: string;
}): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  // IHDR: 1x1, 8-bit grayscale
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Minimal valid zlib stream for 1x1 filter=0 pixel=0 (deflate stored block)
  const idat = Buffer.from([
    0x78, 0x01, 0x01, 0x02, 0x00, 0xfd, 0xff, 0x00, 0x00, 0x00, 0x02, 0x00,
    0x01,
  ]);

  const chunks: Buffer[] = [sig, makeChunk("IHDR", ihdr)];
  if (textChunk) {
    const payload = Buffer.concat([
      Buffer.from(textChunk.keyword, "latin1"),
      Buffer.from([0]),
      Buffer.from(textChunk.text, "latin1"),
    ]);
    chunks.push(makeChunk("tEXt", payload));
  }
  chunks.push(makeChunk("IDAT", idat));
  chunks.push(makeChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function writeFile(root: string, rel: string, content: string | Buffer): void {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

/**
 * Creates a self-contained synthetic Grove knowledge repository tailored to
 * exercise F04, D01–D03, D18–D20, D22, D26, and D27.
 */
function createSyntheticExportLibrary(options?: {
  readonly includeLeakMentionInA?: boolean;
  readonly includeUnsafeRelationReasonInA?: boolean;
  readonly svgLeakText?: string;
  readonly pngLeakText?: string;
}): string {
  const root = makeTempDir("grove-m4-01-lib-");
  const leakMention = options?.includeLeakMentionInA ?? true;
  const unsafeReason = options?.includeUnsafeRelationReasonInA ?? false;

  writeFile(
    root,
    "knowledge.config.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        libraryId: "lib-export-synth",
        name: "Library",
        articleFormatVersion: 1,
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

  // Category index for optics (D22: excluded in single-article selection)
  writeFile(
    root,
    "content/optics/index.md",
    [
      "---",
      "id: cat-optics-idx",
      "title: Optics Reference Hub",
      "language: en",
      "type: index",
      "summary: Category guide for synthetic optics articles.",
      "---",
      "",
      "# Optics Reference Hub",
      "",
      "- [Aperture Fundamentals](./art-a.md)",
      "- [Beta Secret Topic](./art-b.md)",
      "- [Shutter Mechanics](./art-c.md)",
      "",
    ].join("\n"),
  );

  // Clean SVG diagram + PNG raster in content/optics/assets/
  const svgLabel = options?.svgLeakText ?? "Aperture Diagram";
  writeFile(
    root,
    "content/optics/assets/diagram-a.svg",
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><title>${svgLabel}</title><rect width="120" height="60" fill="#eef4ef"/><text x="10" y="34">${svgLabel}</text></svg>\n`,
  );
  writeFile(
    root,
    "content/optics/assets/photo-a.png",
    buildSyntheticPng(
      options?.pngLeakText
        ? { keyword: "Comment", text: options.pngLeakText }
        : { keyword: "Comment", text: "Clean synthetic exposure chart" },
    ),
  );

  // Article A (optionally names B without linking for D01, and has relation to B & C)
  const relReasonC = unsafeReason
    ? "Pairs with Beta Secret Topic for exposure balance"
    : "Complements aperture with exposure timing";
  writeFile(
    root,
    "content/optics/art-a.md",
    [
      "---",
      "id: art-a",
      "title: Aperture Fundamentals",
      "language: en",
      "type: concept",
      "summary: Core aperture concepts and light gathering.",
      "tags:",
      "  - optics",
      "aliases:",
      "  - F-Stop Basics",
      "relations:",
      "  - kind: related",
      "    target: art-b",
      "    reason: Compare with Beta Secret Topic notes",
      "  - kind: next-steps",
      "    target: art-c",
      `    reason: ${relReasonC}`,
      "---",
      "",
      "# Aperture Fundamentals",
      "",
      "Aperture controls lens opening diameter and depth of field.",
      "",
      leakMention
        ? "In internal notes we also contrast this with Beta Secret Topic without linking."
        : "This standalone edition focuses purely on aperture mechanics.",
      "",
      "![Aperture diagram](./assets/diagram-a.svg)",
      "",
      "![Exposure chart](./assets/photo-a.png)",
      "",
    ].join("\n"),
  );

  // Article B (excluded item in D01/D02/D03/D27)
  writeFile(
    root,
    "content/optics/art-b.md",
    [
      "---",
      "id: art-b",
      "title: Beta Secret Topic",
      "language: en",
      "type: concept",
      "summary: Confidential synthetic article B.",
      "tags:",
      "  - confidential-optics",
      "aliases:",
      "  - Secret Lens Alias",
      "---",
      "",
      "# Beta Secret Topic",
      "",
      "This article must never leak into partial exports that exclude art-b.",
      "",
    ].join("\n"),
  );

  // Article C (second optics article for parallel variant / scope tests)
  writeFile(
    root,
    "content/optics/art-c.md",
    [
      "---",
      "id: art-c",
      "title: Shutter Mechanics",
      "language: en",
      "type: concept",
      "summary: Mechanical and electronic shutter behavior.",
      "tags:",
      "  - optics",
      "---",
      "",
      "# Shutter Mechanics",
      "",
      "Shutter duration controls motion blur and exposure time.",
      "",
    ].join("\n"),
  );

  // Multilingual translation group in content/probability/ (D18, D19, D20)
  writeFile(
    root,
    "content/probability/bayes-zh.md",
    [
      "---",
      "id: prob-bayes-zh",
      "title: 条件概率基础",
      "language: zh",
      "type: concept",
      "summary: 条件概率的中文主版本。",
      "translationGroupId: grp-bayes",
      "translationPrimary: true",
      "tags:",
      "  - probability",
      "---",
      "",
      "# 条件概率基础",
      "",
      "条件概率描述在已知事件发生时的更新概率。",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/probability/bayes-fr.md",
    [
      "---",
      "id: prob-bayes-fr",
      "title: Probabilité conditionnelle",
      "language: fr",
      "type: concept",
      "summary: Version française de la probabilité conditionnelle.",
      "translationGroupId: grp-bayes",
      "tags:",
      "  - probability",
      "---",
      "",
      "# Probabilité conditionnelle",
      "",
      "La probabilité conditionnelle mesure un événement sachant un autre.",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/probability/bayes-en.md",
    [
      "---",
      "id: prob-bayes-en",
      "title: Conditional Probability",
      "language: en",
      "type: concept",
      "summary: English translation of conditional probability.",
      "translationGroupId: grp-bayes",
      "tags:",
      "  - probability",
      "---",
      "",
      "# Conditional Probability",
      "",
      "Conditional probability updates likelihood given prior evidence.",
      "",
    ].join("\n"),
  );

  // Retired article record (D07: shown in full, omitted in partial)
  writeFile(
    root,
    "records/identities.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        libraryId: "lib-export-synth",
        assets: [],
        sectionMappings: [],
        retiredArticles: [
          {
            articleId: "art-retired-legacy",
            formerUrl: "/a/art-retired-legacy/",
            retiredAt: "2026-10-01T00:00:00Z",
            replacementArticleId: "art-a",
            approvalBasis: "Synthetic retirement for export test",
          },
        ],
      },
      null,
      2,
    ),
  );

  // Change history batch: includes a single-article event on art-a mentioning Beta Secret Topic (D27)
  writeFile(
    root,
    "records/changes/batch-001.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        batchId: "batch-001",
        libraryId: "lib-export-synth",
        repositoryKind: "knowledge",
        recordedAt: "2026-12-01T00:00:00Z",
        events: [
          {
            eventId: "ev-a-mentions-b",
            batchId: "batch-001",
            subjectType: "article",
            subjectId: "art-a",
            affectedArticleIds: ["art-a"],
            kind: "Updated",
            time: "2026-12-01T00:00:00Z",
            summary: "Clarified contrast against Beta Secret Topic.",
            visibility: "public",
            promotesReaderUpdate: true,
          },
          {
            eventId: "ev-c-added",
            batchId: "batch-001",
            subjectType: "article",
            subjectId: "art-c",
            affectedArticleIds: ["art-c"],
            kind: "Added",
            time: "2026-12-02T00:00:00Z",
            summary: "Published initial Shutter Mechanics article.",
            visibility: "public",
            promotesReaderUpdate: false,
          },
        ],
      },
      null,
      2,
    ),
  );

  return root;
}

describe("M4-01 grove export: scopes, dependencies, variants, leak blocking, and approval lifecycle", () => {
  it("F04 + D26: full export skips sharing approval, ignores sharing variants, and passes static output hygiene", async () => {
    const libDir = createSyntheticExportLibrary({
      includeLeakMentionInA: true,
    });
    const outDir = join(makeTempDir("grove-m4-01-full-"), "site");
    const groveHome = makeTempDir("grove-m4-01-home-");

    // Place a sharing variant for a partial scope; full export must ignore it.
    const singleScopeId = computeScopeId({
      libraryId: "lib-export-synth",
      mode: "selected",
      roots: ["art-a"],
      memberArticleIds: ["art-a"],
    });
    writeFile(
      libDir,
      `sharing/art-a/${singleScopeId}/rev-01/art-a.md`,
      [
        "---",
        "id: art-a",
        "title: Aperture Fundamentals (Variant Only Marker)",
        "language: en",
        "type: concept",
        "summary: Variant summary that must NOT appear in full export.",
        "---",
        "",
        "# Aperture Fundamentals (Variant Only Marker)",
        "",
        "Variant-only content.",
        "",
      ].join("\n"),
    );

    const cli = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      outDir,
      "--scope",
      "full",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(cli.exitCode).toBe(0);
    const parsed = JSON.parse(cli.stdout) as {
      status: string;
      approvalRequired: boolean;
      articleCount: number;
      retiredCount: number;
      hygieneReport: { ok: boolean };
    };
    expect(parsed.status).toBe("delivered");
    expect(parsed.approvalRequired).toBe(false);
    expect(parsed.articleCount).toBe(6);
    expect(parsed.retiredCount).toBe(1);
    expect(parsed.hygieneReport.ok).toBe(true);

    // Full export used published art-a, NOT the sharing variant.
    const htmlA = readFileSync(
      join(outDir, "a", "art-a", "index.html"),
      "utf8",
    );
    expect(htmlA).toContain("Aperture Fundamentals");
    expect(htmlA).not.toContain("Variant Only Marker");
    // No personal routes or management files in delivered package.
    expect(existsSync(join(outDir, "notes"))).toBe(false);
    expect(existsSync(join(outDir, "sharing"))).toBe(false);
    expect(existsSync(join(outDir, "records"))).toBe(false);
  }, 60_000);

  it("D01 + D02 + D27: blocks unlinked outside mention, approves clean variant while preserving published bytes, omits unsafe history", async () => {
    const libDir = createSyntheticExportLibrary({
      includeLeakMentionInA: true,
    });
    const outDir = join(makeTempDir("grove-m4-01-d01-"), "site");
    const groveHome = makeTempDir("grove-m4-01-home-");

    // Seed an existing full delivery at outDir to prove blocked/pending runs preserve prior target.
    const initialFull = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "full",
      groveHome,
    });
    expect(initialFull.status).toBe("delivered");
    const publishedABytesBefore = readFileSync(
      join(libDir, "content", "optics", "art-a.md"),
    );
    const publishedADigestBefore = sha256Prefixed(publishedABytesBefore);

    // D01: Selecting only art-a blocks because art-a names "Beta Secret Topic" without linking.
    const blockedCli = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      outDir,
      "--scope",
      "selected",
      "--id",
      "art-a",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(blockedCli.exitCode).toBe(2);
    const blocked = JSON.parse(blockedCli.stdout) as {
      status: string;
      scopeId: string;
      leakFindings: { kind: string; targetArticleId: string | null }[];
      dependencyReport: {
        explicitInclusionCandidates: { articleId: string; reasons: string[] }[];
        outOfScopeCategoryIndexes: { categoryIndexId: string }[];
        assets: { sourceRelativePath: string }[];
      };
      priorTarget: {
        existed: boolean;
        preserved: boolean;
        priorScopeId: string | null;
      };
    };
    expect(blocked.status).toBe("blocked");
    expect(
      blocked.leakFindings.some(
        (f) =>
          f.kind === "out-of-scope-mention" && f.targetArticleId === "art-b",
      ),
    ).toBe(true);
    // Scoped dependency report enumerates relations & parent index without auto-expanding.
    expect(
      blocked.dependencyReport.outOfScopeCategoryIndexes.map(
        (c) => c.categoryIndexId,
      ),
    ).toContain("cat-optics-idx");
    expect(
      blocked.dependencyReport.assets.map((a) => a.sourceRelativePath),
    ).toEqual([
      "content/optics/assets/diagram-a.svg",
      "content/optics/assets/photo-a.png",
    ]);
    // Prior full delivery remained untouched.
    expect(blocked.priorTarget.preserved).toBe(true);
    expect(blocked.priorTarget.priorScopeId).toBe(initialFull.scopeId);
    expect(existsSync(join(outDir, "a", "art-b", "index.html"))).toBe(true);

    // D02: Create an independent sharing variant removing B's name; published art-a stays untouched.
    writeFile(
      libDir,
      `sharing/art-a/${blocked.scopeId}/rev-01/art-a.md`,
      [
        "---",
        "id: art-a",
        "title: Aperture Fundamentals",
        "language: en",
        "type: concept",
        "summary: Core aperture concepts and light gathering.",
        "tags:",
        "  - optics",
        "aliases:",
        "  - F-Stop Basics",
        "---",
        "",
        "# Aperture Fundamentals",
        "",
        "Aperture controls lens opening diameter and depth of field.",
        "",
        "This reviewed sharing variant contains zero unselected references.",
        "",
        "![Aperture diagram](./assets/diagram-a.svg)",
        "",
        "![Exposure chart](./assets/photo-a.png)",
        "",
      ].join("\n"),
    );

    // First run with clean variant -> pending-approval (exit 3), prior outDir STILL preserved.
    const pendingCli = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      outDir,
      "--scope",
      "selected",
      "--id",
      "art-a",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(pendingCli.exitCode).toBe(3);
    const pending = JSON.parse(pendingCli.stdout) as {
      status: string;
      candidate: {
        candidateDigest: string;
        variantBindings: { sourceKind: string; variantRevision?: string }[];
      };
      candidateDir: string;
      approvalVerification: { valid: boolean; reason: string };
      priorTarget: { preserved: boolean };
    };
    expect(pending.status).toBe("pending-approval");
    expect(pending.approvalVerification.valid).toBe(false);
    expect(pending.approvalVerification.reason).toBe("missing-approval");
    expect(pending.candidate.variantBindings).toHaveLength(1);
    expect(pending.candidate.variantBindings[0]!.sourceKind).toBe("variant");
    expect(pending.candidate.variantBindings[0]!.variantRevision).toBe(
      "rev-01",
    );
    expect(existsSync(pending.candidateDir)).toBe(true);
    expect(pending.priorTarget.preserved).toBe(true);
    expect(existsSync(join(outDir, "a", "art-b", "index.html"))).toBe(true);

    const reportPath = process.env["GROVE_M4_01_CANDIDATE_JSON"];
    if (reportPath) {
      writeFileSync(
        reportPath,
        JSON.stringify(
          {
            candidateId: "m4-01-20261231-v1",
            publishedArticleADigest: publishedADigestBefore,
            blockedBeforeVariant: {
              status: blocked.status,
              scopeId: blocked.scopeId,
              leakFindings: blocked.leakFindings,
              dependencyReport: blocked.dependencyReport,
            },
            selectedCandidateWithVariant: JSON.parse(pendingCli.stdout),
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
    }

    // Wrong digest must be rejected with exit 1 and preserve outDir.
    const badApprove = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      outDir,
      "--scope",
      "selected",
      "--id",
      "art-a",
      "--grove-home",
      groveHome,
      "--approve-candidate",
      "sha256:" + "0".repeat(64),
      "--json",
    ]);
    expect(badApprove.exitCode).toBe(1);
    expect(existsSync(join(outDir, "a", "art-b", "index.html"))).toBe(true);

    // Exact candidate digest binds approval and delivers cleanly.
    const deliveredCli = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      outDir,
      "--scope",
      "selected",
      "--id",
      "art-a",
      "--grove-home",
      groveHome,
      "--approve-candidate",
      pending.candidate.candidateDigest,
      "--json",
    ]);
    expect(deliveredCli.exitCode).toBe(0);
    const delivered = JSON.parse(deliveredCli.stdout) as {
      status: string;
      articleCount: number;
      retiredCount: number;
      approvalPath: string;
    };
    expect(delivered.status).toBe("delivered");
    expect(delivered.articleCount).toBe(1);
    expect(delivered.retiredCount).toBe(0);

    // Published art-a bytes are strictly unchanged (D02).
    const publishedADigestAfter = sha256Prefixed(
      readFileSync(join(libDir, "content", "optics", "art-a.md")),
    );
    expect(publishedADigestAfter).toBe(publishedADigestBefore);

    // Approval file exists externally in records/approvals/{scopeId}.json and passes schema.
    const approvalPath = getApprovalRecordPath(libDir, blocked.scopeId);
    expect(existsSync(approvalPath)).toBe(true);
    const approvalRec = parseApprovalRecord(
      JSON.parse(readFileSync(approvalPath, "utf8")) as unknown,
      approvalPath,
    );
    expect(approvalRec.reviewerConfirmed).toBe(true);
    expect(approvalRec.selectionMode).toBe("selected");
    expect(approvalRec.memberArticleIds).toEqual(["art-a"]);

    // Delivered output has zero B identifiers, zero retired routes, zero parent index ID (D22),
    // and omits unsafe single-article history mentioning B (D27).
    expect(existsSync(join(outDir, "a", "art-a", "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "a", "art-b", "index.html"))).toBe(false);
    expect(existsSync(join(outDir, "c", "cat-optics-idx", "index.html"))).toBe(
      false,
    );
    expect(
      existsSync(join(outDir, "a", "art-retired-legacy", "index.html")),
    ).toBe(false);
    const changelogHtml = readFileSync(
      join(outDir, "changelog", "index.html"),
      "utf8",
    );
    expect(changelogHtml).toContain(HISTORY_OMITTED_MESSAGE);
    expect(changelogHtml).not.toContain("Beta Secret Topic");
    expect(changelogHtml).not.toContain("art-b");

    // Tree payload has exactly one art-a and member-only optics folder (D02, D22).
    const manifest = JSON.parse(
      readFileSync(join(outDir, "_grove", "manifest.json"), "utf8"),
    ) as { assets: { tree: string } };
    const treeFile = manifest.assets.tree.replace(/^\/_grove\//, "");
    const treeJson = JSON.parse(
      readFileSync(join(outDir, "_grove", treeFile), "utf8"),
    ) as {
      topicCount: number;
      versionCount: number;
      categories: { categoryPath: string; categoryIndexId: string | null }[];
    };
    expect(treeJson.topicCount).toBe(1);
    expect(treeJson.versionCount).toBe(1);
    expect(treeJson.categories[0]!.categoryPath).toBe("optics");
    expect(treeJson.categories[0]!.categoryIndexId).toBeNull();

    // Re-running with identical inputs reuses the valid approval automatically!
    const reused = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
    });
    expect(reused.status).toBe("delivered");
    expect(reused.approvalVerification?.valid).toBe(true);
    expect(reused.approvalVerification?.reason).toBe("valid");
  }, 90_000);

  it("D03 + D26: scope change, image byte change, restored source bytes, and missing sequence history all invalidate approval", async () => {
    const libDir = createSyntheticExportLibrary({
      includeLeakMentionInA: false,
    });
    const outDir = join(makeTempDir("grove-m4-01-d03-"), "site");
    const groveHome = makeTempDir("grove-m4-01-home-");

    // 1. Approve and deliver A + C (published inputs, binding even unchanged published input per D26).
    const pendingAC = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a", "art-c"],
      groveHome,
    });
    expect(pendingAC.status).toBe("pending-approval");
    expect(
      pendingAC.variantBindings.every((b) => b.sourceKind === "published"),
    ).toBe(true);

    const deliveredAC = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a", "art-c"],
      groveHome,
      approveCandidateDigest: pendingAC.candidate!.candidateDigest,
    });
    expect(deliveredAC.status).toBe("delivered");

    // 2. D03: Reduce scope from A+C to A only -> requires fresh approval (distinct scopeId).
    const reducedA = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
    });
    expect(reducedA.status).toBe("pending-approval");
    expect(reducedA.approvalVerification?.reason).toBe("missing-approval");
    expect(reducedA.priorTarget.preserved).toBe(true);

    // Approve A only.
    const deliveredA = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
      approveCandidateDigest: reducedA.candidate!.candidateDigest,
    });
    expect(deliveredA.status).toBe("delivered");

    // 3. D03: Change in-scope image bytes with same scope -> invalidates approval!
    const pngPath = join(libDir, "content", "optics", "assets", "photo-a.png");
    writeFileSync(
      pngPath,
      buildSyntheticPng({
        keyword: "Comment",
        text: "Clean updated exposure chart v2",
      }),
    );
    const afterImageChange = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
    });
    expect(afterImageChange.status).toBe("pending-approval");
    expect(afterImageChange.approvalVerification?.reason).toBe(
      "image-sequence-changed",
    );

    // Verify change-sequences.json in $GROVE_HOME matches frozen schema.
    const seqPath = getChangeSequencesPath(groveHome, "lib-export-synth");
    const seqRecord = parseChangeSequencesRecord(
      JSON.parse(readFileSync(seqPath, "utf8")) as unknown,
      seqPath,
    );
    expect(seqRecord.imageChangeSequence).toBe(2);

    // Re-approve after image change.
    const reapprovedAfterImg = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
      approveCandidateDigest: afterImageChange.candidate!.candidateDigest,
    });
    expect(reapprovedAfterImg.status).toBe("delivered");

    // 4. D26: Change source bytes of art-a, observe, then RESTORE exact original bytes.
    // Monotonic sequence must advance (never rewind), invalidating the prior approval!
    const artAPath = join(libDir, "content", "optics", "art-a.md");
    const originalABytes = readFileSync(artAPath);
    writeFileSync(
      artAPath,
      originalABytes.toString("utf8") + "\nTemporary extra sentence.\n",
      "utf8",
    );
    const afterEdit = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
    });
    expect(afterEdit.status).toBe("pending-approval");
    expect(afterEdit.approvalVerification?.reason).toBe(
      "source-sequence-changed",
    );

    // Restore exact original bytes of art-a.
    writeFileSync(artAPath, originalABytes);
    const afterRestore = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome,
    });
    expect(afterRestore.status).toBe("pending-approval");
    expect(afterRestore.approvalVerification?.reason).toBe(
      "source-sequence-changed",
    );
    const seqAfterRestore = parseChangeSequencesRecord(
      JSON.parse(readFileSync(seqPath, "utf8")) as unknown,
      seqPath,
    );
    expect(seqAfterRestore.sourceChangeSequence).toBe(3);

    // 5. Missing $GROVE_HOME sequence history cannot reuse prior approval.
    const freshGroveHome = makeTempDir("grove-m4-01-fresh-home-");
    const withoutHistory = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["art-a", "art-c"],
      groveHome: freshGroveHome,
    });
    expect(withoutHistory.status).toBe("pending-approval");
    expect(withoutHistory.approvalVerification?.reason).toBe(
      "missing-sequence-history",
    );
  }, 120_000);

  it("D18 + D19 + D20 + D22: multilingual single-selection, non-primary filtered group, and category subtree export", async () => {
    const libDir = createSyntheticExportLibrary({
      includeLeakMentionInA: false,
    });
    const outDir = join(makeTempDir("grove-m4-01-lang-"), "site");
    const groveHome = makeTempDir("grove-m4-01-home-");

    // D18 + D19: Single English translation selection excludes zh & fr siblings and hides switcher.
    const pendingEn = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["prob-bayes-en"],
      groveHome,
    });
    expect(pendingEn.status).toBe("pending-approval");
    expect(
      pendingEn.dependencyReport.outOfScopeTranslations
        .map((t) => t.outOfScopeArticleId)
        .sort(),
    ).toEqual(["prob-bayes-fr", "prob-bayes-zh"]);

    const deliveredEn = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["prob-bayes-en"],
      groveHome,
      approveCandidateDigest: pendingEn.candidate!.candidateDigest,
    });
    expect(deliveredEn.status).toBe("delivered");
    const enHtml = readFileSync(
      join(outDir, "a", "prob-bayes-en", "index.html"),
      "utf8",
    );
    expect(enHtml).toContain("Conditional Probability");
    expect(enHtml).not.toContain("prob-bayes-zh");
    expect(enHtml).not.toContain("prob-bayes-fr");
    expect(enHtml).not.toContain("条件概率基础");
    expect(enHtml).not.toContain("Probabilité conditionnelle");

    // D20: Filtered translation group without primary (en + fr only) selects ascending language tag (en).
    const pendingNonPrimary = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["prob-bayes-fr", "prob-bayes-en"],
      groveHome,
    });
    expect(pendingNonPrimary.status).toBe("pending-approval");
    const deliveredNonPrimary = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "selected",
      memberArticleIds: ["prob-bayes-fr", "prob-bayes-en"],
      groveHome,
      approveCandidateDigest: pendingNonPrimary.candidate!.candidateDigest,
    });
    expect(deliveredNonPrimary.status).toBe("delivered");
    const manifestNP = JSON.parse(
      readFileSync(join(outDir, "_grove", "manifest.json"), "utf8"),
    ) as { assets: { tree: string } };
    const treeNP = JSON.parse(
      readFileSync(
        join(
          outDir,
          "_grove",
          manifestNP.assets.tree.replace(/^\/_grove\//, ""),
        ),
        "utf8",
      ),
    ) as {
      categories: {
        topics: {
          defaultArticleId: string;
          versions: { articleId: string }[];
        }[];
      }[];
    };
    const topicNP = treeNP.categories[0]!.topics[0]!;
    expect(topicNP.defaultArticleId).toBe("prob-bayes-en");
    expect(topicNP.versions.map((v) => v.articleId)).toEqual([
      "prob-bayes-en",
      "prob-bayes-fr",
    ]);

    // D19: Category export follows physical subtree `probability` only.
    const pendingCat = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "category",
      roots: ["probability"],
      groveHome,
    });
    expect(pendingCat.status).toBe("pending-approval");
    expect(pendingCat.memberArticleIds).toEqual([
      "prob-bayes-en",
      "prob-bayes-fr",
      "prob-bayes-zh",
    ]);
    const deliveredCat = await exportStaticPackage({
      libraryDir: libDir,
      outDir,
      mode: "category",
      roots: ["probability"],
      groveHome,
      approveCandidateDigest: pendingCat.candidate!.candidateDigest,
    });
    expect(deliveredCat.status).toBe("delivered");
    expect(existsSync(join(outDir, "a", "prob-bayes-zh", "index.html"))).toBe(
      true,
    );
    expect(existsSync(join(outDir, "a", "art-a", "index.html"))).toBe(false);
  }, 120_000);

  it("D27 + image metadata & SVG text scanning: blocks unsafe relation rationale, SVG text leak, and PNG tEXt leak", async () => {
    // 1. Unsafe in-scope relation rationale mentioning excluded Beta Secret Topic (D27)
    const libUnsafeRel = createSyntheticExportLibrary({
      includeLeakMentionInA: false,
      includeUnsafeRelationReasonInA: true,
    });
    const out1 = join(makeTempDir("grove-m4-01-rel-"), "site");
    const home1 = makeTempDir("grove-m4-01-home1-");
    const resRel = await exportStaticPackage({
      libraryDir: libUnsafeRel,
      outDir: out1,
      mode: "selected",
      memberArticleIds: ["art-a", "art-c"],
      groveHome: home1,
    });
    expect(resRel.status).toBe("blocked");
    expect(
      resRel.leakFindings.some(
        (f) =>
          f.kind === "out-of-scope-relation-reason" &&
          f.targetArticleId === "art-b",
      ),
    ).toBe(true);

    // 2. SVG <text>/<title> leaking excluded article title
    const libSvgLeak = createSyntheticExportLibrary({
      includeLeakMentionInA: false,
      svgLeakText: "Diagram referencing Beta Secret Topic",
    });
    const out2 = join(makeTempDir("grove-m4-01-svg-"), "site");
    const home2 = makeTempDir("grove-m4-01-home2-");
    const resSvg = await exportStaticPackage({
      libraryDir: libSvgLeak,
      outDir: out2,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome: home2,
    });
    expect(resSvg.status).toBe("blocked");
    expect(
      resSvg.leakFindings.some(
        (f) => f.kind === "svg-text-leak" && f.targetArticleId === "art-b",
      ),
    ).toBe(true);

    // 3. PNG embedded tEXt chunk leaking excluded article title (without OCR)
    const pngBuf = buildSyntheticPng({
      keyword: "Description",
      text: "Captured from Beta Secret Topic",
    });
    expect(
      extractImageEmbeddedMetadata(pngBuf, "photo.png").join(" "),
    ).toContain("Beta Secret Topic");

    const libPngLeak = createSyntheticExportLibrary({
      includeLeakMentionInA: false,
      pngLeakText: "Captured from Beta Secret Topic",
    });
    const out3 = join(makeTempDir("grove-m4-01-png-"), "site");
    const home3 = makeTempDir("grove-m4-01-home3-");
    const resPng = await exportStaticPackage({
      libraryDir: libPngLeak,
      outDir: out3,
      mode: "selected",
      memberArticleIds: ["art-a"],
      groveHome: home3,
    });
    expect(resPng.status).toBe("blocked");
    expect(
      resPng.leakFindings.some(
        (f) =>
          f.kind === "image-metadata-leak" && f.targetArticleId === "art-b",
      ),
    ).toBe(true);
  }, 90_000);

  it("D26 parallel variants + negative controls: unsafe target dir, nested output, and dependency recomputation", async () => {
    const libDir = createSyntheticExportLibrary({
      includeLeakMentionInA: true,
    });
    const library = loadKnowledgeLibrary(libDir);

    // Parallel variants for two distinct scopes of art-a.
    const scopeA = computeScopeId({
      libraryId: "lib-export-synth",
      mode: "selected",
      roots: ["art-a"],
      memberArticleIds: ["art-a"],
    });
    const scopeAC = computeScopeId({
      libraryId: "lib-export-synth",
      mode: "selected",
      roots: ["art-a", "art-c"],
      memberArticleIds: ["art-a", "art-c"],
    });
    writeFile(
      libDir,
      `sharing/art-a/${scopeA}/rev-01/art-a.md`,
      "---\nid: art-a\ntitle: Aperture Fundamentals\nlanguage: en\ntype: concept\nsummary: Scope A variant.\n---\n\nScope A variant body.\n",
    );
    writeFile(
      libDir,
      `sharing/art-a/${scopeAC}/rev-02/art-a.md`,
      "---\nid: art-a\ntitle: Aperture Fundamentals\nlanguage: en\ntype: concept\nsummary: Scope AC variant.\n---\n\nScope AC variant body.\n",
    );

    const analysisA = analyzeExportScope(library, {
      mode: "selected",
      memberArticleIds: ["art-a"],
    });
    const analysisAC = analyzeExportScope(library, {
      mode: "selected",
      memberArticleIds: ["art-a", "art-c"],
    });
    expect(analysisA.variantBindings[0]!.variantRevision).toBe("rev-01");
    expect(
      analysisAC.variantBindings.find((b) => b.articleId === "art-a")!
        .variantRevision,
    ).toBe("rev-02");
    expect(
      analysisA.explicitInclusionCandidates.some(
        (c) => c.articleId === "art-c",
      ),
    ).toBe(false);
    // Recomputing with expanded scope updates memberArticleIds cleanly.
    expect(analysisAC.memberArticleIds).toEqual(["art-a", "art-c"]);

    // Negative control 1: non-empty unknown target directory without .grove-build-marker.json
    const unknownOut = makeTempDir("grove-m4-01-unknown-");
    writeFileSync(join(unknownOut, "user-file.txt"), "keep me");
    const errUnknown = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      unknownOut,
      "--scope",
      "full",
      "--json",
    ]);
    expect(errUnknown.exitCode).toBe(1);
    expect(errUnknown.stderr).toContain("UNSAFE_TARGET_DIR");
    expect(readFileSync(join(unknownOut, "user-file.txt"), "utf8")).toBe(
      "keep me",
    );
    expect(existsSync(join(unknownOut, BUILD_MARKER_FILE))).toBe(false);

    // Negative control 2: output directory nested inside library directory
    const nestedOut = join(libDir, "dist-nested");
    const errNested = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      nestedOut,
      "--scope",
      "full",
      "--json",
    ]);
    expect(errNested.exitCode).toBe(1);
    expect(errNested.stderr).toContain("UNSAFE_TARGET_DIR");
  });
});
