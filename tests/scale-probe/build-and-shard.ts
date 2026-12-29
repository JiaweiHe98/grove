import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import { close as closePagefind, createIndex } from "pagefind";
import { SCALE_LIBRARY_ID } from "./generate-scale-dataset.js";
import { computePercentiles, type ScaleProbeShardStats } from "./protocol.js";

export const SHARD_BUCKET_COUNT = 256;
export const DEFAULT_BASE_PATH = "/";
export const DEFAULT_SCOPE_ID = "full";
const READ_ZH_CHARS_PER_MIN = 350;
const READ_EN_WORDS_PER_MIN = 220;
const READ_FR_WORDS_PER_MIN = 220;
const READ_CODE_LINES_PER_MIN = 30;
const READ_DISPLAY_MATH_SECONDS = 12;
const READ_ORDINARY_FIGURE_SECONDS = 15;
const READ_COMPLEX_FIGURE_SECONDS = 30;

export interface ParsedRelation {
  readonly kind: string;
  readonly target: string;
  readonly reason: string;
}

export interface ParsedArticle {
  readonly id: string;
  readonly title: string;
  readonly language: string;
  readonly type: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly complexFigures: readonly string[];
  readonly relations: readonly ParsedRelation[];
  readonly dir: string;
  readonly sourceRelativePath: string;
  readonly bodyMarkdown: string;
  readonly readSeconds: number;
  readonly contentVersion: string;
  readonly metaVersion: string;
}

export interface PreviewEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly type: string;
  readonly lang: string;
  readonly dir: string;
  readonly tags: readonly string[];
  readonly readSeconds: number;
  readonly url: string;
}

export interface TreeEntry {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly lang: string;
  readonly url: string;
}

export interface TreeCategory {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly indexArticleId: string | null;
  readonly children: readonly TreeEntry[];
}

export type BlockKind =
  "title" | "heading" | "paragraph" | "caption" | "code" | "display-math";

export interface BlockMapBlock {
  readonly blockId: string;
  readonly kind: BlockKind;
  readonly order: number;
  readonly headingPath: readonly string[];
  readonly headingAnchor: string;
  readonly text: string;
  readonly isCollapsed: boolean;
}

export interface BlockMapArticleEntry {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly tags: readonly string[];
  readonly blocks: readonly BlockMapBlock[];
}

export interface StaticDiscoveryManifest {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly mode: "static";
  readonly schemaVersion: 1;
  readonly assets: {
    readonly tree: string;
    readonly aliases: string;
    readonly previewPrefix: string;
    readonly previewBuckets: readonly string[];
    readonly blockMapPrefix: string;
    readonly blockMapBuckets: readonly string[];
  };
}

export interface BuildState {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly basePath: string;
  readonly outDir: string;
  readonly articles: Map<string, ParsedArticle>;
  readonly blockMapById: Map<string, BlockMapArticleEntry>;
  readonly htmlBytesById: Map<string, number>;
  readonly buckets: Map<string, Set<string>>;
  treeAssetPath: string;
  aliasesAssetPath: string;
  treeHash: string;
  aliasesHash: string;
  buildId: string;
  manifest: StaticDiscoveryManifest;
}

export interface BuildResult {
  readonly state: BuildState;
  readonly cleanBuildMs: number;
  readonly peakRssMb: number;
  readonly peakHeapUsedMb: number;
  readonly sharding: ScaleProbeShardStats;
}

export interface IncrementalUpdateResult {
  readonly durationMs: number;
  readonly filesWritten: readonly string[];
  readonly bucketUpdated: string;
  readonly treeChanged: boolean;
  readonly aliasesChanged: boolean;
  readonly buildId: string;
}

export interface ParityCheckResult {
  readonly parityVerified: boolean;
  readonly checkedFiles: number;
  readonly mismatchedFiles: readonly string[];
  readonly onlyInFirst: readonly string[];
  readonly onlyInSecond: readonly string[];
}

export interface PagefindMeasureResult {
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
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function shortHash(input: string | Buffer): string {
  return sha256Hex(input).slice(0, 12);
}

/** Computes ADR 0003 deterministic 256-bucket SHA-256 hex prefix ("00".."ff"). */
export function getShardBucket(articleId: string): string {
  return sha256Hex(articleId).slice(0, 2);
}

function normalizeBasePath(basePath: string): string {
  let normalized = basePath.trim();
  if (!normalized.startsWith("/")) normalized = `/${normalized}`;
  if (!normalized.endsWith("/")) normalized = `${normalized}/`;
  return normalized;
}

function articleUrl(
  article: { readonly id: string; readonly type: string },
  basePath: string,
): string {
  return article.type === "index"
    ? `${basePath}c/${article.id}/`
    : `${basePath}a/${article.id}/`;
}

function articleHtmlRelativePath(article: {
  readonly id: string;
  readonly type: string;
}): string {
  return article.type === "index"
    ? `c/${article.id}/index.html`
    : `a/${article.id}/index.html`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeHref(rawHref: string, basePath: string): string {
  const trimmed = rawHref.trim();
  if (
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("//")
  ) {
    return "#";
  }
  const [pathPart = "", fragment] = trimmed.split("#");
  if (pathPart.endsWith(".md")) {
    const stem = pathPart.split("/").pop()?.replace(/\.md$/, "") ?? "";
    if (/^[a-z0-9][a-z0-9_-]*$/.test(stem)) {
      const target =
        stem === "index"
          ? basePath
          : stem.endsWith("-index")
            ? `${basePath}c/${stem}/`
            : `${basePath}a/${stem}/`;
      return fragment ? `${target}#${encodeURIComponent(fragment)}` : target;
    }
  }
  return trimmed;
}

function parseInlineStringList(raw: string): string[] {
  const inner = raw.trim();
  if (!inner.startsWith("[") || !inner.endsWith("]")) return [];
  const body = inner.slice(1, -1).trim();
  if (body.length === 0) return [];
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? "";
    if (ch === "\\" && inQuotes && i + 1 < body.length) {
      current += body[i + 1] ?? "";
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      const cleaned = current.trim();
      if (cleaned.length > 0) result.push(cleaned);
      current = "";
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail.length > 0) result.push(tail);
  return result;
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function estimateReadSeconds(
  bodyMarkdown: string,
  language: string,
  complexFigures: readonly string[],
): number {
  const lines = bodyMarkdown.split("\n");
  let inCode = false;
  let inMath = false;
  let codeLines = 0;
  let displayMathCount = 0;
  let ordinaryFigures = 0;
  let complexCount = 0;
  const proseParts: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      if (trimmed.length > 0) codeLines++;
      continue;
    }
    if (trimmed === "$$") {
      if (!inMath) {
        inMath = true;
        displayMathCount++;
      } else {
        inMath = false;
      }
      continue;
    }
    if (inMath) continue;

    const imgMatch = /^!\[[^\]]*\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch && imgMatch[1] !== undefined) {
      if (complexFigures.includes(imgMatch[1])) {
        complexCount++;
      } else {
        ordinaryFigures++;
      }
      continue;
    }
    proseParts.push(line.replace(/\$[^$]+\$/g, " "));
  }

