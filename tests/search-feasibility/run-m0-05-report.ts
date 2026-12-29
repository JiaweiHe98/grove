import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

// Allow plain Node 26 type-stripping execution to resolve NodeNext ".js" -> ".ts" sibling imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      specifier.endsWith(".js") &&
      context.parentURL?.startsWith("file://")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      const tsPath = join(parentPath, "..", specifier.slice(0, -3) + ".ts");
      if (existsSync(tsPath)) {
        return { url: pathToFileURL(tsPath).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

function getPkgVersion(pkg: string): string {
  const raw = readFileSync(join("node_modules", pkg, "package.json"), "utf8");
  return (JSON.parse(raw) as { version: string }).version;
}

async function main() {
  const { buildCorpus } = await import("./corpus-builder.js");
  const {
    evaluateStrategyAgainstF03,
    runBrowserStrategyQuery,
    startStaticServer,
  } = await import("./harness.js");
  const { buildStrategyIndex, closePagefind } =
    await import("./pagefind-strategies.js");

  const workDir = mkdtempSync(join(tmpdir(), "grove-m0-05-report-"));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
  try {
    const libAlphaDir = "tests/fixtures/libraries/lib-alpha";
    const fullCorpus = buildCorpus({
      libraryDir: libAlphaDir,
      libraryId: "lib-alpha",
      scopeMode: "full",
      includeAccentDecoyStress: true,
      extraFilterTagsByArticleId: {
        "kb-exposure-quick": ["TagOnlySentinel"],
      },
      outDir: join(workDir, "site-full"),
    });
    const selectedCorpus = buildCorpus({
      libraryDir: libAlphaDir,
      libraryId: "lib-alpha",
      scopeMode: "selected",
      excludeArticleIds: ["kb-secret-partner"],
      outDir: join(workDir, "site-selected"),
    });

    const stratAFull = await buildStrategyIndex(
      "unified-zh",
      fullCorpus,
      join(workDir, "strat-a-full"),
    );
    const stratASel = await buildStrategyIndex(
      "unified-zh",
      selectedCorpus,
      join(workDir, "strat-a-sel"),
    );
    const stratBFull = await buildStrategyIndex(
      "per-language",
      fullCorpus,
      join(workDir, "strat-b-full"),
    );
    const stratBSel = await buildStrategyIndex(
      "per-language",
      selectedCorpus,
      join(workDir, "strat-b-sel"),
    );
    const autoCtrl = await buildStrategyIndex(
      "unified-auto",
      fullCorpus,
      join(workDir, "strat-auto-ctrl"),
    );
    await closePagefind();

    writeFileSync(
      join(workDir, "index.html"),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Library</title></head><body><h1>Library</h1></body></html>',
      "utf8",
    );
    server = await startStaticServer(workDir);
    browser = await chromium.launch();
    const chromiumVersion = browser.version();
    const page = await browser.newPage();
    await page.goto(`${server.url}/`);

    const reportA = await evaluateStrategyAgainstF03({
      page,
      strategy: "unified-zh",
      fullCorpus,
      fullStats: stratAFull,
      fullMountPrefix: "/strat-a-full",
      selectedCorpus,
      selectedStats: stratASel,
      selectedMountPrefix: "/strat-a-sel",
    });
    const reportB = await evaluateStrategyAgainstF03({
      page,
      strategy: "per-language",
      fullCorpus,
      fullStats: stratBFull,
      fullMountPrefix: "/strat-b-full",
      selectedCorpus,
      selectedStats: stratBSel,
      selectedMountPrefix: "/strat-b-sel",
    });
    const autoFr = await runBrowserStrategyQuery({
      page,
      mountPrefix: "/strat-auto-ctrl",
      strategy: "unified-auto",
      indexPaths: autoCtrl.indexPaths,
      corpus: fullCorpus,
      query: "école",
      mode: "default",
    });

    const probeResults = await page.evaluate(async () => {
      const results: Record<string, Record<string, number>> = {};
      const nativeImport = new Function("u", "return import(u)") as (
        u: string,
      ) => Promise<{
        init: () => Promise<void>;
        search: (q: string) => Promise<{ results: unknown[] }>;
      }>;
      for (const [label, path] of [
        ["unified-zh", "/strat-a-full/pagefind/pagefind.js"],
        ["per-lang-zh", "/strat-b-full/pagefind-zh/pagefind.js"],
        ["per-lang-en", "/strat-b-full/pagefind-en/pagefind.js"],
      ] as const) {
        const pf = await nativeImport(path);
        await pf.init();
        results[label] = {};
        for (const term of [
          "条件概率",
          "条件 概率",
          "新证据",
          "贝叶斯",
          "光圈",
          "apertures",
        ]) {
          const s = await pf.search(term);
          results[label][term] = s.results.length;
        }
      }
      return results;
    });

    const avgMs = (checks: readonly { queryMs: number }[]) =>
      Number(
        (
          checks.reduce((sum, c) => sum + c.queryMs, 0) /
          Math.max(1, checks.length)
        ).toFixed(2),
      );
    const maxMs = (checks: readonly { queryMs: number }[]) =>
      Number(Math.max(...checks.map((c) => c.queryMs)).toFixed(2));

    const summary = {
      versions: {
        node: process.version,
        pagefind: getPkgVersion("pagefind"),
        playwright: getPkgVersion("@playwright/test"),
        chromium: chromiumVersion,
        expectationSetVersion: reportA.expectationSetVersion,
      },
      timingNote: "Single-run measurements (not multi-sample percentiles).",
      corpus: {
        fullPublishedArticles: fullCorpus.articles.length,
        selectedPublishedArticles: selectedCorpus.articles.length,
        excludedDrafts: fullCorpus.excludedDraftCount,
        excludedRetired: fullCorpus.excludedRetiredCount,
        excludedByScope: selectedCorpus.excludedScopeCount,
      },
      strategies: {
        "unified-zh": {
          passed: reportA.passedCount,
          failed: reportA.failedCount,
          total: reportA.checks.length,
          executedFrozenQueryIds: reportA.executedFrozenQueryIds.length,
          buildMs: stratAFull.buildMs,
          totalBytes: stratAFull.totalBytes,
          indexChunkBytes: stratAFull.indexChunkBytes,
          indexDataBytes: stratAFull.indexDataBytes,
          indexDataFileCount: stratAFull.indexDataFileCount,
          runtimeAssetBytes: stratAFull.runtimeAssetBytes,
          runtimeAssetFileCount: stratAFull.runtimeAssetFileCount,
          unusedUiBundleBytes: stratAFull.unusedUiBundleBytes,
          fileCount: stratAFull.fileCount,
          chunkCounts: stratAFull.chunkCounts,
          perIndexPages: stratAFull.perIndexPages,
          avgQueryMs: avgMs(reportA.checks),
          maxQueryMs: maxMs(reportA.checks),
          collimatedRawSubResults: reportA.collimatedRawSubResults,
          aperturesPagefindRawCount: reportA.aperturesPagefindRawCount,
        },
        "per-language": {
          passed: reportB.passedCount,
          failed: reportB.failedCount,
          total: reportB.checks.length,
          executedFrozenQueryIds: reportB.executedFrozenQueryIds.length,
          buildMs: stratBFull.buildMs,
          totalBytes: stratBFull.totalBytes,
          indexChunkBytes: stratBFull.indexChunkBytes,
          indexDataBytes: stratBFull.indexDataBytes,
          indexDataFileCount: stratBFull.indexDataFileCount,
          runtimeAssetBytes: stratBFull.runtimeAssetBytes,
          runtimeAssetFileCount: stratBFull.runtimeAssetFileCount,
          unusedUiBundleBytes: stratBFull.unusedUiBundleBytes,
          fileCount: stratBFull.fileCount,
          chunkCounts: stratBFull.chunkCounts,
          perIndexPages: stratBFull.perIndexPages,
          avgQueryMs: avgMs(reportB.checks),
          maxQueryMs: maxMs(reportB.checks),
          collimatedRawSubResults: reportB.collimatedRawSubResults,
          aperturesPagefindRawCount: reportB.aperturesPagefindRawCount,
        },
        "unified-auto-control": {
          buildMs: autoCtrl.buildMs,
          totalBytes: autoCtrl.totalBytes,
          indexChunkBytes: autoCtrl.indexChunkBytes,
          indexDataBytes: autoCtrl.indexDataBytes,
          runtimeAssetBytes: autoCtrl.runtimeAssetBytes,
          ecoleHitsFromEnHome: autoFr.rawCandidateCount,
        },
      },
      segmentationProbe: probeResults,
      negativeControlDetails: {
        "unified-zh": reportA.checks.filter(
          (c) =>
            c.id.includes("sentinel") ||
            c.id.includes("tag-only") ||
            c.id.includes("retired"),
        ),
        "per-language": reportB.checks.filter(
          (c) =>
            c.id.includes("sentinel") ||
            c.id.includes("tag-only") ||
            c.id.includes("retired"),
        ),
      },
      failedChecks: {
        "unified-zh": reportA.checks.filter((c) => !c.passed),
        "per-language": reportB.checks.filter((c) => !c.passed),
      },
    };
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser?.close();
    await server?.close();
    await closePagefind();
    rmSync(workDir, { recursive: true, force: true });
  }
}

await main();
