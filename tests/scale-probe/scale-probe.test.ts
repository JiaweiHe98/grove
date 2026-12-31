import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { validateKnowledgeConfig } from "../schemas/validators.js";
import {
  buildStaticSiteWithShards,
  compareSiteDirectoriesByteParity,
  incrementalSingleArticleUpdate,
  runPagefindIndex,
  SHARD_BUCKET_COUNT,
} from "./build-and-shard.js";
import {
  generateScaleDataset,
  SCALE_CATEGORY_COUNT,
  SCALE_DATASET_VERSION,
} from "./generate-scale-dataset.js";
import {
  computePercentiles,
  D39_INVESTIGATION_THRESHOLDS,
  PERCENTILE_METHOD,
  type D39CacheModeMetrics,
  type D39Report,
  type D39TimingMetric,
  type ScaleProbeReport,
  validateD39Report,
  validateScaleProbeReport,
} from "./protocol.js";

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeTimingMetric(values: readonly number[]): D39TimingMetric {
  const dist = computePercentiles(values);
  return {
    sampleCount: dist.sampleCount,
    percentiles: {
      p50: dist.p50,
      p95: dist.p95,
      p99: dist.p99,
      min: dist.min,
      max: dist.max,
      mean: dist.mean,
    },
    samples: values,
  };
}

function makeValidD39Report(warmSearchP95Override?: number): D39Report {
  const warmSamples = Array.from({ length: 20 }, (_, i) => 10 + i);
  const warmSearchSamples =
    warmSearchP95Override !== undefined
      ? [
          ...Array.from({ length: 18 }, (_, i) => 40 + i),
          warmSearchP95Override,
          warmSearchP95Override + 10,
        ]
      : Array.from({ length: 20 }, (_, i) => 40 + i * 2);

  const discoveryBytes = {
    manifestRawBytes: 1200,
    manifestGzipBytes: 500,
    treeRawBytes: 120000,
    treeGzipBytes: 24000,
    aliasesRawBytes: 40000,
    aliasesGzipBytes: 12000,
    previewShardsRawBytes: 280000,
    previewShardsGzipBytes: 60000,
    totalRawBytes: 441200,
    totalGzipBytes: 96500,
  };

  const coldMode: D39CacheModeMetrics = {
    cleanBuildMs: makeTimingMetric([900]),
    incrementalSingleArticlePreviewMs: makeTimingMetric([25]),
    pagefindIndexMs: makeTimingMetric([1200]),
    firstScreenMs: makeTimingMetric([180]),
    warmSearchLatencyMs: makeTimingMetric([95]),
    singleSaveLatencyMs: makeTimingMetric([120]),
    staticDiscoveryPayloadBytes: discoveryBytes,
  };

  const warmMode: D39CacheModeMetrics = {
    cleanBuildMs: makeTimingMetric(warmSamples.map((v) => v + 500)),
    incrementalSingleArticlePreviewMs: makeTimingMetric(warmSamples),
    pagefindIndexMs: makeTimingMetric(warmSamples.map((v) => v + 800)),
    firstScreenMs: makeTimingMetric(warmSamples.map((v) => v + 80)),
    warmSearchLatencyMs: makeTimingMetric(warmSearchSamples),
    singleSaveLatencyMs: makeTimingMetric(warmSamples.map((v) => v + 60)),
    staticDiscoveryPayloadBytes: discoveryBytes,
  };

  return {
    schemaVersion: 1,
    reportKind: "d39-full-report",
    percentileMethod: PERCENTILE_METHOD,
    datasetArticleCount: 1000,
    environment: {
      os: "linux x64 6.18.65",
      cpu: "4x Intel Xeon",
      memory: "16.00 GiB",
      nodeVersion: "v26.13.1",
      pnpmVersion: "11.25.0",
      buildId: "bld-0123456789abcdef",
      datasetVersion: SCALE_DATASET_VERSION,
    },
    cacheModes: {
      cold: coldMode,
      warm: warmMode,
    },
  };
}