  const prose = proseParts.join(" ");
  const zhChars = (prose.match(/\p{Script=Han}/gu) ?? []).length;
  const nonHan = prose.replace(/\p{Script=Han}/gu, " ");
  const words = (
    nonHan.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:'[A-Za-zÀ-ÖØ-öø-ÿ]+)*/g) ?? []
  ).length;
  const wordRate =
    language === "fr" ? READ_FR_WORDS_PER_MIN : READ_EN_WORDS_PER_MIN;

  const seconds =
    (zhChars / READ_ZH_CHARS_PER_MIN) * 60 +
    (words / wordRate) * 60 +
    (codeLines / READ_CODE_LINES_PER_MIN) * 60 +
    displayMathCount * READ_DISPLAY_MATH_SECONDS +
    ordinaryFigures * READ_ORDINARY_FIGURE_SECONDS +
    complexCount * READ_COMPLEX_FIGURE_SECONDS;

  return Math.max(1, Math.round(seconds));
}

/** Parses synthetic Grove article Markdown (frontmatter + body) deterministically. */
export function parseArticleMarkdown(
  markdown: string,
  sourceRelativePath: string,
): ParsedArticle {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    throw new Error(`Missing YAML frontmatter in ${sourceRelativePath}`);
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    throw new Error(`Unclosed YAML frontmatter in ${sourceRelativePath}`);
  }
  const frontmatter = normalized.slice(4, endIdx);
  const bodyMarkdown = normalized.slice(endIdx + 5);

  let id = "";
  let title = "";
  let language = "en";
  let type = "concept";
  let summary = "";
  let tags: string[] = [];
  let aliases: string[] = [];
  const complexFigures: string[] = [];
  const relations: ParsedRelation[] = [];

  let section: "" | "complexFigures" | "relations" = "";
  let currentRel: { kind: string; target: string; reason: string } | null =
    null;

  const flushRel = (): void => {
    if (currentRel && currentRel.target.length > 0) {
      relations.push({
        kind: currentRel.kind,
        target: currentRel.target,
        reason: currentRel.reason,
      });
    }
    currentRel = null;
  };

  for (const rawLine of frontmatter.split("\n")) {
    if (rawLine.startsWith("  - ") && section === "complexFigures") {
      complexFigures.push(unquoteYaml(rawLine.slice(4)));
      continue;
    }
    if (rawLine.startsWith("  - kind:") && section === "relations") {
      flushRel();
      currentRel = {
        kind: unquoteYaml(rawLine.slice("  - kind:".length)),
        target: "",
        reason: "",
      };
      continue;
    }
    if (
      rawLine.startsWith("    target:") &&
      section === "relations" &&
      currentRel
    ) {
      currentRel.target = unquoteYaml(rawLine.slice("    target:".length));
      continue;
    }
    if (
      rawLine.startsWith("    reason:") &&
      section === "relations" &&
      currentRel
    ) {
      currentRel.reason = unquoteYaml(rawLine.slice("    reason:".length));
      continue;
    }

    flushRel();
    section = "";

    const colon = rawLine.indexOf(":");
    if (colon === -1) continue;
    const key = rawLine.slice(0, colon).trim();
    const val = rawLine.slice(colon + 1).trim();

    if (key === "id") id = unquoteYaml(val);
    else if (key === "title") title = unquoteYaml(val);
    else if (key === "language") language = unquoteYaml(val);
    else if (key === "type") type = unquoteYaml(val);
    else if (key === "summary") summary = unquoteYaml(val);
    else if (key === "tags") tags = parseInlineStringList(val);
    else if (key === "aliases") aliases = parseInlineStringList(val);
    else if (key === "complexFigures") section = "complexFigures";
    else if (key === "relations") section = "relations";
  }
  flushRel();

  if (id.length === 0 || title.length === 0) {
    throw new Error(`Missing required id or title in ${sourceRelativePath}`);
  }

  const parts = sourceRelativePath.split("/");
  const dir = parts.length >= 2 ? (parts[1] ?? "root") : "root";
  const readSeconds = estimateReadSeconds(
    bodyMarkdown,
    language,
    complexFigures,
  );

  const contentVersion = `sha256:${sha256Hex(
    JSON.stringify({ title, bodyMarkdown, complexFigures }),
  )}`;
  const metaVersion = `sha256:${sha256Hex(
    JSON.stringify({ summary, tags, aliases, relations, type, language }),
  )}`;

  return {
    id,
    title,
    language,
    type,
    summary,
    tags,
    aliases,
    complexFigures,
    relations,
    dir,
    sourceRelativePath,
    bodyMarkdown,
    readSeconds,
    contentVersion,
    metaVersion,
  };
}

function renderInlineMarkdown(text: string, basePath: string): string {
  const escaped = escapeHtml(text);
  const withMath = escaped.replace(
    /\$([^$]+)\$/g,
    '<span class="math-inline">$1</span>',
  );
  return withMath.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    (_m, label: string, href: string) =>
      `<a href="${escapeHtml(sanitizeHref(href, basePath))}">${label}</a>`,
  );
}

/**
 * Renders lightweight Grove-like static HTML without inlining tree, alias, or
 * preview discovery payloads.
 */
