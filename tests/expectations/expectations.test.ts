import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const baseDir = "tests/expectations";
const readRaw = (file: string) => readFileSync(join(baseDir, file), "utf8");
const readJson = <T>(file: string): T => JSON.parse(readRaw(file)) as T;

interface ManifestDataset {
  id: string;
  file: string;
  covers: string[];
}

interface Manifest {
  expectationSetVersion: string;
  frozenDate: string;
  contracts: Record<string, string>;
  schemaVersions: {
    knowledge: number;
    personal: number;
    articleFormat: number;
    textVersion: string;
  };
  evidenceFormat: {
    evidenceIdPattern: string;
    allowedStatuses: string[];
    requiredFields: string[];
    requiredEnvironmentFields: string[];
    requiredRunFields: string[];
  };
  datasets: ManifestDataset[];
}

interface ReadingRates {
  zhCharsPerMin: number;
  enWordsPerMin: number;
  frWordsPerMin: number;
  codeNonBlankLinesPerMin: number;
  displayMathSeconds: number;
  ordinaryFigureSeconds: number;
  complexFigureSeconds: number;
}

interface ReadingCalc {
  id: string;
  ratesOverride?: Partial<ReadingRates>;
  zhChars: number;
  enWords: number;
  frWords: number;
  codeNonBlankLines: number;
  displayMathCount: number;
  ordinaryFigures: number;
  complexFigures: number;
  expectedSeconds: number;
}

interface ContentExpectations {
  entityIdRules: {
    pattern: string;
    validSamples: string[];
    invalidSamples: Array<{ value: string; reason: string }>;
  };
  unicodeCoordinates: {
    samples: Array<{
      id: string;
      text?: string;
      totalCodePoints?: number;
      totalUtf16Units?: number;
      targets?: Array<{
        substring: string;
        codePointRange: [number, number];
        utf16Range: [number, number];
      }>;
      nfdText?: string;
      nfdCodePoints?: number;
      nfcText?: string;
      nfcCodePoints?: number;
    }>;
    invalidControls: Array<{ id: string; expectedOutcome?: string }>;
  };
  readingBudgets: {
    defaultRates: ReadingRates;
    calculations: ReadingCalc[];
    typeLimits: {
      boundaryControls: Array<{ caseId: string; expected: string }>;
    };
  };
  f02NegativeControls: Array<{ id: string; expected: string }>;
}

interface SearchExpectations {
  expectationSetVersion: string;
  rankingContract: {
    accentTiers: string[];
    matchTiers: string[];
  };
  queries: Array<{
    id: string;
    query: string;
    canonicalForm?: string;
    expectedEquivalentTo?: string;
    expectedOrdering?: Array<{ text: string; accentTier: string }>;
    expectedRequiredTargets?: Array<{
      articleId: string;
      blockKind: string;
      accentTier: string;
    }>;
    expectedOrderedTopHits?: Array<{
      articleId: string;
      blockKind: string;
      matchTier: string;
      accentTier: string;
    }>;
  }>;
  negativeControls: Array<{ id: string }>;
  navigationAndPositions: Array<{ id: string }>;
}

interface ProtectionExpectations {
  categories: Array<{
    category: string;
    bodyRequired: boolean;
    queueEligible: boolean;
  }>;
  syntheticProtectedTokens: string[];
  protectionScenarios: Array<{
    id: string;
    expectedLeaks?: number;
  }>;
  idempotencyAndErrors: {
    statusCodes: Record<string, number>;
  };
}

interface ReaderToolsExpectations {
  staticModeCount: number;
  personalModeCount: number;
  tools: Array<{
    id: string;
    name: string;
    parentCases: string[];
    modes: string[];
    negativeControl: string;
  }>;
}

interface D38D39Expectations {
  d38VisualAndMotion: {
    coreViewports: Array<{ width: number; height: number }>;
    edgeWidthsCssPx: number[];
    stationaryAxisMaxPeakCssPx: number;
    motionSampling: {
      transientJumpCounterexample: {
        injectedPeakDeltaYCssPx: number;
        finalDeltaYCssPx: number;
        maxAllowedPeakCssPx: number;
        expectedVerdict: string;
      };
    };
  };
  d39LoadAndPerformance: {
    datasetArticleCounts: number[];
    investigationThresholds: {
      warmSearchP95Ms: number;
      singleSaveP95Ms: number;
    };
  };
}

function computeReadingSeconds(calc: ReadingCalc, base: ReadingRates): number {
  const rates: ReadingRates = { ...base, ...calc.ratesOverride };
  return (
    (calc.zhChars / rates.zhCharsPerMin) * 60 +
    (calc.enWords / rates.enWordsPerMin) * 60 +
    (calc.frWords / rates.frWordsPerMin) * 60 +
    (calc.codeNonBlankLines / rates.codeNonBlankLinesPerMin) * 60 +
    calc.displayMathCount * rates.displayMathSeconds +
    calc.ordinaryFigures * rates.ordinaryFigureSeconds +
    calc.complexFigures * rates.complexFigureSeconds
  );
}

