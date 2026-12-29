import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import * as pagefind from "pagefind";
import type { BuiltCorpus } from "./corpus-builder.js";

export type StrategyId = "unified-zh" | "per-language" | "unified-auto";

export interface IndexStats {
  readonly strategy: StrategyId;
  readonly indexPaths: readonly string[];
  readonly buildMs: number;
  readonly totalBytes: number;
  readonly fileCount: number;
  readonly indexChunkBytes: number;
  readonly indexDataBytes: number;
  readonly indexDataFileCount: number;
  readonly runtimeAssetBytes: number;
  readonly runtimeAssetFileCount: number;
  readonly unusedUiBundleBytes: number;
  readonly chunkCounts: {
    readonly index: number;
    readonly fragment: number;
    readonly filter: number;
    readonly meta: number;
  };
  readonly perIndexPages: Readonly<Record<string, number>>;
  readonly errors: readonly string[];
}

function isUnusedUiAsset(name: string): boolean {
  return (
    name.startsWith("pagefind-ui.") ||
    name.startsWith("pagefind-modular-ui.") ||
    name.startsWith("pagefind-component-ui.") ||
    name === "pagefind-highlight.js"
  );
}

function measureDir(dir: string): {
  totalBytes: number;
  fileCount: number;
  indexChunkBytes: number;
  indexDataBytes: number;
  indexDataFileCount: number;
  runtimeAssetBytes: number;
  runtimeAssetFileCount: number;
  unusedUiBundleBytes: number;
  index: number;
  fragment: number;
  filter: number;
  meta: number;
} {
  let totalBytes = 0;
  let fileCount = 0;
  let indexChunkBytes = 0;
  let indexDataBytes = 0;
  let indexDataFileCount = 0;
  let runtimeAssetBytes = 0;
  let runtimeAssetFileCount = 0;
  let unusedUiBundleBytes = 0;
  let index = 0;
  let fragment = 0;
  let filter = 0;
  let meta = 0;

  function walk(cur: string) {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const size = statSync(full).size;
        totalBytes += size;
        fileCount++;
        const isPfData =
          entry.name.endsWith(".pf_index") ||
          entry.name.endsWith(".pf_fragment") ||
          entry.name.endsWith(".pf_filter") ||
          entry.name.endsWith(".pf_meta") ||
          entry.name === "pagefind-entry.json";
        if (isPfData) {
          indexDataBytes += size;
          indexDataFileCount++;
        } else {
          runtimeAssetBytes += size;
          runtimeAssetFileCount++;
          if (isUnusedUiAsset(entry.name)) {
            unusedUiBundleBytes += size;
          }
        }
        if (entry.name.endsWith(".pf_index")) {
          index++;
          indexChunkBytes += size;
        } else if (entry.name.endsWith(".pf_fragment")) {
          fragment++;
        } else if (entry.name.endsWith(".pf_filter")) {
          filter++;
        } else if (entry.name.endsWith(".pf_meta")) {
          meta++;
        }
      }
    }
  }
  walk(dir);
  return {
    totalBytes,
    fileCount,
    indexChunkBytes,
    indexDataBytes,
    indexDataFileCount,
    runtimeAssetBytes,
    runtimeAssetFileCount,
    unusedUiBundleBytes,
    index,
    fragment,
    filter,
    meta,
  };
}