export function renderArticleHtml(
  article: ParsedArticle,
  basePath: string,
): string {
  const lines = article.bodyMarkdown.split("\n");
  const bodyHtml: string[] = [];
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let inMath = false;
  let mathLines: string[] = [];
  let inList = false;

  const closeList = (): void => {
    if (inList) {
      bodyHtml.push("</ul>");
      inList = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeLang = trimmed.slice(3).trim();
        codeLines = [];
      } else {
        const cls = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : "";
        bodyHtml.push(
          `<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
        );
        inCode = false;
        codeLang = "";
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (trimmed === "$$") {
      closeList();
      if (!inMath) {
        inMath = true;
        mathLines = [];
      } else {
        bodyHtml.push(
          `<div class="math-display">${escapeHtml(mathLines.join("\n"))}</div>`,
        );
        inMath = false;
        mathLines = [];
      }
      continue;
    }
    if (inMath) {
      mathLines.push(rawLine);
      continue;
    }

    if (trimmed.length === 0) {
      closeList();
      continue;
    }

    if (trimmed.startsWith("# ")) {
      closeList();
      continue;
    }

    if (trimmed.startsWith("## ")) {
      closeList();
      const heading = trimmed.slice(3).trim();
      const slug = heading
        .toLowerCase()
        .replace(/[^a-z0-9\p{Script=Han}]+/gu, "-")
        .replace(/^-|-$/g, "");
      bodyHtml.push(
        `<h2 id="${escapeHtml(slug || "section")}">${escapeHtml(heading)}</h2>`,
      );
      continue;
    }

    if (trimmed.startsWith("- ")) {
      if (!inList) {
        bodyHtml.push("<ul>");
        inList = true;
      }
      bodyHtml.push(
        `<li>${renderInlineMarkdown(trimmed.slice(2), basePath)}</li>`,
      );
      continue;
    }

    closeList();

    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch && imgMatch[1] !== undefined && imgMatch[2] !== undefined) {
      const alt = escapeHtml(imgMatch[1]);
      const src = escapeHtml(
        `${basePath}assets/${article.dir}/${imgMatch[2].replace(/^assets\//, "")}`,
      );
      let captionHtml = "";
      const maybeBlank = (lines[i + 1] ?? "").trim();
      const maybeCap = (lines[i + 2] ?? "").trim();
      if (
        maybeBlank.length === 0 &&
        maybeCap.startsWith("*") &&
        maybeCap.endsWith("*")
      ) {
        captionHtml = `<figcaption>${escapeHtml(maybeCap.slice(1, -1))}</figcaption>`;
        i += 2;
      }
      bodyHtml.push(
        `<figure><img src="${src}" alt="${alt}" loading="lazy"/>${captionHtml}</figure>`,
      );
      continue;
    }

    bodyHtml.push(`<p>${renderInlineMarkdown(trimmed, basePath)}</p>`);
  }
  closeList();

  const filterSpans = [
    `<span hidden data-pagefind-filter="dir">${escapeHtml(article.dir)}</span>`,
    `<span hidden data-pagefind-filter="lang">${escapeHtml(article.language)}</span>`,
    ...article.tags.map(
      (tag) =>
        `<span hidden data-pagefind-filter="tag">${escapeHtml(tag)}</span>`,
    ),
  ].join("");

  const relatedLinks = article.relations
    .map(
      (rel) =>
        `<li><a href="${escapeHtml(`${basePath}a/${rel.target}/`)}">${escapeHtml(rel.target)}</a> <span>${escapeHtml(rel.kind)}</span></li>`,
    )
    .join("");

  return (
    [
      "<!doctype html>",
      `<html lang="${escapeHtml(article.language)}">`,
      "<head>",
      '<meta charset="utf-8">',
      `<meta name="viewport" content="width=device-width,initial-scale=1">`,
      `<title>${escapeHtml(article.title)} · Library</title>`,
      `<link rel="stylesheet" href="${escapeHtml(basePath)}_grove/reader.css">`,
      "</head>",
      "<body>",
      `<header data-pagefind-ignore="all"><a href="${escapeHtml(basePath)}">Library</a></header>`,
      `<nav data-pagefind-ignore="all" data-grove-manifest="${escapeHtml(basePath)}_grove/manifest.json"></nav>`,
      `<main data-pagefind-body>`,
      `<h1 data-pagefind-meta="title">${escapeHtml(article.title)}</h1>`,
      filterSpans,
      ...bodyHtml,
      "</main>",
      `<aside data-pagefind-ignore="all"><ul>${relatedLinks}</ul></aside>`,
      "</body>",
      "</html>",
    ].join("\n") + "\n"
  );
}

function headingSlug(heading: string): string {
  return (
    heading
      .toLowerCase()
      .replace(/[^a-z0-9\p{Script=Han}]+/gu, "-")
      .replace(/^-|-$/g, "") || "section"
  );
}

/**
 * Extracts ordered original-text blocks matching ADR 0004's client-side
 * literal verification and target-block addressing structure.
 */
export function extractArticleBlockMap(
  article: ParsedArticle,
  basePath: string,
): BlockMapArticleEntry {
  const blocks: BlockMapBlock[] = [];
  let order = 0;
  let currentHeadingPath: string[] = [];
  let currentAnchor = "top";

  const pushBlock = (kind: BlockKind, text: string): void => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    blocks.push({
      blockId: `blk-${String(order).padStart(4, "0")}`,
      kind,
      order,
      headingPath: [...currentHeadingPath],
      headingAnchor: currentAnchor,
      text: trimmed,
      isCollapsed: false,
    });
    order++;
  };

  pushBlock("title", article.title);

  const lines = article.bodyMarkdown.split("\n");
  let inCode = false;
  let codeLines: string[] = [];
  let inMath = false;
  let mathLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        pushBlock("code", codeLines.join("\n"));
        inCode = false;
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (trimmed === "$$") {
      if (!inMath) {
        inMath = true;
        mathLines = [];
      } else {
        pushBlock("display-math", mathLines.join("\n"));
        inMath = false;
        mathLines = [];
      }
      continue;
    }
    if (inMath) {
      mathLines.push(rawLine);
      continue;
    }

    if (trimmed.length === 0 || trimmed.startsWith("# ")) {
      continue;
    }

    if (trimmed.startsWith("## ")) {
      const heading = trimmed.slice(3).trim();
      currentHeadingPath = [heading];
      currentAnchor = headingSlug(heading);
      pushBlock("heading", heading);
      continue;
    }

    if (trimmed.startsWith("- ")) {
      pushBlock("paragraph", trimmed.slice(2));
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch && imgMatch[1] !== undefined && imgMatch[2] !== undefined) {
      const maybeBlank = (lines[i + 1] ?? "").trim();
      const maybeCap = (lines[i + 2] ?? "").trim();
      if (
        maybeBlank.length === 0 &&
        maybeCap.startsWith("*") &&
        maybeCap.endsWith("*")
      ) {
        pushBlock("caption", maybeCap.slice(1, -1));
        i += 2;
      }
      continue;
    }

    pushBlock("paragraph", trimmed);
  }

  return {
    articleId: article.id,
    title: article.title,
    route: articleUrl(article, basePath),
    language: article.language,
    categoryPath: article.dir,
    directoryPrefixes: [article.dir],
    tags: article.tags,
    blocks,
  };
}