function verifyCodePointRange(
  text: string,
  range: [number, number],
  expectedSubstring: string,
) {
  const points = Array.from(text);
  const [start, end] = range;
  assert(
    start >= 0 && end >= start && end <= points.length,
    "Invalid code point range",
  );
  assert.equal(points.slice(start, end).join(""), expectedSubstring);
}

function verifyRankingOrder(tiers: Array<{ accentTier: string }>) {
  const seenFolded = { flag: false };
  for (const item of tiers) {
    if (item.accentTier === "folded") seenFolded.flag = true;
    else
      assert(
        !seenFolded.flag,
        "Exact accent tier must precede folded accent tier",
      );
  }
}

function verifyNoProtectedLeak(
  output: string,
  protectedTokens: string[],
): void {
  for (const token of protectedTokens) {
    assert(
      !output.includes(token),
      "Protected synthetic token leaked into output channel",
    );
  }
}

test("manifest lists all frozen datasets, contracts and evidence rules", () => {
  const manifest = readJson<Manifest>("manifest.json");
  expect(manifest.expectationSetVersion).toBe("1.0.1");
  expect(manifest.schemaVersions).toEqual({
    knowledge: 1,
    personal: 1,
    articleFormat: 1,
    textVersion: "1.0.0",
  });
  expect(manifest.datasets).toHaveLength(5);
  const evidenceRegex = new RegExp(manifest.evidenceFormat.evidenceIdPattern);
  expect(evidenceRegex.test("m0-01-20261228-v1")).toBe(true);
  expect(evidenceRegex.test("../unsafe path")).toBe(false);
  for (const dataset of manifest.datasets) {
    const raw = readRaw(dataset.file);
    expect(raw.length).toBeGreaterThan(0);
    // Guard against committing machine-specific paths inside expectation JSONs.
    expect(raw).not.toContain("/" + "home/");
    expect(raw).not.toContain("/" + "Users/");
  }
});

test("F01/F02 identity, Unicode coordinates and reading-time arithmetic match specs", () => {
  const data = readJson<ContentExpectations>(
    "f01-f02-content-and-identity.json",
  );
  const idRegex = new RegExp(data.entityIdRules.pattern);
  for (const id of data.entityIdRules.validSamples) {
    expect(idRegex.test(id)).toBe(true);
  }
  for (const sample of data.entityIdRules.invalidSamples) {
    expect(idRegex.test(sample.value)).toBe(false);
  }

  const emojiSample = data.unicodeCoordinates.samples.find(
    (s) => s.id === "d30-cjk-emoji-cjk",
  )!;
  expect(Array.from(emojiSample.text!).length).toBe(
    emojiSample.totalCodePoints,
  );
  expect(emojiSample.text!.length).toBe(emojiSample.totalUtf16Units);
  for (const target of emojiSample.targets!) {
    verifyCodePointRange(
      emojiSample.text!,
      target.codePointRange,
      target.substring,
    );
    expect(
      emojiSample.text!.slice(target.utf16Range[0], target.utf16Range[1]),
    ).toBe(target.substring);
  }

  const combining = data.unicodeCoordinates.samples.find(
    (s) => s.id === "d30-combining-nfd-vs-nfc",
  )!;
  expect(Array.from(combining.nfdText!).length).toBe(combining.nfdCodePoints);
  expect(Array.from(combining.nfcText!).length).toBe(combining.nfcCodePoints);
  expect(combining.nfdText!.normalize("NFC")).toBe(combining.nfcText);

  for (const calc of data.readingBudgets.calculations) {
    expect(computeReadingSeconds(calc, data.readingBudgets.defaultRates)).toBe(
      calc.expectedSeconds,
    );
  }
  expect(data.f02NegativeControls.length).toBeGreaterThanOrEqual(10);
});

