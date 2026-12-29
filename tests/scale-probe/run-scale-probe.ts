import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import {
  arch,
  cpus,
  homedir,
  platform,
  release,
  tmpdir,
  totalmem,
} from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type {
  D39Environment,
  ScaleProbeReport,
  ScaleProbeRun,
} from "./protocol.js";

// NodeNext tsconfig requires .js extensions on relative TS imports; map missing
// sibling .js specifiers to .ts so Node 24/26 native type-stripping can execute
// this script directly without a build step or loader flags.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      specifier.endsWith(".js") &&
      context.parentURL?.startsWith("file:")
    ) {
      const candidateUrl = new URL(
        `${specifier.slice(0, -3)}.ts`,
        context.parentURL,
      );
      if (existsSync(fileURLToPath(candidateUrl))) {
        return { url: candidateUrl.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const [
  {
    buildStaticSiteWithShards,
    compareSiteDirectoriesByteParity,
    incrementalSingleArticleUpdate,
    runPagefindIndex,
  },
  { generateScaleDataset, SCALE_DATASET_VERSION },
  {
    computePercentiles,
    D39_WARM_SAMPLE_COUNT_MIN,
    PERCENTILE_METHOD,
    validateScaleProbeReport,
  },
] = await Promise.all([
  import("./build-and-shard.js"),
  import("./generate-scale-dataset.js"),
  import("./protocol.js"),
]);

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function readPnpmVersion(): string {
  const userAgent = process.env["npm_config_user_agent"];
  if (userAgent) {
    const match = /pnpm\/([0-9]+\.[0-9]+\.[0-9]+)/.exec(userAgent);
    if (match?.[1]) return match[1];
  }
  try {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      packageManager?: string;
    };
    if (typeof pkg.packageManager === "string") {
      return pkg.packageManager.replace(/^pnpm@/, "");
    }
  } catch {
    // Fall back below if invoked outside repository root.
  }
  return "unknown";
}

function buildEditedMarkdown(
  original: string,
  editIndex: number,
  articleId: string,
  editTitleAndAlias: boolean,
): string {
  let updated = original.replace(
    /^summary: .+$/m,
    `summary: Incrementally updated synthetic summary revision ${String(editIndex + 1)} for ${articleId} covering 光圈 and Bayes.`,
  );
  updated = updated.replace(
    "## Core observations\n",
    `## Core observations\n\nIncremental revision note ${String(editIndex + 1)} for ${articleId}: 增量更新校验与 vérification incrémentale.\n`,
  );
  if (editTitleAndAlias) {
    updated = updated.replace(
      /^title: .+$/m,
      `title: Updated synthetic note ${articleId} rev ${String(editIndex + 1)}`,
    );
    updated = updated.replace(
      /^aliases: \[.*\]$/m,
      `aliases: ["INC-${articleId}", "Révision ${String(editIndex + 1)}"]`,
    );
  }
  return updated;
}

function parseCountsFromArgs(argv: readonly string[]): number[] {
  for (const arg of argv) {
    if (arg.startsWith("--counts=")) {
      const parsed = arg
        .slice("--counts=".length)
        .split(",")
        .map((part) => Number(part.trim()));
      if (
        parsed.length > 0 &&
        parsed.every((n) => Number.isInteger(n) && n >= 20)
      ) {
        return parsed;
      }
      throw new Error(`Invalid --counts argument: ${arg}`);
    }
  }
  return [1000, 10000];
}

async function runSingleScale(articleCount: number): Promise<ScaleProbeRun> {
  const workDir = mkdtempSync(join(tmpdir(), "grove-scale-probe-"));
  const datasetDir = join(workDir, "dataset");
  const coldSiteDir = join(workDir, "site-cold");
  const warmSiteDir = join(workDir, "site-warm");
  const parityCleanDir = join(workDir, "site-parity-clean");

  try {
    const genStart = performance.now();
    const dataset = generateScaleDataset(datasetDir, articleCount);
    const generationMs = round3(performance.now() - genStart);

    const coldBuild = buildStaticSiteWithShards(datasetDir, coldSiteDir);
    const warmBuild = buildStaticSiteWithShards(datasetDir, warmSiteDir);

    const pagefind = await runPagefindIndex(warmSiteDir, "zh");

    // Pick 20 distinct regular articles spread across categories.
    const regularIds = [...warmBuild.state.articles.keys()]
      .filter((id) => id.startsWith("art-"))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const stride = Math.max(
      1,
      Math.floor(regularIds.length / D39_WARM_SAMPLE_COUNT_MIN),
    );
    const selectedTargets: Array<{
      readonly id: string;
      readonly relPath: string;
      readonly updatedMarkdown: string;
      readonly editTitleAndAlias: boolean;
    }> = [];

    for (let i = 0; i < D39_WARM_SAMPLE_COUNT_MIN; i++) {
      const id = regularIds[i * stride];
      if (!id) {
        throw new Error(
          `Insufficient regular articles for ${String(i)}th edit`,
        );
      }
      const parsed = warmBuild.state.articles.get(id);
      if (!parsed) {
        throw new Error(`Missing parsed article for ${id}`);
      }
      const origMarkdown = readFileSync(
        join(datasetDir, parsed.sourceRelativePath),
        "utf8",
      );
      const editTitleAndAlias = i >= 16;
      selectedTargets.push({
        id,
        relPath: parsed.sourceRelativePath,
        updatedMarkdown: buildEditedMarkdown(
          origMarkdown,
          i,
          id,
          editTitleAndAlias,
        ),
        editTitleAndAlias,
      });
    }

    const incSamples: number[] = [];
    let bodyOnlyFilesWritten = 0;
    let titleAliasFilesWritten = 0;

    for (const target of selectedTargets) {
      const res = incrementalSingleArticleUpdate(
        warmBuild.state,
        target.id,
        target.updatedMarkdown,
      );
      incSamples.push(res.durationMs);
      if (target.editTitleAndAlias) {
        titleAliasFilesWritten = Math.max(
          titleAliasFilesWritten,
          res.filesWritten.length,
        );
      } else {
        bodyOnlyFilesWritten = Math.max(
          bodyOnlyFilesWritten,
          res.filesWritten.length,
        );
      }
    }

    // Apply identical edits to dataset and verify clean-vs-incremental byte parity.
    for (const target of selectedTargets) {
      writeFileSync(
        join(datasetDir, target.relPath),
        target.updatedMarkdown,
        "utf8",
      );
    }
    buildStaticSiteWithShards(datasetDir, parityCleanDir);
    const parity = compareSiteDirectoriesByteParity(
      warmSiteDir,
      parityCleanDir,
      ["pagefind"],
    );

    const dist = computePercentiles(incSamples);

    return {
      dataset: {
        datasetVersion: dataset.manifest.datasetVersion,
        articleCount: dataset.manifest.articleCount,
        categoryCount: dataset.manifest.categoryCount,
        totalBytes: dataset.manifest.totalBytes,
        manifestDigest: dataset.manifest.manifestDigest,
        generationMs,
      },
      buildId: coldBuild.state.buildId,
      coldBuild: {
        cleanBuildMs: coldBuild.cleanBuildMs,
        peakRssMb: coldBuild.peakRssMb,
        peakHeapUsedMb: coldBuild.peakHeapUsedMb,
        htmlTotalBytes: coldBuild.sharding.htmlTotalBytes,
        htmlFileCount: coldBuild.sharding.htmlFileCount,
      },
      warmBuild: {
        cleanBuildMs: warmBuild.cleanBuildMs,
        peakRssMb: warmBuild.peakRssMb,
        peakHeapUsedMb: warmBuild.peakHeapUsedMb,
        htmlTotalBytes: warmBuild.sharding.htmlTotalBytes,
        htmlFileCount: warmBuild.sharding.htmlFileCount,
      },
      pagefind,
      incrementalPreview: {
        sampleCount: dist.sampleCount,
        percentiles: {
          sampleCount: dist.sampleCount,
          min: round3(dist.min),
          p50: round3(dist.p50),
          p95: round3(dist.p95),
          p99: round3(dist.p99),
          max: round3(dist.max),
          mean: round3(dist.mean),
        },
        parityVerified: parity.parityVerified,
        parityCheckedFiles: parity.checkedFiles,
        parityMismatches:
          parity.mismatchedFiles.length +
          parity.onlyInFirst.length +
          parity.onlyInSecond.length,
        bodyOnlyFilesWritten,
        titleAliasFilesWritten,
        modifiedArticleCount: selectedTargets.length,
      },
      sharding: coldBuild.sharding,
      pendingFullD39Metrics: [
        { metric: "firstScreenMs", reason: "pending-m1-reader-ui" },
        {
          metric: "warmSearchLatencyMs",
          reason: "pending-m2-browser-pagefind-adapter",
        },
        {
          metric: "singleSaveLatencyMs",
          reason: "pending-m3-personal-service",
        },
      ],
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const counts = parseCountsFromArgs(process.argv.slice(2));
  const runs: ScaleProbeRun[] = [];
  for (const count of counts) {
    runs.push(await runSingleScale(count));
  }

  const lastRun = runs[runs.length - 1];
  const cpuInfo = cpus();
  const environment: D39Environment = {
    os: `${platform()} ${arch()} ${release()}`,
    cpu: `${String(cpuInfo.length)}x ${cpuInfo[0]?.model.trim() ?? "unknown"}`,
    memory: `${(totalmem() / (1024 * 1024 * 1024)).toFixed(2)} GiB`,
    nodeVersion: process.version,
    pnpmVersion: readPnpmVersion(),
    buildId: lastRun?.buildId ?? "unknown",
    datasetVersion: SCALE_DATASET_VERSION,
  };

  const report: ScaleProbeReport = {
    schemaVersion: 1,
    reportKind: "m0-09-scale-probe",
    percentileMethod: PERCENTILE_METHOD,
    environment,
    caveats: {
      coldWarmBuilds:
        "Cold and warm clean builds are single same-process runs without OS page-cache drops; treat differences as indicative single-run timings rather than isolated cold-disk benchmarks.",
      incrementalPreviewScope:
        "Incremental single-article preview latency excludes full Pagefind re-indexing (~23-27 s at 10,000 articles); live preview updates HTML, affected preview shard, affected block-map shard, tree/aliases when changed, and manifest.json only.",
      memoryAccounting:
        "peakRssMb and peakHeapUsedMb reflect the Node.js process RSS/heap only and exclude the out-of-process pagefind_extended Rust subprocess RSS.",
    },
    runs,
  };

  const validation = validateScaleProbeReport(report, [tmpdir(), homedir()]);
  const json = JSON.stringify(report, null, 2);
  if (!validation.valid) {
    process.stderr.write(
      `Scale probe report validation failed:\n${validation.errors.join("\n")}\n`,
    );
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`${json}\n`);
}

await main();