function buildTreePayload(
  articles: ReadonlyMap<string, ParsedArticle>,
  libraryId: string,
  scopeId: string,
  basePath: string,
): { readonly json: string; readonly hash: string } {
  const byDir = new Map<string, ParsedArticle[]>();
  for (const article of articles.values()) {
    const list = byDir.get(article.dir);
    if (list) list.push(article);
    else byDir.set(article.dir, [article]);
  }

  const dirs = [...byDir.keys()].sort(compareLex);
  const categories: TreeCategory[] = [];
  let topicCount = 0;

  for (const dir of dirs) {
    const members = (byDir.get(dir) ?? []).sort((a, b) =>
      compareLex(a.id, b.id),
    );
    const indexArticle = members.find((m) => m.type === "index") ?? null;
    const children: TreeEntry[] = [];
    for (const m of members) {
      if (m.type === "index") continue;
      topicCount++;
      children.push({
        id: m.id,
        title: m.title,
        type: m.type,
        lang: m.language,
        url: articleUrl(m, basePath),
      });
    }
    categories.push({
      id: indexArticle?.id ?? `folder-${dir}`,
      path: dir,
      title: indexArticle?.title ?? dir,
      indexArticleId: indexArticle?.id ?? null,
      children,
    });
  }

  const payload = {
    libraryId,
    scopeId,
    topicCount,
    versionCount: articles.size,
    categories,
  };
  const json = JSON.stringify(payload);
  return { json, hash: shortHash(json) };
}

function buildAliasesPayload(
  articles: ReadonlyMap<string, ParsedArticle>,
  libraryId: string,
  scopeId: string,
  basePath: string,
): { readonly json: string; readonly hash: string } {
  const entries: Array<{
    readonly normalized: string;
    readonly display: string;
    readonly articleId: string;
    readonly url: string;
  }> = [];

  for (const article of articles.values()) {
    const url = articleUrl(article, basePath);
    for (const alias of article.aliases) {
      entries.push({
        normalized: alias.trim().normalize("NFC").toLocaleLowerCase("en"),
        display: alias,
        articleId: article.id,
        url,
      });
    }
  }

  entries.sort((a, b) => {
    const n = compareLex(a.normalized, b.normalized);
    return n !== 0 ? n : compareLex(a.articleId, b.articleId);
  });

  const json = JSON.stringify({ libraryId, scopeId, entries });
  return { json, hash: shortHash(json) };
}

function toPreviewEntry(
  article: ParsedArticle,
  basePath: string,
): PreviewEntry {
  return {
    id: article.id,
    title: article.title,
    summary: article.summary,
    type: article.type,
    lang: article.language,
    dir: article.dir,
    tags: article.tags,
    readSeconds: article.readSeconds,
    url: articleUrl(article, basePath),
  };
}

function buildPreviewShardJson(
  bucket: string,
  articleIds: ReadonlySet<string>,
  articles: ReadonlyMap<string, ParsedArticle>,
  libraryId: string,
  scopeId: string,
  basePath: string,
): string {
  const sortedIds = [...articleIds].sort(compareLex);
  const entries: Record<string, PreviewEntry> = {};
  for (const id of sortedIds) {
    const article = articles.get(id);
    if (article) entries[id] = toPreviewEntry(article, basePath);
  }
  return JSON.stringify({ libraryId, scopeId, bucket, entries });
}

function buildBlockMapShardJson(
  bucket: string,
  articleIds: ReadonlySet<string>,
  blockMapById: ReadonlyMap<string, BlockMapArticleEntry>,
  libraryId: string,
  scopeId: string,
  basePath: string,
): string {
  const sortedIds = [...articleIds].sort(compareLex);
  const articles: Record<string, BlockMapArticleEntry> = {};
  for (const id of sortedIds) {
    const entry = blockMapById.get(id);
    if (entry) articles[id] = entry;
  }
  return JSON.stringify({ libraryId, scopeId, basePath, bucket, articles });
}

function computeBuildId(
  articles: ReadonlyMap<string, ParsedArticle>,
  libraryId: string,
  scopeId: string,
  basePath: string,
): string {
  const sortedIds = [...articles.keys()].sort(compareLex);
  const hash = createHash("sha256");
  hash.update(`v1|${libraryId}|${scopeId}|${basePath}\n`, "utf8");
  for (const id of sortedIds) {
    const a = articles.get(id);
    if (a) {
      hash.update(`${a.id}|${a.contentVersion}|${a.metaVersion}\n`, "utf8");
    }
  }
  return `bld-${hash.digest("hex").slice(0, 16)}`;
}

function writeFileEnsuringDir(
  filePath: string,
  content: string | Buffer,
): number {
  mkdirSync(dirname(filePath), { recursive: true });
  const buf =
    typeof content === "string" ? Buffer.from(content, "utf8") : content;
  writeFileSync(filePath, buf);
  return buf.byteLength;
}

function collectMarkdownPaths(datasetDir: string): string[] {
  const contentDir = join(datasetDir, "content");
  const result: string[] = [];
  const categories = readdirSync(contentDir).sort(compareLex);
  for (const cat of categories) {
    const catDir = join(contentDir, cat);
    if (!statSync(catDir).isDirectory()) continue;
    const files = readdirSync(catDir).sort(compareLex);
    for (const file of files) {
      if (file.endsWith(".md")) {
        result.push(`content/${cat}/${file}`);
      }
    }
  }
  result.sort(compareLex);
  return result;
}

