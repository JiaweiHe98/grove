/**
 * D39 load and performance measurement protocol and strict validators.
 *
 * Percentile computation uses deterministic nearest-rank:
 * for ascending sorted samples `s` of length `n >= 1`,
 *   rank(p) = clamp(1, n, ceil((p / 100) * n))
 *   value(p) = s[rank(p) - 1]
 */

export const D39_REQUIRED_ENVIRONMENT_FIELDS = [
  "os",
  "cpu",
  "memory",
  "nodeVersion",
  "pnpmVersion",
  "buildId",
  "datasetVersion",
] as const;

export const D39_REQUIRED_METRICS = [
  "cleanBuildMs",
  "incrementalSingleArticlePreviewMs",
  "pagefindIndexMs",
  "firstScreenMs",
  "warmSearchLatencyMs",
  "singleSaveLatencyMs",
  "staticDiscoveryPayloadBytes",
] as const;

export const D39_TIMING_METRICS = [
  "cleanBuildMs",
  "incrementalSingleArticlePreviewMs",
  "pagefindIndexMs",
  "firstScreenMs",
  "warmSearchLatencyMs",
  "singleSaveLatencyMs",
] as const;

export const D39_CACHE_MODES = ["cold", "warm"] as const;
export const D39_PERCENTILES = ["p50", "p95", "p99"] as const;
export const D39_WARM_SAMPLE_COUNT_MIN = 20;
export const PERCENTILE_METHOD = "nearest-rank" as const;

export const D39_INVESTIGATION_THRESHOLDS = {
  warmSearchP95Ms: 300,
  singleSaveP95Ms: 500,
  thresholdNature: "investigation-trigger-not-functional-guarantee",
} as const;

export interface PercentileDistribution {
  readonly sampleCount: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
}

export interface D39Environment {
  readonly os: string;
  readonly cpu: string;
  readonly memory: string;
  readonly nodeVersion: string;
  readonly pnpmVersion: string;
  readonly buildId: string;
  readonly datasetVersion: string;
}

export interface D39TimingMetric {
  readonly sampleCount: number;
  readonly percentiles: {
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly min?: number;
    readonly max?: number;
    readonly mean?: number;
  };
  readonly samples?: readonly number[];
}

export interface D39StaticDiscoveryPayloadBytes {
  readonly manifestRawBytes: number;
  readonly manifestGzipBytes: number;
  readonly treeRawBytes: number;
  readonly treeGzipBytes: number;
  readonly aliasesRawBytes: number;
  readonly aliasesGzipBytes: number;
  readonly previewShardsRawBytes: number;
  readonly previewShardsGzipBytes: number;
  readonly totalRawBytes: number;
  readonly totalGzipBytes: number;
}

export interface D39CacheModeMetrics {
  readonly cleanBuildMs: D39TimingMetric;
  readonly incrementalSingleArticlePreviewMs: D39TimingMetric;
  readonly pagefindIndexMs: D39TimingMetric;
  readonly firstScreenMs: D39TimingMetric;
  readonly warmSearchLatencyMs: D39TimingMetric;
  readonly singleSaveLatencyMs: D39TimingMetric;
  readonly staticDiscoveryPayloadBytes: D39StaticDiscoveryPayloadBytes;
}

export interface D39Report {
  readonly schemaVersion: 1;
  readonly reportKind: "d39-full-report";
  readonly percentileMethod: typeof PERCENTILE_METHOD;
  readonly datasetArticleCount: number;
  readonly environment: D39Environment;
  readonly cacheModes: {
    readonly cold: D39CacheModeMetrics;
    readonly warm: D39CacheModeMetrics;
  };
}

export interface InvestigationFlag {
  readonly metric: "warmSearchLatencyMs" | "singleSaveLatencyMs";
  readonly cacheMode: "warm";
  readonly thresholdMs: number;
  readonly observedP95Ms: number;
  readonly nature: typeof D39_INVESTIGATION_THRESHOLDS.thresholdNature;
  readonly action: "flag-for-investigation-and-retest";
}

export interface ReportValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly investigationFlags: readonly InvestigationFlag[];
}