test("F03 search ranking, accent normalization and negative controls agree", () => {
  const data = readJson<SearchExpectations>("f03-search-and-navigation.json");
  expect(data.expectationSetVersion).toBe("1.0.1");
  expect(data.rankingContract.accentTiers).toEqual(["exact", "folded"]);
  expect(data.rankingContract.matchTiers).toEqual([
    "exact-title",
    "title-substring",
    "section-heading",
    "body",
    "alias",
  ]);
  const accentRank = new Map(
    data.rankingContract.accentTiers.map((tier, idx) => [tier, idx]),
  );
  const matchRank = new Map(
    data.rankingContract.matchTiers.map((tier, idx) => [tier, idx]),
  );
  for (const id of ["d15-zh-mixed", "d15-en-mixed", "d15-fr-mixed"]) {
    const entry = data.queries.find((q) => q.id === id);
    expect(entry, id).toBeDefined();
    expect(entry!.expectedRequiredTargets?.length, id).toBeGreaterThanOrEqual(
      2,
    );
    const ordered = entry!.expectedOrderedTopHits ?? [];
    expect(ordered.length, id).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const curr = ordered[i]!;
      const prevAccent = accentRank.get(prev.accentTier)!;
      const currAccent = accentRank.get(curr.accentTier)!;
      const prevMatch = matchRank.get(prev.matchTier)!;
      const currMatch = matchRank.get(curr.matchTier)!;
      expect(prevAccent).toBeLessThanOrEqual(currAccent);
      if (prevAccent === currAccent) {
        expect(prevMatch).toBeLessThanOrEqual(currMatch);
        if (prevMatch === currMatch) {
          expect(prev.articleId <= curr.articleId).toBe(true);
        }
      }
    }
  }
  const nfd = data.queries.find(
    (q) => q.id === "d16-french-accent-nfd-equivalent",
  )!;
  expect(nfd.query.normalize("NFC")).toBe(nfd.expectedEquivalentTo);
  for (const query of data.queries) {
    if (query.expectedOrdering) verifyRankingOrder(query.expectedOrdering);
  }
  expect(data.negativeControls.length).toBeGreaterThanOrEqual(8);
  expect(data.navigationAndPositions.length).toBeGreaterThanOrEqual(5);
});

test("F06 protection categories and all 12 reader tools are completely frozen", () => {
  const protection = readJson<ProtectionExpectations>(
    "f06-protection-and-annotations.json",
  );
  expect(protection.categories).toHaveLength(6);
  const queueEligible = protection.categories
    .filter((c) => c.queueEligible)
    .map((c) => c.category);
  expect(queueEligible).toEqual([
    "Question",
    "Correction",
    "Improvement",
    "Discussion",
  ]);
  expect(
    protection.categories.filter((c) => !c.bodyRequired).map((c) => c.category),
  ).toEqual(["Bookmark"]);

  const reader = readJson<ReaderToolsExpectations>("reader-tools-12.json");
  expect(reader.staticModeCount).toBe(10);
  expect(reader.personalModeCount).toBe(12);
  expect(reader.tools.map((t) => t.id)).toEqual(
    Array.from(
      { length: 12 },
      (_, i) => "RT-" + String(i + 1).padStart(2, "0"),
    ),
  );
  expect(reader.tools.filter((t) => t.modes.includes("static"))).toHaveLength(
    10,
  );
  for (const tool of reader.tools) {
    expect(tool.parentCases.length).toBeGreaterThan(0);
    expect(tool.negativeControl.trim().length).toBeGreaterThan(0);
  }

  const plans = readJson<D38D39Expectations>("d38-d39-plans.json");
  expect(plans.d38VisualAndMotion.coreViewports).toHaveLength(3);
  expect(plans.d38VisualAndMotion.edgeWidthsCssPx).toEqual([
    320, 759, 760, 761, 1099, 1100, 1101,
  ]);
  expect(
    plans.d38VisualAndMotion.motionSampling.transientJumpCounterexample
      .injectedPeakDeltaYCssPx,
  ).toBeGreaterThan(plans.d38VisualAndMotion.stationaryAxisMaxPeakCssPx);
  expect(plans.d39LoadAndPerformance.datasetArticleCounts).toEqual([
    1000, 10000,
  ]);
  expect(plans.d39LoadAndPerformance.investigationThresholds).toEqual({
    warmSearchP95Ms: 300,
    singleSaveP95Ms: 500,
    thresholdNature: "investigation-trigger-not-functional-guarantee",
  });
});

test("negative controls reject wrong expectations, leaks and misordered ranks", () => {
  expect(() => verifyCodePointRange("甲😀乙", [1, 2], "乙")).toThrow();
  expect(() => verifyCodePointRange("甲😀乙", [0, 4], "甲😀乙")).toThrow();
  expect(() =>
    verifyRankingOrder([{ accentTier: "folded" }, { accentTier: "exact" }]),
  ).toThrow("Exact accent tier must precede folded accent tier");
  expect(() =>
    verifyNoProtectedLeak("leaked SYNTH_PROTECTED_ALPHA_01 here", [
      "SYNTH_PROTECTED_ALPHA_01",
    ]),
  ).toThrow("Protected synthetic token leaked");
  const wrongSeconds = computeReadingSeconds(
    {
      id: "wrong",
      zhChars: 350,
      enWords: 220,
      frWords: 220,
      codeNonBlankLines: 0,
      displayMathCount: 0,
      ordinaryFigures: 0,
      complexFigures: 0,
      expectedSeconds: 150,
    },
    {
      zhCharsPerMin: 350,
      enWordsPerMin: 220,
      frWordsPerMin: 220,
      codeNonBlankLinesPerMin: 30,
      displayMathSeconds: 12,
      ordinaryFigureSeconds: 15,
      complexFigureSeconds: 30,
    },
  );
  expect(wrongSeconds).not.toBe(150);
  expect(wrongSeconds).toBe(180);
});
