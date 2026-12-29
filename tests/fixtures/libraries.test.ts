import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import {
  validateApprovalRecord,
  validateChangeBatchRecord,
  validateExceptionRecord,
  validateFavorites,
  validateIdentitiesRecord,
  validateKnowledgeConfig,
  validateNoteRecord,
  validateSourceBatchRecord,
  validateTranslationsRecord,
} from "../schemas/validators.js";
import {
  FIXTURE_SET_VERSION,
  type FixtureManifest,
  generateSyntheticFixtures,
} from "./generate-libraries.js";

const FIXTURES_ROOT = "tests/fixtures";
const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, "utf8")) as unknown;
const sha256File = (path: string) =>
  "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");

function checkMarkdownAssetsExist(mdPath: string): string[] {
  const text = readFileSync(mdPath, "utf8");
  const missing: string[] = [];
  for (const [, target] of text.matchAll(/!\[[^\]]*\]\(([^)#\s]+)\)/g)) {
    if (!target) continue;
    const resolved = join(dirname(mdPath), target);
    if (!existsSync(resolved)) missing.push(target);
  }
  return missing;
}

function verifyManifestAgainstRoot(
  manifest: FixtureManifest,
  root: string,
): void {
  for (const entry of manifest.files) {
    const target = join(root, entry.relativePath);
    assert(existsSync(target), "Missing fixture file " + entry.relativePath);
    const bytes = readFileSync(target);
    assert.equal(
      bytes.byteLength,
      entry.byteCount,
      "Byte count mismatch for " + entry.relativePath,
    );
    const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
    assert.equal(
      digest,
      entry.sha256,
      "Digest mismatch for " + entry.relativePath,
    );
  }
}

test("fixture generator is byte-for-byte deterministic and matches checked-in manifest", () => {
  const checkedIn = readJson(
    join(FIXTURES_ROOT, "manifests/libraries-manifest.json"),
  ) as FixtureManifest;
  expect(checkedIn.fixtureSetVersion).toBe(FIXTURE_SET_VERSION);
  verifyManifestAgainstRoot(checkedIn, FIXTURES_ROOT);

  const tempDir = mkdtempSync(join(tmpdir(), "grove-m0-03-"));
  try {
    const regenerated = generateSyntheticFixtures(tempDir);
    expect(regenerated).toEqual(checkedIn);
    verifyManifestAgainstRoot(regenerated, tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("all synthetic library and personal JSON records satisfy frozen M0-02 schemas", () => {
  const alpha = join(FIXTURES_ROOT, "libraries/lib-alpha");
  const beta = join(FIXTURES_ROOT, "libraries/lib-beta");
  const alphaPersonal = join(FIXTURES_ROOT, "personal/lib-alpha-personal");
  const betaPersonal = join(FIXTURES_ROOT, "personal/lib-beta-personal");

  expect(
    validateKnowledgeConfig(readJson(join(alpha, "knowledge.config.json"))).ok,
  ).toBe(true);
  expect(
    validateKnowledgeConfig(readJson(join(beta, "knowledge.config.json"))).ok,
  ).toBe(true);
  expect(
    validateIdentitiesRecord(readJson(join(alpha, "records/identities.json")))
      .ok,
  ).toBe(true);
  expect(
    validateIdentitiesRecord(readJson(join(beta, "records/identities.json")))
      .ok,
  ).toBe(true);
  expect(
    validateTranslationsRecord(
      readJson(join(alpha, "records/translations.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateTranslationsRecord(
      readJson(join(beta, "records/translations.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateSourceBatchRecord(
      readJson(join(alpha, "records/sources/batch-001.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateChangeBatchRecord(
      readJson(join(alpha, "records/changes/batch-init-001.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateChangeBatchRecord(
      readJson(join(beta, "records/changes/batch-beta-001.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateExceptionRecord(
      readJson(join(alpha, "records/exceptions/kb-lens-guide.json")),
    ).ok,
  ).toBe(true);
  expect(
    validateApprovalRecord(
      readJson(join(alpha, "records/approvals/scope-field-only.json")),
    ).ok,
  ).toBe(true);

  expect(
    validateFavorites(readJson(join(alphaPersonal, "favorites.json"))).ok,
  ).toBe(true);
  expect(
    validateFavorites(readJson(join(betaPersonal, "favorites.json"))).ok,
  ).toBe(true);
  expect(
    validateChangeBatchRecord(
      readJson(join(alphaPersonal, "records/changes/pbatch-001.json")),
    ).ok,
  ).toBe(true);

  const noteFiles = [
    join(alphaPersonal, "active/kb-aperture/note-a-001.json"),
    join(alphaPersonal, "active/kb-aperture/note-a-002.json"),
    join(alphaPersonal, "active/kb-aperture/note-a-003.json"),
    join(alphaPersonal, "withdrawn/kb-aperture/note-a-004.json"),
    join(alphaPersonal, "archive/2026/note-a-005.json"),
    join(alphaPersonal, "archive/2026/note-a-006.json"),
    join(betaPersonal, "active/kb-aperture/note-b-001.json"),
  ];
  for (const noteFile of noteFiles) {
    // Program-only validation; never print raw note payloads on failure.
    const valid = validateNoteRecord(readJson(noteFile)).ok;
    expect(valid, "schema check for " + noteFile).toBe(true);
  }
  const protectedNote = readJson(
    join(alphaPersonal, "active/kb-aperture/note-a-003.json"),
  ) as { agentKeepOut?: boolean };
  expect(protectedNote.agentKeepOut).toBe(true);
});

test("dual libraries cover shared IDs, distinct configs, multilingual text and controls", () => {
  const alphaCfg = readJson(
    join(FIXTURES_ROOT, "libraries/lib-alpha/knowledge.config.json"),
  ) as { libraryId: string; readingParameters: { frWordsPerMin: number } };
  const betaCfg = readJson(
    join(FIXTURES_ROOT, "libraries/lib-beta/knowledge.config.json"),
  ) as { libraryId: string; readingParameters: { frWordsPerMin: number } };
  expect(alphaCfg.libraryId).toBe("lib-alpha");
  expect(betaCfg.libraryId).toBe("lib-beta");
  expect(alphaCfg.libraryId).not.toBe(betaCfg.libraryId);
  expect(alphaCfg.readingParameters.frWordsPerMin).not.toBe(
    betaCfg.readingParameters.frWordsPerMin,
  );

  // Shared articleId kb-aperture has distinct bodies across libraries.
  const alphaAperture = readFileSync(
    join(FIXTURES_ROOT, "libraries/lib-alpha/content/optics/aperture.md"),
    "utf8",
  );
  const betaAperture = readFileSync(
    join(FIXTURES_ROOT, "libraries/lib-beta/content/acoustics/aperture.md"),
    "utf8",
  );
  expect(alphaAperture).toContain("id: kb-aperture");
  expect(betaAperture).toContain("id: kb-aperture");
  expect(betaAperture).toContain("BetaAcousticApertureTerm");
  expect(alphaAperture).not.toContain("BetaAcousticApertureTerm");

  // Missing index.md cases (member-only folder & D22 missing home feature).
  expect(
    existsSync(
      join(FIXTURES_ROOT, "libraries/lib-alpha/content/field-notes/index.md"),
    ),
  ).toBe(false);
  expect(
    existsSync(join(FIXTURES_ROOT, "libraries/lib-beta/content/index.md")),
  ).toBe(false);

  // Multilingual mixed text, emoji, combining accents and French accent pairs.
  const dofZh = readFileSync(
    join(
      FIXTURES_ROOT,
      "libraries/lib-alpha/content/optics/depth-of-field-zh.md",
    ),
    "utf8",
  );
  expect(dofZh).toContain("甲😀乙");
  expect(dofZh).toContain("e\u0301cole");
  expect(dofZh).toContain("école");

  const bayesMixed = readFileSync(
    join(
      FIXTURES_ROOT,
      "libraries/lib-alpha/content/probability/trilingual-bayes.md",
    ),
    "utf8",
  );
  expect(bayesMixed).toContain("条件概率");
  expect(bayesMixed).toContain("Bayes");
  expect(bayesMixed).toContain("probabilité conditionnelle");

  // Published optics article assets resolve cleanly.
  expect(
    checkMarkdownAssetsExist(
      join(FIXTURES_ROOT, "libraries/lib-alpha/content/optics/aperture.md"),
    ),
  ).toEqual([]);
  expect(
    checkMarkdownAssetsExist(
      join(
        FIXTURES_ROOT,
        "libraries/lib-alpha/content/optics/lens-guide/index.md",
      ),
    ),
  ).toEqual([]);

  // Selection anchor code-point offsets match the exact quoted span in aperture.md.
  const highlightNote = readJson(
    join(
      FIXTURES_ROOT,
      "personal/lib-alpha-personal/active/kb-aperture/note-a-002.json",
    ),
  ) as {
    initialAnchor: {
      startOffset: number;
      endOffset: number;
      selectedText: string;
      prefixContext: string;
      suffixContext: string;
    };
  };
  const anchor = highlightNote.initialAnchor;
  const quotedLine = alphaAperture
    .split("\n")
    .find((line) =>
      line.startsWith(anchor.prefixContext + anchor.selectedText),
    );
  expect(quotedLine).toBeTruthy();
  const points = Array.from(quotedLine!);
  expect(points.slice(anchor.startOffset, anchor.endOffset).join("")).toBe(
    anchor.selectedText,
  );
  expect(quotedLine!).toContain(anchor.selectedText + anchor.suffixContext);

  // Long (~7 min) vs Read Later quick (~4 min) and short page size distinctions.
  const lensLen = readFileSync(
    join(
      FIXTURES_ROOT,
      "libraries/lib-alpha/content/optics/lens-guide/index.md",
    ),
    "utf8",
  ).length;
  const quickLen = readFileSync(
    join(FIXTURES_ROOT, "libraries/lib-alpha/content/optics/exposure-quick.md"),
    "utf8",
  ).length;
  const shortLen = readFileSync(
    join(
      FIXTURES_ROOT,
      "libraries/lib-alpha/content/probability/shared-title.md",
    ),
    "utf8",
  ).length;
  expect(lensLen).toBeGreaterThan(quickLen * 1.5);
  expect(lensLen).toBeGreaterThan(shortLen * 10);

  // Digest alignment for loose intake sources.
  const srcBatch = readJson(
    join(FIXTURES_ROOT, "libraries/lib-alpha/records/sources/batch-001.json"),
  ) as { sources: Array<{ originalRelativePath: string; digest: string }> };
  for (const s of srcBatch.sources) {
    expect(
      sha256File(
        join(FIXTURES_ROOT, "libraries/lib-alpha", s.originalRelativePath),
      ),
    ).toBe(s.digest);
  }
});

test("negative controls detect invalid config, missing images and tampered manifest digests", () => {
  expect(
    validateKnowledgeConfig(
      readJson(
        join(
          FIXTURES_ROOT,
          "controls/invalid-published/invalid-knowledge-config.json",
        ),
      ),
    ).ok,
  ).toBe(false);

  expect(
    checkMarkdownAssetsExist(
      join(FIXTURES_ROOT, "controls/invalid-published/missing-image.md"),
    ),
  ).toEqual(["assets/missing-figure.svg"]);

  expect(
    checkMarkdownAssetsExist(
      join(FIXTURES_ROOT, "libraries/lib-alpha/drafts/missing-image-draft.md"),
    ),
  ).toEqual(["assets/does-not-exist.png"]);

  const manifest = readJson(
    join(FIXTURES_ROOT, "manifests/libraries-manifest.json"),
  ) as FixtureManifest;
  const tampered: FixtureManifest = {
    ...manifest,
    files: manifest.files.map((entry, i) =>
      i === 0 ? { ...entry, sha256: "sha256:" + "0".repeat(64) } : entry,
    ),
  };
  expect(() => verifyManifestAgainstRoot(tampered, FIXTURES_ROOT)).toThrow(
    /Digest mismatch/,
  );
});