export async function buildStrategyIndex(
  strategy: StrategyId,
  corpus: BuiltCorpus,
  strategyRootDir: string,
): Promise<IndexStats> {
  const t0 = performance.now();
  const errors: string[] = [];
  const indexPaths: string[] = [];
  const perIndexPages: Record<string, number> = {};

  if (strategy === "unified-zh" || strategy === "unified-auto") {
    const cfg = strategy === "unified-zh" ? { forceLanguage: "zh" } : {};
    const created = await pagefind.createIndex(cfg);
    errors.push(...created.errors);
    if (!created.index) {
      throw new Error(`Failed to create Pagefind index for ${strategy}`);
    }
    let count = 0;
    for (const article of corpus.articles) {
      const added = await created.index.addHTMLFile({
        url: article.route,
        content: article.html,
      });
      errors.push(...added.errors);
      count++;
    }
    const outputPath = join(strategyRootDir, "pagefind");
    const written = await created.index.writeFiles({ outputPath });
    errors.push(...written.errors);
    await created.index.deleteIndex();
    indexPaths.push("pagefind");
    perIndexPages[strategy] = count;

    const m = measureDir(outputPath);
    return {
      strategy,
      indexPaths,
      buildMs: Number((performance.now() - t0).toFixed(2)),
      totalBytes: m.totalBytes,
      fileCount: m.fileCount,
      indexChunkBytes: m.indexChunkBytes,
      indexDataBytes: m.indexDataBytes,
      indexDataFileCount: m.indexDataFileCount,
      runtimeAssetBytes: m.runtimeAssetBytes,
      runtimeAssetFileCount: m.runtimeAssetFileCount,
      unusedUiBundleBytes: m.unusedUiBundleBytes,
      chunkCounts: {
        index: m.index,
        fragment: m.fragment,
        filter: m.filter,
        meta: m.meta,
      },
      perIndexPages,
      errors,
    };
  }

  // Strategy B: parallel per-language indexes (zh, en, fr).
  // Mixed-language articles are indexed into every detected target language index.
  let totalBytes = 0;
  let fileCount = 0;
  let indexChunkBytes = 0;
  let indexDataBytes = 0;
  let indexDataFileCount = 0;
  let runtimeAssetBytes = 0;
  let runtimeAssetFileCount = 0;
  let unusedUiBundleBytes = 0;
  let idxChunks = 0;
  let fragChunks = 0;
  let filterChunks = 0;
  let metaChunks = 0;

  for (const lang of ["zh", "en", "fr"] as const) {
    const created = await pagefind.createIndex({ forceLanguage: lang });
    errors.push(...created.errors);
    if (!created.index) {
      throw new Error(`Failed to create Pagefind index for lang=${lang}`);
    }
    let count = 0;
    for (const article of corpus.articles) {
      if (!article.targetLanguages.includes(lang)) continue;
      const added = await created.index.addHTMLFile({
        url: article.route,
        content: article.html,
      });
      errors.push(...added.errors);
      count++;
    }
    const rel = `pagefind-${lang}`;
    const outputPath = join(strategyRootDir, rel);
    const written = await created.index.writeFiles({ outputPath });
    errors.push(...written.errors);
    await created.index.deleteIndex();
    indexPaths.push(rel);
    perIndexPages[lang] = count;

    const m = measureDir(outputPath);
    totalBytes += m.totalBytes;
    fileCount += m.fileCount;
    indexChunkBytes += m.indexChunkBytes;
    indexDataBytes += m.indexDataBytes;
    indexDataFileCount += m.indexDataFileCount;
    runtimeAssetBytes += m.runtimeAssetBytes;
    runtimeAssetFileCount += m.runtimeAssetFileCount;
    unusedUiBundleBytes += m.unusedUiBundleBytes;
    idxChunks += m.index;
    fragChunks += m.fragment;
    filterChunks += m.filter;
    metaChunks += m.meta;
  }

  return {
    strategy,
    indexPaths,
    buildMs: Number((performance.now() - t0).toFixed(2)),
    totalBytes,
    fileCount,
    indexChunkBytes,
    indexDataBytes,
    indexDataFileCount,
    runtimeAssetBytes,
    runtimeAssetFileCount,
    unusedUiBundleBytes,
    chunkCounts: {
      index: idxChunks,
      fragment: fragChunks,
      filter: filterChunks,
      meta: metaChunks,
    },
    perIndexPages,
    errors,
  };
}

export async function closePagefind(): Promise<void> {
  await pagefind.close();
}