export interface ScaleProbeBlockMapShardStats {
  readonly totalBuckets: number;
  readonly nonEmptyBuckets: number;
  readonly totalBlocks: number;
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly minShardRawBytes: number;
  readonly p50ShardRawBytes: number;
  readonly p95ShardRawBytes: number;
  readonly maxShardRawBytes: number;
  readonly minShardGzipBytes: number;
  readonly p50ShardGzipBytes: number;
  readonly p95ShardGzipBytes: number;
  readonly maxShardGzipBytes: number;
  readonly unshardedRawBytes: number;
  readonly unshardedGzipBytes: number;
  readonly requestsForOneResultLookupMarginal: number;
  readonly requestsForTwentyDistinctLookupsMarginal: number;
}

export interface ScaleProbeCaveats {
  readonly coldWarmBuilds: string;
  readonly incrementalPreviewScope: string;
  readonly memoryAccounting: string;
}

export interface ScaleProbeShardStats {
  readonly totalBuckets: number;
  readonly nonEmptyBuckets: number;
  readonly minArticlesPerBucket: number;
  readonly p50ArticlesPerBucket: number;
  readonly p95ArticlesPerBucket: number;
  readonly maxArticlesPerBucket: number;
  readonly payloadBytes: D39StaticDiscoveryPayloadBytes;
  readonly blockMap: ScaleProbeBlockMapShardStats;
  readonly combinedDiscoveryAndBlockMapRawBytes: number;
  readonly combinedDiscoveryAndBlockMapGzipBytes: number;
  readonly htmlTotalBytes: number;
  readonly htmlFileCount: number;
  readonly hypotheticalInlinePerPageBytes: number;
  readonly hypotheticalInlineAddedBytes: number;
  readonly hypotheticalInlineTotalHtmlBytes: number;
  readonly inlineToShardedDiscoveryRatio: number;
  readonly totalOutputSavingsRatio: number;
  readonly requestsInitialDiscovery: number;
  readonly requestsForOnePreviewHoverMarginal: number;
  readonly requestsForTwentyDistinctHoversMarginal: number;
  readonly expectedUniqueBucketsForTwentyHovers: number;
  readonly assessment: string;
}

export interface ScaleProbeRun {
  readonly dataset: {
    readonly datasetVersion: string;
    readonly articleCount: number;
    readonly categoryCount: number;
    readonly totalBytes: number;
    readonly manifestDigest: string;
    readonly generationMs: number;
  };
  readonly buildId: string;
  readonly coldBuild: {
    readonly cleanBuildMs: number;
    readonly peakRssMb: number;
    readonly peakHeapUsedMb: number;
    readonly htmlTotalBytes: number;
    readonly htmlFileCount: number;
  };
  readonly warmBuild: {
    readonly cleanBuildMs: number;
    readonly peakRssMb: number;
    readonly peakHeapUsedMb: number;
    readonly htmlTotalBytes: number;
    readonly htmlFileCount: number;
  };
  readonly pagefind: {
    readonly status: "measured" | "failed";
    readonly forceLanguage: string;
    readonly indexMs: number;
    readonly indexTotalBytes: number;
    readonly indexGzipBytes: number;
    readonly chunkCount: number;
    readonly indexChunkCount: number;
    readonly fragmentCount: number;
    readonly totalFileCount: number;
    readonly pageCount: number;
    readonly processModel: "external-rust-service-binary";
    readonly nodePeakRssMb: number;
    readonly nodePeakHeapUsedMb: number;
    readonly error?: string;
  };
  readonly incrementalPreview: {
    readonly sampleCount: number;
    readonly percentiles: PercentileDistribution;
    readonly parityVerified: boolean;
    readonly parityCheckedFiles: number;
    readonly parityMismatches: number;
    readonly bodyOnlyFilesWritten: number;
    readonly titleAliasFilesWritten: number;
    readonly modifiedArticleCount: number;
  };
  readonly sharding: ScaleProbeShardStats;
  readonly pendingFullD39Metrics: readonly {
    readonly metric:
      "firstScreenMs" | "warmSearchLatencyMs" | "singleSaveLatencyMs";
    readonly reason: string;
  }[];
}

