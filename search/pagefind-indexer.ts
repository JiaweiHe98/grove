import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import * as pagefind from "pagefind";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";

export interface PagefindArticleInput {
  readonly articleId: string;
  readonly route: string;
}

export interface BuildPagefindIndexOptions {
  readonly stagingDir: string;
  readonly basePath: string;
  readonly articles: readonly PagefindArticleInput[];
  readonly outputSubdir?: string;
}

export interface BuildPagefindIndexResult {
  readonly outputDir: string;
  readonly indexedArticleCount: number;
  readonly strippedAssetCount: number;
  readonly totalBytes: number;
  readonly fileCount: number;
}

function isUnusedPagefindUiAsset(fileName: string): boolean {
  return (
    fileName.startsWith("pagefind-ui.") ||
    fileName.startsWith("pagefind-modular-ui.") ||
    fileName.startsWith("pagefind-component-ui.") ||
    fileName === "pagefind-highlight.js"
  );
}

/**
 * Removes unused Pagefind UI bundles from the static export per ADR 0004.
 */
export function stripUnusedPagefindUiAssets(pagefindDir: string): number {
  if (!existsSync(pagefindDir)) return 0;
  let removed = 0;
  for (const entry of readdirSync(pagefindDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (isUnusedPagefindUiAsset(entry.name)) {
      rmSync(join(pagefindDir, entry.name), { force: true });
      removed += 1;
    }
  }
  return removed;
}

/**
 * Ensures every element carrying `data-grove-ignore` (assistive MathML, copy
 * buttons, code/math toolbars, footnote backlinks) also carries
 * `data-pagefind-ignore="true"` so Pagefind never indexes duplicate or UI text.
 */
export function prepareArticleHtmlForPagefind(rawHtml: string): string {
  // Match opening HTML tags outside <script>/<style> bodies safely.
  let result = "";
  let idx = 0;
  while (idx < rawHtml.length) {
    const lt = rawHtml.indexOf("<", idx);
    if (lt === -1) {
      result += rawHtml.slice(idx);
      break;
    }
    result += rawHtml.slice(idx, lt);
    if (rawHtml.startsWith("<!--", lt)) {
      const endComment = rawHtml.indexOf("-->", lt + 4);
      if (endComment === -1) {
        result += rawHtml.slice(lt);
        break;
      }
      result += rawHtml.slice(lt, endComment + 3);
      idx = endComment + 3;
      continue;
    }
    const gt = findTagEnd(rawHtml, lt + 1);
    if (gt === -1) {
      result += rawHtml.slice(lt);
      break;
    }
    const tag = rawHtml.slice(lt, gt + 1);
    const lowerTag = tag.toLowerCase();
    if (lowerTag.startsWith("<script") || lowerTag.startsWith("<style")) {
      const closeName = lowerTag.startsWith("<script") ? "</script" : "</style";
      const closePos = rawHtml.toLowerCase().indexOf(closeName, gt + 1);
      if (closePos === -1) {
        result += rawHtml.slice(lt);
        break;
      }
      const closeGt = rawHtml.indexOf(">", closePos);
      if (closeGt === -1) {
        result += rawHtml.slice(lt);
        break;
      }
      result += rawHtml.slice(lt, closeGt + 1);
      idx = closeGt + 1;
      continue;
    }

    if (
      !tag.startsWith("</") &&
      !tag.startsWith("<!") &&
      /(?:^|\s)data-grove-ignore(?:\s|=|\/?>)/.test(tag) &&
      !/(?:^|\s)data-pagefind-ignore(?:\s|=|\/?>)/.test(tag)
    ) {
      const selfCloseIdx = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1;
      result +=
        tag.slice(0, selfCloseIdx) +
        ' data-pagefind-ignore="true"' +
        tag.slice(selfCloseIdx);
    } else {
      result += tag;
    }
    idx = gt + 1;
  }
  return result;
}

function findTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function routeToStagedHtmlPath(
  stagingDir: string,
  basePath: string,
  route: string,
): string {
  const cleanBase =
    basePath && basePath !== "/"
      ? `/${basePath.replace(/^\/+|\/+$/g, "")}`
      : "";
  let rel = route;
  if (cleanBase && rel.startsWith(`${cleanBase}/`)) {
    rel = rel.slice(cleanBase.length);
  } else if (cleanBase && rel === cleanBase) {
    rel = "/";
  }
  rel = rel.replace(/^\/+/, "");
  if (rel === "" || rel.endsWith("/")) {
    rel = posix.join(rel, "index.html");
  }
  return join(stagingDir, rel);
}

function measureDirectory(dir: string): {
  readonly totalBytes: number;
  readonly fileCount: number;
} {
  let totalBytes = 0;
  let fileCount = 0;
  const walk = (cur: string): void => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        totalBytes += statSync(full).size;
        fileCount += 1;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return { totalBytes, fileCount };
}

/**
 * Builds the ADR 0004 unified `forceLanguage: "zh"` Pagefind 1.6.0 index
 * exclusively from staged published article HTML files (never retired notices,
 * home, category indexes, list pages, or 404).
 */
export async function buildPagefindIndex(
  options: BuildPagefindIndexOptions,
): Promise<BuildPagefindIndexResult> {
  const outputSubdir = options.outputSubdir ?? "_grove/pagefind";
  const outputDir = join(options.stagingDir, outputSubdir);

  const created = await pagefind.createIndex({ forceLanguage: "zh" });
  if (created.errors.length > 0 || !created.index) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      `Failed to initialize Pagefind index: ${created.errors.join("; ")}`,
    );
  }

  let indexedArticleCount = 0;
  try {
    for (const article of options.articles) {
      const htmlPath = routeToStagedHtmlPath(
        options.stagingDir,
        options.basePath,
        article.route,
      );
      if (!existsSync(htmlPath)) {
        throw new GroveError(
          GROVE_ERROR_CODES.NOT_FOUND,
          `Missing staged HTML for published article '${article.articleId}'`,
          { field: article.articleId },
        );
      }
      const rawHtml = readFileSync(htmlPath, "utf8");
      const prepared = prepareArticleHtmlForPagefind(rawHtml);
      const added = await created.index.addHTMLFile({
        url: article.route,
        content: prepared,
      });
      if (added.errors.length > 0) {
        throw new GroveError(
          GROVE_ERROR_CODES.PERSISTENCE_ERROR,
          `Pagefind failed to index '${article.articleId}': ${added.errors.join("; ")}`,
          { field: article.articleId },
        );
      }
      indexedArticleCount += 1;
    }

    const written = await created.index.writeFiles({ outputPath: outputDir });
    if (written.errors.length > 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        `Pagefind failed to write output: ${written.errors.join("; ")}`,
      );
    }
  } finally {
    try {
      await created.index.deleteIndex();
    } catch {
      // Ignore cleanup error after failure.
    }
    try {
      await pagefind.close();
    } catch {
      // Ignore close error if worker already exited.
    }
  }

  const strippedAssetCount = stripUnusedPagefindUiAssets(outputDir);
  const measured = measureDirectory(outputDir);
  return {
    outputDir,
    indexedArticleCount,
    strippedAssetCount,
    totalBytes: measured.totalBytes,
    fileCount: measured.fileCount,
  };
}