function gzipByteLength(data: Buffer): number {
  return gzipSync(data, { level: 6 }).byteLength;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function computeShardStats(state: BuildState): ScaleProbeShardStats {
  const groveDir = join(state.outDir, "_grove");
  const manifestBuf = readFileSync(join(groveDir, "manifest.json"));
  const treeBuf = readFileSync(join(state.outDir, state.treeAssetPath));
  const aliasesBuf = readFileSync(join(state.outDir, state.aliasesAssetPath));

  let previewShardsRawBytes = 0;
  let previewShardsGzipBytes = 0;
  const bucketCounts: number[] = [];

  for (const bucket of state.manifest.assets.previewBuckets) {
    const shardBuf = readFileSync(join(groveDir, "previews", `${bucket}.json`));
    previewShardsRawBytes += shardBuf.byteLength;
    previewShardsGzipBytes += gzipByteLength(shardBuf);
    bucketCounts.push(state.buckets.get(bucket)?.size ?? 0);
  }

  let blockMapRawBytes = 0;
  let blockMapGzipBytes = 0;
  const blockMapShardRawSizes: number[] = [];
  const blockMapShardGzipSizes: number[] = [];
  for (const bucket of state.manifest.assets.blockMapBuckets) {
    const bmBuf = readFileSync(join(groveDir, "block-map", `${bucket}.json`));
    const bmGz = gzipByteLength(bmBuf);
    blockMapRawBytes += bmBuf.byteLength;
    blockMapGzipBytes += bmGz;
    blockMapShardRawSizes.push(bmBuf.byteLength);
    blockMapShardGzipSizes.push(bmGz);
  }

  const bucketDist = computePercentiles(bucketCounts);
  const bmRawDist = computePercentiles(blockMapShardRawSizes);
  const bmGzipDist = computePercentiles(blockMapShardGzipSizes);

  const manifestRawBytes = manifestBuf.byteLength;
  const manifestGzipBytes = gzipByteLength(manifestBuf);
  const treeRawBytes = treeBuf.byteLength;
  const treeGzipBytes = gzipByteLength(treeBuf);
  const aliasesRawBytes = aliasesBuf.byteLength;
  const aliasesGzipBytes = gzipByteLength(aliasesBuf);

  const totalRawBytes =
    manifestRawBytes + treeRawBytes + aliasesRawBytes + previewShardsRawBytes;
  const totalGzipBytes =
    manifestGzipBytes +
    treeGzipBytes +
    aliasesGzipBytes +
    previewShardsGzipBytes;

  let htmlTotalBytes = 0;
  for (const byteCount of state.htmlBytesById.values()) {
    htmlTotalBytes += byteCount;
  }
  const htmlFileCount = state.htmlBytesById.size;

  const allPreviewEntries: Record<string, PreviewEntry> = {};
  const allBlockMapArticles: Record<string, BlockMapArticleEntry> = {};
  let totalBlocks = 0;
  const sortedIds = [...state.articles.keys()].sort(compareLex);
  for (const id of sortedIds) {
    const a = state.articles.get(id);
    if (a) allPreviewEntries[id] = toPreviewEntry(a, state.basePath);
    const bm = state.blockMapById.get(id);
    if (bm) {
      allBlockMapArticles[id] = bm;
      totalBlocks += bm.blocks.length;
    }
  }
  const allPreviewsRawBytes = Buffer.byteLength(
    JSON.stringify(allPreviewEntries),
    "utf8",
  );
  const unshardedBlockMapBuf = Buffer.from(
    JSON.stringify({
      libraryId: state.libraryId,
      scopeId: state.scopeId,
      basePath: state.basePath,
      articles: allBlockMapArticles,
    }),
    "utf8",
  );
  const unshardedRawBytes = unshardedBlockMapBuf.byteLength;
  const unshardedGzipBytes = gzipByteLength(unshardedBlockMapBuf);

  const hypotheticalInlinePerPageBytes =
    treeRawBytes + aliasesRawBytes + allPreviewsRawBytes;
  const hypotheticalInlineAddedBytes =
    hypotheticalInlinePerPageBytes * htmlFileCount;
  const hypotheticalInlineTotalHtmlBytes =
    htmlTotalBytes + hypotheticalInlineAddedBytes;

  const uniqueBucketsFor20Hovers = new Set<string>();
  for (const id of sortedIds.slice(0, 20)) {
    uniqueBucketsFor20Hovers.add(getShardBucket(id));
  }
  const expectedUniqueBucketsForTwentyHovers = round3(
    SHARD_BUCKET_COUNT *
      (1 - Math.pow((SHARD_BUCKET_COUNT - 1) / SHARD_BUCKET_COUNT, 20)),
  );

  const maxBucketGzipEstimate =
    bucketDist.max > 0
      ? round3((previewShardsGzipBytes / htmlFileCount) * bucketDist.max)
      : 0;

  const assessment =
    htmlFileCount >= 10000
      ? `256-bucket sharding keeps preview hover shards small (~${String(Math.round((maxBucketGzipEstimate / 1024) * 10) / 10)} KiB est. gzip max) and block-map shards compact (${String(Math.round((bmGzipDist.max / 1024) * 10) / 10)} KiB gzip max vs ~${String(Math.round((unshardedGzipBytes / (1024 * 1024)) * 100) / 100)} MiB unsharded gzip), avoiding ~${String(Math.round((hypotheticalInlineAddedBytes / (1024 * 1024 * 1024)) * 100) / 100)} GiB of O(N^2) HTML bloat.`
      : `256-bucket sharding populates ${String(state.manifest.assets.previewBuckets.length)}/256 buckets and avoids ~${String(Math.round((hypotheticalInlineAddedBytes / (1024 * 1024)) * 100) / 100)} MiB of O(N^2) HTML bloat.`;

  return {
    totalBuckets: SHARD_BUCKET_COUNT,
    nonEmptyBuckets: state.manifest.assets.previewBuckets.length,
    minArticlesPerBucket: bucketDist.min,
    p50ArticlesPerBucket: bucketDist.p50,
    p95ArticlesPerBucket: bucketDist.p95,
    maxArticlesPerBucket: bucketDist.max,
    payloadBytes: {
      manifestRawBytes,
      manifestGzipBytes,
      treeRawBytes,
      treeGzipBytes,
      aliasesRawBytes,
      aliasesGzipBytes,
      previewShardsRawBytes,
      previewShardsGzipBytes,
      totalRawBytes,
      totalGzipBytes,
    },
    blockMap: {
      totalBuckets: SHARD_BUCKET_COUNT,
      nonEmptyBuckets: state.manifest.assets.blockMapBuckets.length,
      totalBlocks,
      rawBytes: blockMapRawBytes,
      gzipBytes: blockMapGzipBytes,
      minShardRawBytes: bmRawDist.min,
      p50ShardRawBytes: bmRawDist.p50,
      p95ShardRawBytes: bmRawDist.p95,
      maxShardRawBytes: bmRawDist.max,
      minShardGzipBytes: bmGzipDist.min,
      p50ShardGzipBytes: bmGzipDist.p50,
      p95ShardGzipBytes: bmGzipDist.p95,
      maxShardGzipBytes: bmGzipDist.max,
      unshardedRawBytes,
      unshardedGzipBytes,
      requestsForOneResultLookupMarginal: 1,
      requestsForTwentyDistinctLookupsMarginal: uniqueBucketsFor20Hovers.size,
    },
    combinedDiscoveryAndBlockMapRawBytes: totalRawBytes + blockMapRawBytes,
    combinedDiscoveryAndBlockMapGzipBytes: totalGzipBytes + blockMapGzipBytes,
    htmlTotalBytes,
    htmlFileCount,
    hypotheticalInlinePerPageBytes,
    hypotheticalInlineAddedBytes,
    hypotheticalInlineTotalHtmlBytes,
    inlineToShardedDiscoveryRatio: round3(
      totalRawBytes > 0 ? hypotheticalInlineAddedBytes / totalRawBytes : 0,
    ),
    totalOutputSavingsRatio: round3(
      hypotheticalInlineTotalHtmlBytes > 0
        ? (hypotheticalInlineTotalHtmlBytes -
            (htmlTotalBytes + totalRawBytes)) /
            hypotheticalInlineTotalHtmlBytes
        : 0,
    ),
    requestsInitialDiscovery: 3,
    requestsForOnePreviewHoverMarginal: 1,
    requestsForTwentyDistinctHoversMarginal: uniqueBucketsFor20Hovers.size,
    expectedUniqueBucketsForTwentyHovers,
    assessment,
  };
}

/**
 * Performs a clean static build of `datasetDir` into `outDir`, emitting lean
 * Grove-like HTML pages, ADR 0003 sharded discovery assets, and ADR 0004
 * 256-bucket sharded `block-map/{00..ff}.json` under `_grove/`.
 */
export function buildStaticSiteWithShards(
  datasetDir: string,
  outDir: string,
  options?: {
    readonly basePath?: string;
    readonly scopeId?: string;
    readonly libraryId?: string;
  },
): BuildResult {
  const basePath = normalizeBasePath(options?.basePath ?? DEFAULT_BASE_PATH);
  const scopeId = options?.scopeId ?? DEFAULT_SCOPE_ID;
  const libraryId = options?.libraryId ?? SCALE_LIBRARY_ID;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "_grove", "previews"), { recursive: true });
  mkdirSync(join(outDir, "_grove", "block-map"), { recursive: true });

  const start = performance.now();
  let peakRss = process.memoryUsage().rss;
  let peakHeap = process.memoryUsage().heapUsed;
  const sampleMemory = (): void => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  };

  const mdPaths = collectMarkdownPaths(datasetDir);
  const articles = new Map<string, ParsedArticle>();
  const blockMapById = new Map<string, BlockMapArticleEntry>();
  const htmlBytesById = new Map<string, number>();
  const buckets = new Map<string, Set<string>>();

  for (let i = 0; i < mdPaths.length; i++) {
    const relPath = mdPaths[i];
    if (relPath === undefined) continue;
    const raw = readFileSync(join(datasetDir, relPath), "utf8");
    const parsed = parseArticleMarkdown(raw, relPath);
    articles.set(parsed.id, parsed);
    blockMapById.set(parsed.id, extractArticleBlockMap(parsed, basePath));

    const html = renderArticleHtml(parsed, basePath);
    const outPath = join(outDir, articleHtmlRelativePath(parsed));
    const byteCount = writeFileEnsuringDir(outPath, html);
    htmlBytesById.set(parsed.id, byteCount);

    const bucket = getShardBucket(parsed.id);
    const set = buckets.get(bucket);
    if (set) set.add(parsed.id);
    else buckets.set(bucket, new Set([parsed.id]));

    if (i % 500 === 0) sampleMemory();
  }

  const tree = buildTreePayload(articles, libraryId, scopeId, basePath);
  const aliases = buildAliasesPayload(articles, libraryId, scopeId, basePath);
  const treeAssetPath = `_grove/tree.${tree.hash}.json`;
  const aliasesAssetPath = `_grove/aliases.${aliases.hash}.json`;

  writeFileEnsuringDir(join(outDir, treeAssetPath), tree.json);
  writeFileEnsuringDir(join(outDir, aliasesAssetPath), aliases.json);

  const previewBuckets = [...buckets.keys()].sort(compareLex);
  for (const bucket of previewBuckets) {
    const ids = buckets.get(bucket);
    if (!ids || ids.size === 0) continue;
    const shardJson = buildPreviewShardJson(
      bucket,
      ids,
      articles,
      libraryId,
      scopeId,
      basePath,
    );
    writeFileEnsuringDir(
      join(outDir, "_grove", "previews", `${bucket}.json`),
      shardJson,
    );
    const blockMapJson = buildBlockMapShardJson(
      bucket,
      ids,
      blockMapById,
      libraryId,
      scopeId,
      basePath,
    );
    writeFileEnsuringDir(
      join(outDir, "_grove", "block-map", `${bucket}.json`),
      blockMapJson,
    );
  }

  const buildId = computeBuildId(articles, libraryId, scopeId, basePath);
  const manifest: StaticDiscoveryManifest = {
    libraryId,
    scopeId,
    buildId,
    mode: "static",
    schemaVersion: 1,
    assets: {
      tree: treeAssetPath,
      aliases: aliasesAssetPath,
      previewPrefix: "_grove/previews/",
      previewBuckets,
      blockMapPrefix: "_grove/block-map/",
      blockMapBuckets: previewBuckets,
    },
  };
  writeFileEnsuringDir(
    join(outDir, "_grove", "manifest.json"),
    JSON.stringify(manifest),
  );

  sampleMemory();
  const cleanBuildMs = round3(performance.now() - start);

  const state: BuildState = {
    libraryId,
    scopeId,
    basePath,
    outDir,
    articles,
    blockMapById,
    htmlBytesById,
    buckets,
    treeAssetPath,
    aliasesAssetPath,
    treeHash: tree.hash,
    aliasesHash: aliases.hash,
    buildId,
    manifest,
  };

  const sharding = computeShardStats(state);

  return {
    state,
    cleanBuildMs,
    peakRssMb: round3(peakRss / (1024 * 1024)),
    peakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
    sharding,
  };
}