export interface ScaleProbeReport {
  readonly schemaVersion: 1;
  readonly reportKind: "m0-09-scale-probe";
  readonly percentileMethod: typeof PERCENTILE_METHOD;
  readonly environment: D39Environment;
  readonly caveats: ScaleProbeCaveats;
  readonly runs: readonly ScaleProbeRun[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function nearestRank(sortedAscending: readonly number[], p: number): number {
  const n = sortedAscending.length;
  const rank = Math.max(1, Math.min(n, Math.ceil((p / 100) * n)));
  const value = sortedAscending[rank - 1];
  if (value === undefined) {
    throw new Error("Unexpected missing element in sorted samples");
  }
  return value;
}

/**
 * Computes deterministic nearest-rank percentile distribution over non-empty,
 * finite, non-negative numeric samples.
 */
export function computePercentiles(
  samples: readonly number[],
): PercentileDistribution {
  if (samples.length === 0) {
    throw new Error("Cannot compute percentiles on empty sample set");
  }
  let sum = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample) || sample < 0) {
      throw new Error(
        `Invalid sample value ${String(sample)}; expected finite non-negative number`,
      );
    }
    sum += sample;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min === undefined || max === undefined) {
    throw new Error("Unexpected empty sorted sample array");
  }
  return {
    sampleCount: sorted.length,
    min,
    p50: nearestRank(sorted, 50),
    p95: nearestRank(sorted, 95),
    p99: nearestRank(sorted, 99),
    max,
    mean: sum / sorted.length,
  };
}

function validateEnvironment(env: unknown, errors: string[]): void {
  if (!isRecord(env)) {
    errors.push("Missing or invalid environment object");
    return;
  }
  for (const field of D39_REQUIRED_ENVIRONMENT_FIELDS) {
    if (!isNonEmptyString(env[field])) {
      errors.push(`Missing or empty environment.${field}`);
    }
  }
}

function validateDiscoveryBytes(
  payload: unknown,
  prefix: string,
  errors: string[],
): void {
  if (!isRecord(payload)) {
    errors.push(`Missing or invalid ${prefix}`);
    return;
  }
  const requiredFields = [
    "manifestRawBytes",
    "manifestGzipBytes",
    "treeRawBytes",
    "treeGzipBytes",
    "aliasesRawBytes",
    "aliasesGzipBytes",
    "previewShardsRawBytes",
    "previewShardsGzipBytes",
    "totalRawBytes",
    "totalGzipBytes",
  ] as const;
  for (const field of requiredFields) {
    if (!isNonNegativeInteger(payload[field])) {
      errors.push(`Invalid or missing ${prefix}.${field}`);
    }
  }
}

function validateTimingMetric(
  metric: unknown,
  path: string,
  requireWarmSampleMin: boolean,
  errors: string[],
): number | undefined {
  if (!isRecord(metric)) {
    errors.push(`Missing or invalid metric ${path}`);
    return undefined;
  }
  const sampleCount = metric["sampleCount"];
  if (!isPositiveInteger(sampleCount)) {
    errors.push(`Missing or invalid ${path}.sampleCount`);
  } else if (requireWarmSampleMin && sampleCount < D39_WARM_SAMPLE_COUNT_MIN) {
    errors.push(
      `${path}.sampleCount must be >= ${String(D39_WARM_SAMPLE_COUNT_MIN)} for warm cache mode, received ${String(sampleCount)}`,
    );
  }

  const percentiles = metric["percentiles"];
  if (!isRecord(percentiles)) {
    errors.push(`Missing or invalid ${path}.percentiles`);
    return undefined;
  }

  const values: Record<string, number> = {};
  for (const key of D39_PERCENTILES) {
    const val = percentiles[key];
    if (!isNonNegativeFinite(val)) {
      errors.push(`Missing or invalid ${path}.percentiles.${key}`);
    } else {
      values[key] = val;
    }
  }

  const p50 = values["p50"];
  const p95 = values["p95"];
  const p99 = values["p99"];
  if (p50 !== undefined && p95 !== undefined && p99 !== undefined) {
    if (!(p50 <= p95 && p95 <= p99)) {
      errors.push(
        `${path}.percentiles must be non-decreasing (p50 <= p95 <= p99)`,
      );
    }
  }

  const samples = metric["samples"];
  if (samples !== undefined) {
    if (!Array.isArray(samples)) {
      errors.push(`${path}.samples must be an array when provided`);
    } else if (
      isPositiveInteger(sampleCount) &&
      samples.length !== sampleCount
    ) {
      errors.push(
        `${path}.samples length (${String(samples.length)}) does not match sampleCount (${String(sampleCount)})`,
      );
    } else if (
      samples.length > 0 &&
      samples.every((s) => isNonNegativeFinite(s))
    ) {
      const computed = computePercentiles(samples as number[]);
      const eps = 0.01;
      if (
        (p50 !== undefined && Math.abs(computed.p50 - p50) > eps) ||
        (p95 !== undefined && Math.abs(computed.p95 - p95) > eps) ||
        (p99 !== undefined && Math.abs(computed.p99 - p99) > eps)
      ) {
        errors.push(
          `${path}.percentiles do not match nearest-rank percentiles computed from samples`,
        );
      }
    } else {
      errors.push(
        `${path}.samples must contain only finite non-negative numbers`,
      );
    }
  }

  return p95;
}