describe("deterministic scale dataset generator", () => {
  test("produces byte-identical manifests across repeated 100-article generations", () => {
    withTempDir("grove-scale-det-a-", (dirA) => {
      withTempDir("grove-scale-det-b-", (dirB) => {
        const a = generateScaleDataset(dirA, 100);
        const b = generateScaleDataset(dirB, 100);
        expect(a.manifest).toEqual(b.manifest);
        expect(a.manifest.articleCount).toBe(100);
        expect(a.manifest.categoryCount).toBe(SCALE_CATEGORY_COUNT);
        expect(a.manifest.manifestDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(a.articlePaths.length).toBe(100);

        const cfg = JSON.parse(
          readFileSync(join(dirA, "knowledge.config.json"), "utf8"),
        ) as unknown;
        expect(validateKnowledgeConfig(cfg)).toEqual({ ok: true });
      });
    });
  });

  test("generates 1,000-article corpus cleanly inside temp dir", () => {
    withTempDir("grove-scale-1k-", (dir) => {
      const ds = generateScaleDataset(dir, 1000);
      expect(ds.manifest.articleCount).toBe(1000);
      expect(ds.manifest.categoryCount).toBe(20);
      expect(ds.manifest.totalBytes).toBeGreaterThan(1_000_000);
      expect(ds.articlePaths.length).toBe(1000);
    });
  });
});

describe("D39 measurement protocol and frozen negative controls", () => {
  test("computePercentiles uses deterministic nearest-rank ordering", () => {
    const dist = computePercentiles([50, 10, 40, 20, 30]);
    expect(dist).toEqual({
      sampleCount: 5,
      min: 10,
      p50: 30,
      p95: 50,
      p99: 50,
      max: 50,
      mean: 30,
    });

    const twenty = computePercentiles(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(twenty.p50).toBe(10);
    expect(twenty.p95).toBe(19);
    expect(twenty.p99).toBe(20);

    expect(() => computePercentiles([])).toThrow();
    expect(() => computePercentiles([1, -2])).toThrow();
    expect(() => computePercentiles([Number.NaN])).toThrow();
  });

  test("accepts a valid full D39 report with zero errors and zero investigation flags", () => {
    const result = validateD39Report(makeValidD39Report());
    expect(result).toEqual({
      valid: true,
      errors: [],
      investigationFlags: [],
    });
  });

  test("frozen negative control: missing-percentile-sample-count is rejected", () => {
    const report = structuredClone(makeValidD39Report()) as unknown as Record<
      string,
      unknown
    >;
    const cacheModes = report["cacheModes"] as Record<string, unknown>;
    const warm = cacheModes["warm"] as Record<string, unknown>;
    const search = warm["warmSearchLatencyMs"] as Record<string, unknown>;
    delete search["sampleCount"];

    const result = validateD39Report(report);
    expect(result.valid).toBe(false);
    expect(
      result.errors.some((e) => e.includes("warmSearchLatencyMs.sampleCount")),
    ).toBe(true);

    // Also reject warm sample count below 20.
    const shortWarm = makeValidD39Report();
    const shortReport = {
      ...shortWarm,
      cacheModes: {
        ...shortWarm.cacheModes,
        warm: {
          ...shortWarm.cacheModes.warm,
          singleSaveLatencyMs: makeTimingMetric([10, 20, 30]),
        },
      },
    };
    const shortResult = validateD39Report(shortReport);
    expect(shortResult.valid).toBe(false);
    expect(shortResult.errors.some((e) => e.includes("must be >= 20"))).toBe(
      true,
    );
  });

  test("frozen negative control: warm-search-over-threshold (350ms) flags investigation without failing validity", () => {
    const result = validateD39Report(makeValidD39Report(350));
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.investigationFlags).toEqual([
      {
        metric: "warmSearchLatencyMs",
        cacheMode: "warm",
        thresholdMs: D39_INVESTIGATION_THRESHOLDS.warmSearchP95Ms,
        observedP95Ms: 350,
        nature: "investigation-trigger-not-functional-guarantee",
        action: "flag-for-investigation-and-retest",
      },
    ]);
  });

  test("rejects missing environment field and mismatched sample percentiles", () => {
    const broken = structuredClone(makeValidD39Report()) as unknown as Record<
      string,
      unknown
    >;
    delete (broken["environment"] as Record<string, unknown>)["datasetVersion"];
    const warm = (broken["cacheModes"] as Record<string, unknown>)[
      "warm"
    ] as Record<string, unknown>;
    const save = warm["singleSaveLatencyMs"] as Record<string, unknown>;
    (save["percentiles"] as Record<string, unknown>)["p95"] = 999;

    const result = validateD39Report(broken);
    expect(result.valid).toBe(false);
    expect(
      result.errors.some((e) => e.includes("environment.datasetVersion")),
    ).toBe(true);
    expect(result.errors.some((e) => e.includes("do not match"))).toBe(true);
  });

  test("validateScaleProbeReport rejects leaked local machine paths", () => {
    const sample: ScaleProbeReport = {
      schemaVersion: 1,
      reportKind: "m0-09-scale-probe",
      percentileMethod: PERCENTILE_METHOD,
      caveats: {
        coldWarmBuilds: "Single same-process runs without OS cache drops.",
        incrementalPreviewScope: "Excludes full Pagefind re-indexing.",
        memoryAccounting:
          "Node.js RSS only; excludes pagefind_extended Rust subprocess RSS.",
      },
      environment: {
        os: "linux",
        cpu: "4x CPU",
        memory: "16 GiB",
        nodeVersion: "v26.13.1",
        pnpmVersion: "11.25.0",
        buildId: "bld-1234",
        datasetVersion: SCALE_DATASET_VERSION,
      },
      runs: [
        {
          dataset: {
            datasetVersion: SCALE_DATASET_VERSION,
            articleCount: 1000,
            categoryCount: 20,
            totalBytes: 1000,
            manifestDigest: "sha256:" + "0".repeat(64),
            generationMs: 100,
          },
          buildId: "bld-1234",
          coldBuild: {
            cleanBuildMs: 100,
            peakRssMb: 50,
            peakHeapUsedMb: 20,
            htmlTotalBytes: 1000,
            htmlFileCount: 1000,
          },
          warmBuild: {
            cleanBuildMs: 80,
            peakRssMb: 55,
            peakHeapUsedMb: 22,
            htmlTotalBytes: 1000,
            htmlFileCount: 1000,
          },
          pagefind: {
            status: "measured",
            forceLanguage: "zh",
            indexMs: 500,
            indexTotalBytes: 2000,
            indexGzipBytes: 1800,
            chunkCount: 10,
            indexChunkCount: 4,
            fragmentCount: 6,
            totalFileCount: 12,
            pageCount: 1000,
            processModel: "external-rust-service-binary",
            nodePeakRssMb: 60,
            nodePeakHeapUsedMb: 25,
          },
          incrementalPreview: {
            sampleCount: 20,
            percentiles: computePercentiles(
              Array.from({ length: 20 }, (_, i) => i + 1),
            ),
            parityVerified: true,
            parityCheckedFiles: 1250,
            parityMismatches: 0,
            bodyOnlyFilesWritten: 3,
            titleAliasFilesWritten: 5,
            modifiedArticleCount: 20,
          },
          sharding: {
            totalBuckets: 256,
            nonEmptyBuckets: 250,
            minArticlesPerBucket: 1,
            p50ArticlesPerBucket: 4,
            p95ArticlesPerBucket: 7,
            maxArticlesPerBucket: 10,
            payloadBytes: {
              manifestRawBytes: 100,
              manifestGzipBytes: 80,
              treeRawBytes: 1000,
              treeGzipBytes: 300,
              aliasesRawBytes: 500,
              aliasesGzipBytes: 200,
              previewShardsRawBytes: 2000,
              previewShardsGzipBytes: 600,
              totalRawBytes: 3600,
              totalGzipBytes: 1180,
            },
            blockMap: {
              totalBuckets: 256,
              nonEmptyBuckets: 250,
              totalBlocks: 8000,
              rawBytes: 10000,
              gzipBytes: 3000,
              minShardRawBytes: 20,
              p50ShardRawBytes: 40,
              p95ShardRawBytes: 60,
              maxShardRawBytes: 80,
              minShardGzipBytes: 10,
              p50ShardGzipBytes: 12,
              p95ShardGzipBytes: 18,
              maxShardGzipBytes: 24,
              unshardedRawBytes: 9800,
              unshardedGzipBytes: 2000,
              requestsForOneResultLookupMarginal: 1,
              requestsForTwentyDistinctLookupsMarginal: 19,
            },
            combinedDiscoveryAndBlockMapRawBytes: 13600,
            combinedDiscoveryAndBlockMapGzipBytes: 4180,
            htmlTotalBytes: 1000,
            htmlFileCount: 1000,
            hypotheticalInlinePerPageBytes: 3000,
            hypotheticalInlineAddedBytes: 3000000,
            hypotheticalInlineTotalHtmlBytes: 3001000,
            inlineToShardedDiscoveryRatio: 833,
            totalOutputSavingsRatio: 0.99,
            requestsInitialDiscovery: 3,
            requestsForOnePreviewHoverMarginal: 1,
            requestsForTwentyDistinctHoversMarginal: 19,
            expectedUniqueBucketsForTwentyHovers: 19.27,
            assessment: "ok",
          },
          pendingFullD39Metrics: [
            { metric: "firstScreenMs", reason: "pending-m1-reader-ui" },
          ],
        },
      ],
    };

    expect(validateScaleProbeReport(sample, ["/tmp/secret-path"]).valid).toBe(
      true,
    );
    const leaking = {
      ...sample,
      environment: { ...sample.environment, os: "/tmp/secret-path" },
    };
    expect(validateScaleProbeReport(leaking, ["/tmp/secret-path"]).valid).toBe(
      false,
    );
    const missingCaveats = { ...sample } as Record<string, unknown>;
    delete missingCaveats["caveats"];
    expect(validateScaleProbeReport(missingCaveats).valid).toBe(false);

    const missingBlockMap = structuredClone(sample) as unknown as Record<
      string,
      unknown
    >;
    const firstRun = (missingBlockMap["runs"] as Record<string, unknown>[])[0];
    delete (firstRun?.["sharding"] as Record<string, unknown>)["blockMap"];
    expect(validateScaleProbeReport(missingBlockMap).valid).toBe(false);
  });
});

describe("static build, ADR 0003 256-bucket sharding and incremental parity", () => {
  test("1,000-article build emits sharded assets and keeps clean-vs-incremental byte parity", () => {
    withTempDir("grove-scale-build-1k-", (workDir) => {
      const datasetDir = join(workDir, "dataset");
      const incSiteDir = join(workDir, "site-inc");
      const cleanSiteDir = join(workDir, "site-clean");

      generateScaleDataset(datasetDir, 1000);
      const built = buildStaticSiteWithShards(datasetDir, incSiteDir);

      expect(built.sharding.totalBuckets).toBe(SHARD_BUCKET_COUNT);
      expect(built.sharding.nonEmptyBuckets).toBeGreaterThan(200);
      expect(built.sharding.htmlFileCount).toBe(1000);
      expect(built.sharding.blockMap.totalBuckets).toBe(SHARD_BUCKET_COUNT);
      expect(built.sharding.blockMap.nonEmptyBuckets).toBe(
        built.sharding.nonEmptyBuckets,
      );
      expect(built.sharding.blockMap.totalBlocks).toBeGreaterThan(1000);
      expect(built.sharding.blockMap.rawBytes).toBeGreaterThan(0);
      expect(built.sharding.blockMap.gzipBytes).toBeGreaterThan(0);
      expect(built.sharding.blockMap.maxShardGzipBytes).toBeGreaterThan(0);
      expect(built.sharding.combinedDiscoveryAndBlockMapRawBytes).toBe(
        built.sharding.payloadBytes.totalRawBytes +
          built.sharding.blockMap.rawBytes,
      );

      let sumBuckets = 0;
      for (const ids of built.state.buckets.values()) sumBuckets += ids.size;
      expect(sumBuckets).toBe(1000);

      expect(built.state.manifest.mode).toBe("static");
      expect(built.state.manifest.schemaVersion).toBe(1);
      expect(built.state.manifest.assets.previewPrefix).toBe(
        "_grove/previews/",
      );
      expect(built.state.manifest.assets.previewBuckets.length).toBe(
        built.sharding.nonEmptyBuckets,
      );
      expect(built.state.manifest.assets.blockMapPrefix).toBe(
        "_grove/block-map/",
      );
      expect(built.state.manifest.assets.blockMapBuckets).toEqual(
        built.state.manifest.assets.previewBuckets,
      );

      // Verify HTML does not inline discovery tree or preview tables.
      const sampleHtml = readFileSync(
        join(incSiteDir, "a", "art-00000", "index.html"),
        "utf8",
      );
      expect(sampleHtml).toContain("data-pagefind-body");
      expect(sampleHtml).toContain('data-pagefind-ignore="all"');
      expect(sampleHtml).not.toContain("art-00950");

      // Edit 1: body + summary only -> HTML, preview shard, block-map shard, manifest (4 files).
      const art0 = built.state.articles.get("art-00000");
      if (!art0) throw new Error("Missing art-00000");
      const orig0 = readFileSync(
        join(datasetDir, art0.sourceRelativePath),
        "utf8",
      );
      const edited0 = orig0
        .replace(/^summary: .+$/m, "summary: Updated summary for art-00000.")
        .replace(
          "## Core observations\n",
          "## Core observations\n\nAdded paragraph.\n",
        );

      const bodyUpdate = incrementalSingleArticleUpdate(
        built.state,
        "art-00000",
        edited0,
      );
      expect(bodyUpdate.treeChanged).toBe(false);
      expect(bodyUpdate.aliasesChanged).toBe(false);
      expect(bodyUpdate.filesWritten.length).toBe(4);
      expect(
        bodyUpdate.filesWritten.some((f) => f.startsWith("_grove/block-map/")),
      ).toBe(true);

      // Edit 2: title + alias -> HTML, preview shard, block-map shard, tree, aliases, manifest (6 files).
      const art1 = built.state.articles.get("art-00001");
      if (!art1) throw new Error("Missing art-00001");
      const orig1 = readFileSync(
        join(datasetDir, art1.sourceRelativePath),
        "utf8",
      );
      const edited1 = orig1
        .replace(/^title: .+$/m, "title: Renamed synthetic article art-00001")
        .replace(/^aliases: \[.*\]$/m, 'aliases: ["RENAMED-00001"]');

      const metaUpdate = incrementalSingleArticleUpdate(
        built.state,
        "art-00001",
        edited1,
      );
      expect(metaUpdate.treeChanged).toBe(true);
      expect(metaUpdate.aliasesChanged).toBe(true);
      expect(metaUpdate.filesWritten.length).toBe(6);

      writeFileSync(join(datasetDir, art0.sourceRelativePath), edited0, "utf8");
      writeFileSync(join(datasetDir, art1.sourceRelativePath), edited1, "utf8");
      buildStaticSiteWithShards(datasetDir, cleanSiteDir);

      const parity = compareSiteDirectoriesByteParity(
        incSiteDir,
        cleanSiteDir,
        ["pagefind"],
      );
      expect(parity.parityVerified).toBe(true);
      expect(parity.mismatchedFiles).toEqual([]);
      expect(parity.onlyInFirst).toEqual([]);
      expect(parity.onlyInSecond).toEqual([]);
    });
  }, 30_000);

  test("Pagefind 1.6.0 extended zh indexing smoke check on 100 articles", async () => {
    await withTempDirAsync("grove-scale-pf-smoke-", async (workDir) => {
      const datasetDir = join(workDir, "dataset");
      const siteDir = join(workDir, "site");
      generateScaleDataset(datasetDir, 100);
      buildStaticSiteWithShards(datasetDir, siteDir);

      const pf = await runPagefindIndex(siteDir, "zh");
      expect(pf.status).toBe("measured");
      expect(pf.pageCount).toBe(100);
      expect(pf.indexTotalBytes).toBeGreaterThan(0);
      expect(pf.chunkCount).toBeGreaterThan(0);
      expect(pf.processModel).toBe("external-rust-service-binary");
    });
  });
});