/**
 * Incrementally updates only the modified article's HTML, its single preview
 * shard, its single block-map shard, `tree.{hash}.json` / `aliases.{hash}.json`
 * if changed, and `manifest.json`. Omits global `buildId` from shards/HTML so
 * untouched files remain byte-identical to a clean rebuild (ADR 0003 + F09).
 */
export function incrementalSingleArticleUpdate(
  state: BuildState,
  modifiedArticleId: string,
  newMarkdown: string,
): IncrementalUpdateResult {
  const start = performance.now();
  const existing = state.articles.get(modifiedArticleId);
  if (!existing) {
    throw new Error(
      `Unknown articleId for incremental update: ${modifiedArticleId}`,
    );
  }

  const parsed = parseArticleMarkdown(newMarkdown, existing.sourceRelativePath);
  if (parsed.id !== existing.id) {
    throw new Error(
      `Incremental update cannot change articleId (${existing.id} -> ${parsed.id})`,
    );
  }

  const filesWritten: string[] = [];
  const treeFieldsChanged =
    parsed.title !== existing.title ||
    parsed.type !== existing.type ||
    parsed.language !== existing.language ||
    parsed.dir !== existing.dir;
  const aliasesChanged =
    JSON.stringify(parsed.aliases) !== JSON.stringify(existing.aliases);

  state.articles.set(parsed.id, parsed);
  state.blockMapById.set(
    parsed.id,
    extractArticleBlockMap(parsed, state.basePath),
  );

  const htmlRel = articleHtmlRelativePath(parsed);
  const html = renderArticleHtml(parsed, state.basePath);
  const byteCount = writeFileEnsuringDir(join(state.outDir, htmlRel), html);
  state.htmlBytesById.set(parsed.id, byteCount);
  filesWritten.push(htmlRel);

  const bucket = getShardBucket(parsed.id);
  const bucketIds = state.buckets.get(bucket);
  if (!bucketIds) {
    throw new Error(`Missing bucket ${bucket} for article ${parsed.id}`);
  }
  const shardRel = `_grove/previews/${bucket}.json`;
  const shardJson = buildPreviewShardJson(
    bucket,
    bucketIds,
    state.articles,
    state.libraryId,
    state.scopeId,
    state.basePath,
  );
  writeFileEnsuringDir(join(state.outDir, shardRel), shardJson);
  filesWritten.push(shardRel);

  const blockMapRel = `_grove/block-map/${bucket}.json`;
  const blockMapJson = buildBlockMapShardJson(
    bucket,
    bucketIds,
    state.blockMapById,
    state.libraryId,
    state.scopeId,
    state.basePath,
  );
  writeFileEnsuringDir(join(state.outDir, blockMapRel), blockMapJson);
  filesWritten.push(blockMapRel);

  let treeChanged = false;
  if (treeFieldsChanged) {
    const tree = buildTreePayload(
      state.articles,
      state.libraryId,
      state.scopeId,
      state.basePath,
    );
    if (tree.hash !== state.treeHash) {
      const oldPath = join(state.outDir, state.treeAssetPath);
      if (existsSync(oldPath)) rmSync(oldPath);
      state.treeHash = tree.hash;
      state.treeAssetPath = `_grove/tree.${tree.hash}.json`;
      writeFileEnsuringDir(join(state.outDir, state.treeAssetPath), tree.json);
      filesWritten.push(state.treeAssetPath);
      treeChanged = true;
    }
  }

  let didUpdateAliases = false;
  if (aliasesChanged) {
    const aliases = buildAliasesPayload(
      state.articles,
      state.libraryId,
      state.scopeId,
      state.basePath,
    );
    if (aliases.hash !== state.aliasesHash) {
      const oldPath = join(state.outDir, state.aliasesAssetPath);
      if (existsSync(oldPath)) rmSync(oldPath);
      state.aliasesHash = aliases.hash;
      state.aliasesAssetPath = `_grove/aliases.${aliases.hash}.json`;
      writeFileEnsuringDir(
        join(state.outDir, state.aliasesAssetPath),
        aliases.json,
      );
      filesWritten.push(state.aliasesAssetPath);
      didUpdateAliases = true;
    }
  }

  const nextBuildId = computeBuildId(
    state.articles,
    state.libraryId,
    state.scopeId,
    state.basePath,
  );
  state.buildId = nextBuildId;
  state.manifest = {
    libraryId: state.libraryId,
    scopeId: state.scopeId,
    buildId: nextBuildId,
    mode: "static",
    schemaVersion: 1,
    assets: {
      tree: state.treeAssetPath,
      aliases: state.aliasesAssetPath,
      previewPrefix: "_grove/previews/",
      previewBuckets: state.manifest.assets.previewBuckets,
      blockMapPrefix: "_grove/block-map/",
      blockMapBuckets: state.manifest.assets.blockMapBuckets,
    },
  };
  writeFileEnsuringDir(
    join(state.outDir, "_grove", "manifest.json"),
    JSON.stringify(state.manifest),
  );
  filesWritten.push("_grove/manifest.json");

  return {
    durationMs: round3(performance.now() - start),
    filesWritten,
    bucketUpdated: bucket,
    treeChanged,
    aliasesChanged: didUpdateAliases,
    buildId: nextBuildId,
  };
}