/**
 * Strictly validates a full D39 load and performance report against
 * `tests/expectations/d38-d39-plans.json`.
 *
 * Exceeding investigation thresholds does NOT invalidate the report; instead,
 * it appends entries to `investigationFlags` to trigger investigation and retest.
 */
export function validateD39Report(report: unknown): ReportValidationResult {
  const errors: string[] = [];
  const investigationFlags: InvestigationFlag[] = [];

  if (!isRecord(report)) {
    return {
      valid: false,
      errors: ["Report must be a JSON object"],
      investigationFlags,
    };
  }

  if (report["schemaVersion"] !== 1) {
    errors.push("schemaVersion must equal 1");
  }
  if (report["reportKind"] !== "d39-full-report") {
    errors.push('reportKind must equal "d39-full-report"');
  }
  if (report["percentileMethod"] !== PERCENTILE_METHOD) {
    errors.push(`percentileMethod must equal "${PERCENTILE_METHOD}"`);
  }
  if (!isPositiveInteger(report["datasetArticleCount"])) {
    errors.push("datasetArticleCount must be a positive integer");
  }

  validateEnvironment(report["environment"], errors);

  const cacheModes = report["cacheModes"];
  if (!isRecord(cacheModes)) {
    errors.push("Missing or invalid cacheModes object");
    return { valid: false, errors, investigationFlags };
  }

  for (const mode of D39_CACHE_MODES) {
    const modeData = cacheModes[mode];
    if (!isRecord(modeData)) {
      errors.push(`Missing cacheModes.${mode}`);
      continue;
    }

    const isWarm = mode === "warm";
    for (const metricName of D39_TIMING_METRICS) {
      const p95 = validateTimingMetric(
        modeData[metricName],
        `cacheModes.${mode}.${metricName}`,
        isWarm,
        errors,
      );
      if (isWarm && p95 !== undefined) {
        if (
          metricName === "warmSearchLatencyMs" &&
          p95 > D39_INVESTIGATION_THRESHOLDS.warmSearchP95Ms
        ) {
          investigationFlags.push({
            metric: "warmSearchLatencyMs",
            cacheMode: "warm",
            thresholdMs: D39_INVESTIGATION_THRESHOLDS.warmSearchP95Ms,
            observedP95Ms: p95,
            nature: D39_INVESTIGATION_THRESHOLDS.thresholdNature,
            action: "flag-for-investigation-and-retest",
          });
        }
        if (
          metricName === "singleSaveLatencyMs" &&
          p95 > D39_INVESTIGATION_THRESHOLDS.singleSaveP95Ms
        ) {
          investigationFlags.push({
            metric: "singleSaveLatencyMs",
            cacheMode: "warm",
            thresholdMs: D39_INVESTIGATION_THRESHOLDS.singleSaveP95Ms,
            observedP95Ms: p95,
            nature: D39_INVESTIGATION_THRESHOLDS.thresholdNature,
            action: "flag-for-investigation-and-retest",
          });
        }
      }
    }

    validateDiscoveryBytes(
      modeData["staticDiscoveryPayloadBytes"],
      `cacheModes.${mode}.staticDiscoveryPayloadBytes`,
      errors,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    investigationFlags,
  };
}

/**
 * Strictly validates an M0-09 scale-probe report (which measures build, Pagefind
 * indexing, incremental preview parity, and ADR 0003 sharding, while explicitly
 * flagging M1/M2/M3-dependent D39 metrics as pending).
 */
export function validateScaleProbeReport(
  report: unknown,
  forbiddenPathSubstrings: readonly string[] = [],
): ReportValidationResult {
  const errors: string[] = [];

  if (!isRecord(report)) {
    return {
      valid: false,
      errors: ["Scale probe report must be a JSON object"],
      investigationFlags: [],
    };
  }

  if (report["schemaVersion"] !== 1) {
    errors.push("schemaVersion must equal 1");
  }
  if (report["reportKind"] !== "m0-09-scale-probe") {
    errors.push('reportKind must equal "m0-09-scale-probe"');
  }
  if (report["percentileMethod"] !== PERCENTILE_METHOD) {
    errors.push(`percentileMethod must equal "${PERCENTILE_METHOD}"`);
  }

  validateEnvironment(report["environment"], errors);

  const caveats = report["caveats"];
  if (!isRecord(caveats)) {
    errors.push("Missing or invalid caveats object");
  } else {
    for (const field of [
      "coldWarmBuilds",
      "incrementalPreviewScope",
      "memoryAccounting",
    ] as const) {
      if (!isNonEmptyString(caveats[field])) {
        errors.push(`Missing or empty caveats.${field}`);
      }
    }
  }

  const runs = report["runs"];
  if (!Array.isArray(runs) || runs.length === 0) {
    errors.push("runs must be a non-empty array");
  } else {
    runs.forEach((run, index) => {
      const prefix = `runs[${String(index)}]`;
      if (!isRecord(run)) {
        errors.push(`${prefix} must be an object`);
        return;
      }
      const dataset = run["dataset"];
      if (!isRecord(dataset)) {
        errors.push(`Missing ${prefix}.dataset`);
      } else {
        if (!isNonEmptyString(dataset["datasetVersion"])) {
          errors.push(`Missing ${prefix}.dataset.datasetVersion`);
        }
        if (!isPositiveInteger(dataset["articleCount"])) {
          errors.push(`Invalid ${prefix}.dataset.articleCount`);
        }
        if (!isPositiveInteger(dataset["categoryCount"])) {
          errors.push(`Invalid ${prefix}.dataset.categoryCount`);
        }
        if (!isNonNegativeInteger(dataset["totalBytes"])) {
          errors.push(`Invalid ${prefix}.dataset.totalBytes`);
        }
        if (!isNonEmptyString(dataset["manifestDigest"])) {
          errors.push(`Missing ${prefix}.dataset.manifestDigest`);
        }
        if (!isNonNegativeFinite(dataset["generationMs"])) {
          errors.push(`Invalid ${prefix}.dataset.generationMs`);
        }
      }

      if (!isNonEmptyString(run["buildId"])) {
        errors.push(`Missing ${prefix}.buildId`);
      }

      for (const buildKey of ["coldBuild", "warmBuild"] as const) {
        const b = run[buildKey];
        if (!isRecord(b)) {
          errors.push(`Missing ${prefix}.${buildKey}`);
        } else {
          if (!isNonNegativeFinite(b["cleanBuildMs"])) {
            errors.push(`Invalid ${prefix}.${buildKey}.cleanBuildMs`);
          }
          if (!isNonNegativeFinite(b["peakRssMb"])) {
            errors.push(`Invalid ${prefix}.${buildKey}.peakRssMb`);
          }
          if (!isNonNegativeFinite(b["peakHeapUsedMb"])) {
            errors.push(`Invalid ${prefix}.${buildKey}.peakHeapUsedMb`);
          }
          if (!isNonNegativeInteger(b["htmlTotalBytes"])) {
            errors.push(`Invalid ${prefix}.${buildKey}.htmlTotalBytes`);
          }
          if (!isPositiveInteger(b["htmlFileCount"])) {
            errors.push(`Invalid ${prefix}.${buildKey}.htmlFileCount`);
          }
        }
      }

      const pagefind = run["pagefind"];
      if (!isRecord(pagefind)) {
        errors.push(`Missing ${prefix}.pagefind`);
      } else {
        if (
          pagefind["status"] !== "measured" &&
          pagefind["status"] !== "failed"
        ) {
          errors.push(`Invalid ${prefix}.pagefind.status`);
        }
        if (!isNonEmptyString(pagefind["forceLanguage"])) {
          errors.push(`Missing ${prefix}.pagefind.forceLanguage`);
        }
        if (pagefind["processModel"] !== "external-rust-service-binary") {
          errors.push(`Invalid ${prefix}.pagefind.processModel`);
        }
        if (!isNonNegativeFinite(pagefind["indexMs"])) {
          errors.push(`Invalid ${prefix}.pagefind.indexMs`);
        }
        if (pagefind["status"] === "measured") {
          if (!isPositiveInteger(pagefind["indexTotalBytes"])) {
            errors.push(`Invalid ${prefix}.pagefind.indexTotalBytes`);
          }
          if (!isPositiveInteger(pagefind["chunkCount"])) {
            errors.push(`Invalid ${prefix}.pagefind.chunkCount`);
          }
          if (!isPositiveInteger(pagefind["pageCount"])) {
            errors.push(`Invalid ${prefix}.pagefind.pageCount`);
          }
        } else if (!isNonEmptyString(pagefind["error"])) {
          errors.push(`Failed ${prefix}.pagefind requires error explanation`);
        }
      }

      const inc = run["incrementalPreview"];
      validateTimingMetric(inc, `${prefix}.incrementalPreview`, true, errors);
      if (isRecord(inc)) {
        if (inc["parityVerified"] !== true) {
          errors.push(
            `${prefix}.incrementalPreview.parityVerified must be true`,
          );
        }
        if (!isPositiveInteger(inc["parityCheckedFiles"])) {
          errors.push(
            `Invalid ${prefix}.incrementalPreview.parityCheckedFiles`,
          );
        }
        if (inc["parityMismatches"] !== 0) {
          errors.push(
            `${prefix}.incrementalPreview.parityMismatches must be 0`,
          );
        }
      }

      const sharding = run["sharding"];
      if (!isRecord(sharding)) {
        errors.push(`Missing ${prefix}.sharding`);
      } else {
        if (sharding["totalBuckets"] !== 256) {
          errors.push(`${prefix}.sharding.totalBuckets must equal 256`);
        }
        if (
          !isPositiveInteger(sharding["nonEmptyBuckets"]) ||
          (sharding["nonEmptyBuckets"] as number) > 256
        ) {
          errors.push(`${prefix}.sharding.nonEmptyBuckets must be in [1, 256]`);
        }
        validateDiscoveryBytes(
          sharding["payloadBytes"],
          `${prefix}.sharding.payloadBytes`,
          errors,
        );
        const blockMap = sharding["blockMap"];
        if (!isRecord(blockMap)) {
          errors.push(`Missing ${prefix}.sharding.blockMap`);
        } else {
          if (blockMap["totalBuckets"] !== 256) {
            errors.push(
              `${prefix}.sharding.blockMap.totalBuckets must equal 256`,
            );
          }
          if (
            !isPositiveInteger(blockMap["nonEmptyBuckets"]) ||
            (blockMap["nonEmptyBuckets"] as number) > 256
          ) {
            errors.push(
              `${prefix}.sharding.blockMap.nonEmptyBuckets must be in [1, 256]`,
            );
          }
          for (const field of [
            "totalBlocks",
            "rawBytes",
            "gzipBytes",
            "minShardRawBytes",
            "p50ShardRawBytes",
            "p95ShardRawBytes",
            "maxShardRawBytes",
            "minShardGzipBytes",
            "p50ShardGzipBytes",
            "p95ShardGzipBytes",
            "maxShardGzipBytes",
            "unshardedRawBytes",
            "unshardedGzipBytes",
          ] as const) {
            if (!isPositiveInteger(blockMap[field])) {
              errors.push(`Invalid ${prefix}.sharding.blockMap.${field}`);
            }
          }
        }
      }

      const pending = run["pendingFullD39Metrics"];
      if (!Array.isArray(pending) || pending.length === 0) {
        errors.push(
          `${prefix}.pendingFullD39Metrics must explicitly list unmeasured M1/M2/M3 metrics`,
        );
      }
    });
  }

  if (forbiddenPathSubstrings.length > 0) {
    const serialized = JSON.stringify(report);
    for (const forbidden of forbiddenPathSubstrings) {
      if (forbidden.length > 0 && serialized.includes(forbidden)) {
        errors.push("Scale probe report must not expose local machine paths");
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    investigationFlags: [],
  };
}