function walkFiles(
  rootDir: string,
  excludeTopLevelDirs: ReadonlySet<string>,
): Map<string, string> {
  const result = new Map<string, string>();
  const visit = (dir: string, isRoot: boolean): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      compareLex(a.name, b.name),
    );
    for (const entry of entries) {
      if (
        isRoot &&
        entry.isDirectory() &&
        excludeTopLevelDirs.has(entry.name)
      ) {
        continue;
      }
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath, false);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, fullPath).replaceAll("\\", "/");
        result.set(rel, sha256Hex(readFileSync(fullPath)));
      }
    }
  };
  visit(rootDir, true);
  return result;
}

/**
 * Compares two built site directories byte-for-byte via SHA-256 digests,
 * optionally skipping top-level directories such as `pagefind`.
 */
export function compareSiteDirectoriesByteParity(
  firstDir: string,
  secondDir: string,
  excludeTopLevelDirs: readonly string[] = ["pagefind"],
): ParityCheckResult {
  const excluded = new Set(excludeTopLevelDirs);
  const firstFiles = walkFiles(firstDir, excluded);
  const secondFiles = walkFiles(secondDir, excluded);

  const onlyInFirst: string[] = [];
  const onlyInSecond: string[] = [];
  const mismatchedFiles: string[] = [];
  let checkedFiles = 0;

  for (const [relPath, digest] of firstFiles) {
    const other = secondFiles.get(relPath);
    if (other === undefined) {
      onlyInFirst.push(relPath);
    } else {
      checkedFiles++;
      if (other !== digest) mismatchedFiles.push(relPath);
    }
  }

  for (const relPath of secondFiles.keys()) {
    if (!firstFiles.has(relPath)) onlyInSecond.push(relPath);
  }

  return {
    parityVerified:
      onlyInFirst.length === 0 &&
      onlyInSecond.length === 0 &&
      mismatchedFiles.length === 0 &&
      checkedFiles > 0,
    checkedFiles,
    mismatchedFiles,
    onlyInFirst,
    onlyInSecond,
  };
}

function measureDirectoryBytes(rootDir: string): {
  readonly totalBytes: number;
  readonly gzipBytes: number;
  readonly totalFileCount: number;
  readonly indexChunkCount: number;
  readonly fragmentCount: number;
} {
  let totalBytes = 0;
  let gzipBytes = 0;
  let totalFileCount = 0;
  let indexChunkCount = 0;
  let fragmentCount = 0;

  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile()) {
        const buf = readFileSync(fullPath);
        totalBytes += buf.byteLength;
        gzipBytes += gzipByteLength(buf);
        totalFileCount++;
        const rel = relative(rootDir, fullPath).replaceAll("\\", "/");
        if (rel.startsWith("index/")) indexChunkCount++;
        else if (rel.startsWith("fragment/")) fragmentCount++;
      }
    }
  };
  visit(rootDir);

  return {
    totalBytes,
    gzipBytes,
    totalFileCount,
    indexChunkCount,
    fragmentCount,
  };
}

/**
 * Runs Pagefind 1.6.0 extended indexing against `siteDir` with `forceLanguage`
 * (default `"zh"` to exercise ICU4X segmentation on mixed CJK/EN/FR text).
 * Always closes the Pagefind Rust service cleanly.
 */
export async function runPagefindIndex(
  siteDir: string,
  forceLanguage: string = "zh",
): Promise<PagefindMeasureResult> {
  const start = performance.now();
  let peakRss = process.memoryUsage().rss;
  let peakHeap = process.memoryUsage().heapUsed;
  const sampler = setInterval(() => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  }, 25);

  let indexHandle: Awaited<ReturnType<typeof createIndex>>["index"];
  const outputPath = join(siteDir, "pagefind");

  try {
    const created = await createIndex({ forceLanguage });
    if (created.errors.length > 0 || !created.index) {
      return {
        status: "failed",
        forceLanguage,
        indexMs: round3(performance.now() - start),
        indexTotalBytes: 0,
        indexGzipBytes: 0,
        chunkCount: 0,
        indexChunkCount: 0,
        fragmentCount: 0,
        totalFileCount: 0,
        pageCount: 0,
        processModel: "external-rust-service-binary",
        nodePeakRssMb: round3(peakRss / (1024 * 1024)),
        nodePeakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
        error: created.errors.join("; ") || "createIndex returned no index",
      };
    }

    indexHandle = created.index;
    const indexed = await indexHandle.addDirectory({
      path: siteDir,
      glob: "**/*.html",
    });
    if (indexed.errors.length > 0) {
      return {
        status: "failed",
        forceLanguage,
        indexMs: round3(performance.now() - start),
        indexTotalBytes: 0,
        indexGzipBytes: 0,
        chunkCount: 0,
        indexChunkCount: 0,
        fragmentCount: 0,
        totalFileCount: 0,
        pageCount: indexed.page_count,
        processModel: "external-rust-service-binary",
        nodePeakRssMb: round3(peakRss / (1024 * 1024)),
        nodePeakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
        error: indexed.errors.join("; "),
      };
    }

    const written = await indexHandle.writeFiles({ outputPath });
    if (written.errors.length > 0) {
      return {
        status: "failed",
        forceLanguage,
        indexMs: round3(performance.now() - start),
        indexTotalBytes: 0,
        indexGzipBytes: 0,
        chunkCount: 0,
        indexChunkCount: 0,
        fragmentCount: 0,
        totalFileCount: 0,
        pageCount: indexed.page_count,
        processModel: "external-rust-service-binary",
        nodePeakRssMb: round3(peakRss / (1024 * 1024)),
        nodePeakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
        error: written.errors.join("; "),
      };
    }

    const indexMs = round3(performance.now() - start);
    const stats = measureDirectoryBytes(outputPath);

    return {
      status: "measured",
      forceLanguage,
      indexMs,
      indexTotalBytes: stats.totalBytes,
      indexGzipBytes: stats.gzipBytes,
      chunkCount: stats.indexChunkCount + stats.fragmentCount,
      indexChunkCount: stats.indexChunkCount,
      fragmentCount: stats.fragmentCount,
      totalFileCount: stats.totalFileCount,
      pageCount: indexed.page_count,
      processModel: "external-rust-service-binary",
      nodePeakRssMb: round3(peakRss / (1024 * 1024)),
      nodePeakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "failed",
      forceLanguage,
      indexMs: round3(performance.now() - start),
      indexTotalBytes: 0,
      indexGzipBytes: 0,
      chunkCount: 0,
      indexChunkCount: 0,
      fragmentCount: 0,
      totalFileCount: 0,
      pageCount: 0,
      processModel: "external-rust-service-binary",
      nodePeakRssMb: round3(peakRss / (1024 * 1024)),
      nodePeakHeapUsedMb: round3(peakHeap / (1024 * 1024)),
      error: message,
    };
  } finally {
    clearInterval(sampler);
    try {
      if (indexHandle) await indexHandle.deleteIndex();
    } catch {
      // Ignore cleanup error during service shutdown.
    }
    await closePagefind();
  }
}
