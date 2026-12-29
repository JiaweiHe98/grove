import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, posix, relative } from "node:path";
import {
  computeBuildId,
  computeContentVersion,
  computeMetaVersion,
  computeScopeId,
  deriveArticleCategoryPath,
  deriveArticleRoute,
  TEXT_VERSION,
  type ArticleType,
} from "../../core/index.js";

export type BlockKind =
  | "title"
  | "heading"
  | "paragraph"
  | "caption"
  | "blockquote"
  | "disclosure"
  | "code"
  | "display-math"
  | "footnote";

export interface IndexedBlock {
  readonly blockId: string;
  readonly kind: BlockKind;
  readonly order: number;
  readonly headingPath: readonly string[];
  readonly headingAnchor: string;
  readonly text: string;
  readonly isCollapsed: boolean;
}

export interface CorpusArticle {
  readonly libraryId: string;
  readonly articleId: string;
  readonly title: string;
  readonly language: string;
  readonly type: ArticleType;
  readonly summary: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly filterTags: readonly string[];
  readonly relativePath: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly route: string;
  readonly contentVersion: string;
  readonly metaVersion: string;
  readonly blocks: readonly IndexedBlock[];
  readonly html: string;
  readonly targetLanguages: readonly ("zh" | "en" | "fr")[];
  readonly rawBodyHasHan: boolean;
  readonly rawBodyHasFrench: boolean;
  readonly rawBodyHasLatin: boolean;
}

export interface AliasLookupEntry {
  readonly articleId: string;
  readonly alias: string;
  readonly title: string;
  readonly route: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly tags: readonly string[];
}

export interface BlockMapArticle {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly tags: readonly string[];
  readonly blocks: readonly IndexedBlock[];
}

export interface BlockMapPayload {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly basePath: string;
  readonly articles: Readonly<Record<string, BlockMapArticle>>;
}

export interface AliasPayload {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly aliases: readonly AliasLookupEntry[];
}

export interface BuiltCorpus {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly basePath: string;
  readonly articles: readonly CorpusArticle[];
  readonly excludedDraftCount: number;
  readonly excludedRetiredCount: number;
  readonly excludedScopeCount: number;
  readonly blockMap: BlockMapPayload;
  readonly aliasPayload: AliasPayload;
}

export interface BuildCorpusOptions {
  readonly libraryDir: string;
  readonly libraryId: string;
  readonly scopeMode?: "full" | "selected";
  readonly excludeArticleIds?: readonly string[];
  readonly includeAccentDecoyStress?: boolean;
  readonly basePath?: string;
  readonly extraFilterTagsByArticleId?: Readonly<
    Record<string, readonly string[]>
  >;
  readonly outDir?: string;
}

interface ParsedFrontmatter {
  readonly id: string;
  readonly title: string;
  readonly language: string;
  readonly type: ArticleType;
  readonly summary: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly body: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base =
    text
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "section";
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${String(count + 1)}`;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      if (current.trim().length > 0) items.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) items.push(current.trim());
  return items;
}

function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const norm = markdown.replaceAll("\r\n", "\n");
  if (!norm.startsWith("---\n")) {
    throw new Error("Missing YAML frontmatter in synthetic fixture");
  }
  const endIdx = norm.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    throw new Error("Unterminated YAML frontmatter in synthetic fixture");
  }
  const yaml = norm.slice(4, endIdx);
  const body = norm.slice(endIdx + 5);
  const kv = new Map<string, string>();
  for (const line of yaml.split("\n")) {
    const m = /^([a-zA-Z][a-zA-Z0-9]*):\s*(.*)$/.exec(line);
    if (m) {
      kv.set(m[1]!, m[2]!.trim());
    }
  }
  const id = kv.get("id") ?? "";
  const title = kv.get("title") ?? "";
  const language = kv.get("language") ?? "en";
  const type = (kv.get("type") ?? "concept") as ArticleType;
  const summary = kv.get("summary") ?? "";
  const aliasesRaw = kv.get("aliases");
  const tagsRaw = kv.get("tags");
  return {
    id,
    title,
    language,
    type,
    summary,
    aliases: aliasesRaw?.startsWith("[") ? parseInlineArray(aliasesRaw) : [],
    tags: tagsRaw?.startsWith("[") ? parseInlineArray(tagsRaw) : [],
    body,
  };
}

function stripReadableInline(raw: string): string {
  return raw
    .replace(/\[\^\d+\]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<span\s+lang="[a-z-]+">([\s\S]*?)<\/span>/gi, "$1")
    .replace(/\$([^$]+)\$/g, "$1")
    .replace(/^\*|\*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function renderInlineHtml(raw: string): string {
  // Preserve controlled <span lang="..."> markup safely while escaping all other text.
  const placeholders: string[] = [];
  const tokened = raw
    .replace(
      /<span\s+lang="([a-z-]+)">([\s\S]*?)<\/span>/gi,
      (_match, lang: string, inner: string) => {
        const idx = placeholders.length;
        placeholders.push(
          `<span lang="${escapeHtml(lang)}">${escapeHtml(inner)}</span>`,
        );
        return `__GROVE_LANG_PH_${String(idx)}__`;
      },
    )
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string) => label);

  let escaped = escapeHtml(tokened);
  escaped = escaped.replace(
    /__GROVE_LANG_PH_(\d+)__/g,
    (_m, idx: string) => placeholders[Number(idx)] ?? "",
  );
  return escaped;
}

function computeDirectoryPrefixes(categoryPath: string): string[] {
  if (!categoryPath) return [];
  const parts = categoryPath.split("/").filter(Boolean);
  const prefixes: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    prefixes.push(parts.slice(0, i + 1).join("/"));
  }
  return prefixes;
}

function detectTargetLanguages(
  primary: string,
  text: string,
  rawBody: string,
): ("zh" | "en" | "fr")[] {
  const langs = new Set<"zh" | "en" | "fr">();
  if (primary === "zh" || primary === "en" || primary === "fr") {
    langs.add(primary);
  }
  if (/\p{Script=Han}/u.test(text)) langs.add("zh");
  if (
    primary === "fr" ||
    /lang="fr"/i.test(rawBody) ||
    /[àâçéèêëîïôùûüÿœæ]/i.test(text)
  ) {
    langs.add("fr");
  }
  if (/[A-Za-z]/.test(text)) langs.add("en");
  if (langs.size === 0) langs.add("en");
  return [...langs].sort();
}

function parseMarkdownToBlocks(
  fm: ParsedFrontmatter,
  route: string,
  filterTags: readonly string[],
  directoryPrefixes: readonly string[],
  libraryId: string,
  buildId: string,
  basePath: string,
): { readonly blocks: IndexedBlock[]; readonly html: string } {
  const blocks: IndexedBlock[] = [];
  const bodyHtmlParts: string[] = [];
  const headingSeen = new Map<string, number>();
  let headingPath: string[] = [];
  let currentAnchor = "top";
  let blockSeq = 1;

  const nextId = () => `blk-${String(blockSeq++).padStart(3, "0")}`;

  // Title block (always block 0)
  const titleId = nextId();
  blocks.push({
    blockId: titleId,
    kind: "title",
    order: 0,
    headingPath: [],
    headingAnchor: "top",
    text: fm.title,
    isCollapsed: false,
  });
  bodyHtmlParts.push(
    `<h1 id="${titleId}" data-block-id="${titleId}" data-pagefind-meta="title">${escapeHtml(fm.title)}</h1>`,
  );

  const lines = fm.body.split("\n");
  let i = 0;
  let inDetails = false;
  let detailsParts: string[] = [];
  let detailsSummary = "";

  const flushDetails = () => {
    if (!inDetails) return;
    bodyHtmlParts.push(
      `<details class="grove-disclosure"><summary>${escapeHtml(detailsSummary)}</summary>${detailsParts.join("\n")}</details>`,
    );
    inDetails = false;
    detailsParts = [];
    detailsSummary = "";
  };

  const pushHtml = (fragment: string) => {
    if (inDetails) detailsParts.push(fragment);
    else bodyHtmlParts.push(fragment);
  };

  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (trimmed.length === 0) {
      i++;
      continue;
    }

    if (trimmed.startsWith("<details>")) {
      inDetails = true;
      detailsParts = [];
      detailsSummary = "";
      i++;
      continue;
    }
    if (trimmed.startsWith("</details>")) {
      flushDetails();
      i++;
      continue;
    }
    if (inDetails && trimmed.startsWith("<summary>")) {
      detailsSummary = trimmed
        .replace(/^<summary>/i, "")
        .replace(/<\/summary>$/i, "")
        .trim();
      i++;
      continue;
    }

    // Skip duplicate H1 matching frontmatter title
    if (trimmed.startsWith("# ")) {
      i++;
      continue;
    }

    // Section heading (h2..h6)
    const hm = /^(#{2,6})\s+(.+)$/.exec(trimmed);
    if (hm) {
      const level = hm[1]!.length;
      const headingText = stripReadableInline(hm[2]!);
      const anchor = slugifyHeading(headingText, headingSeen);
      headingPath = [...headingPath.slice(0, level - 2), headingText];
      currentAnchor = anchor;
      const bid = nextId();
      blocks.push({
        blockId: bid,
        kind: "heading",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: anchor,
        text: headingText,
        isCollapsed: inDetails,
      });
      pushHtml(
        `<h${String(level)} id="${escapeHtml(anchor)}" data-block-id="${bid}">${escapeHtml(headingText)}</h${String(level)}>`,
      );
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      i++; // closing fence
      const bid = nextId();
      const codeText = codeLines.join("\n");
      blocks.push({
        blockId: bid,
        kind: "code",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: currentAnchor,
        text: codeText,
        isCollapsed: inDetails,
      });
      pushHtml(
        `<pre id="${bid}" data-block-id="${bid}" data-lang="${escapeHtml(lang)}"><code>${escapeHtml(codeText)}</code></pre>`,
      );
      continue;
    }

    // Display math block
    if (trimmed === "$$") {
      const mathLines: string[] = [];
      i++;
      while (i < lines.length && lines[i]!.trim() !== "$$") {
        mathLines.push(lines[i]!);
        i++;
      }
      i++;
      const bid = nextId();
      const tex = mathLines.join("\n").trim();
      blocks.push({
        blockId: bid,
        kind: "display-math",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: currentAnchor,
        text: tex,
        isCollapsed: inDetails,
      });
      pushHtml(
        `<div id="${bid}" data-block-id="${bid}" class="grove-math-display">${escapeHtml(tex)}</div>`,
      );
      continue;
    }

    // Image line (figure)
    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch) {
      pushHtml(
        `<figure class="grove-figure" data-pagefind-ignore><img alt="${escapeHtml(imgMatch[1]!)}" src="about:blank"/></figure>`,
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        const lineContent = lines[i]!.trim().replace(/^>\s?/, "");
        if (
          !/^\[!(?:Opinion|NOTE|Hypothesis|Unverified|Controversial|Outdated|Historical)\]/i.test(
            lineContent,
          )
        ) {
          quoteLines.push(lineContent);
        }
        i++;
      }
      const qText = stripReadableInline(quoteLines.join(" "));
      if (qText.length > 0) {
        const bid = nextId();
        blocks.push({
          blockId: bid,
          kind: "blockquote",
          order: blocks.length,
          headingPath: [...headingPath],
          headingAnchor: currentAnchor,
          text: qText,
          isCollapsed: inDetails,
        });
        pushHtml(
          `<blockquote id="${bid}" data-block-id="${bid}">${renderInlineHtml(quoteLines.join(" "))}</blockquote>`,
        );
      }
      continue;
    }

    // Footnote definition
    const fnMatch = /^\[\^([^\]]+)\]:\s*(.+)$/.exec(trimmed);
    if (fnMatch) {
      const bid = nextId();
      const fnText = stripReadableInline(fnMatch[2]!);
      blocks.push({
        blockId: bid,
        kind: "footnote",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: currentAnchor,
        text: fnText,
        isCollapsed: false,
      });
      pushHtml(
        `<aside id="${bid}" data-block-id="${bid}" class="grove-footnote">${renderInlineHtml(fnMatch[2]!)}<a href="#top" data-grove-ignore data-pagefind-ignore>↩</a></aside>`,
      );
      i++;
      continue;
    }

    // Standalone italic caption
    if (
      trimmed.startsWith("*") &&
      trimmed.endsWith("*") &&
      !trimmed.startsWith("**")
    ) {
      const bid = nextId();
      const capText = stripReadableInline(trimmed);
      blocks.push({
        blockId: bid,
        kind: "caption",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: currentAnchor,
        text: capText,
        isCollapsed: inDetails,
      });
      pushHtml(
        `<p id="${bid}" data-block-id="${bid}" class="grove-caption">${renderInlineHtml(trimmed.slice(1, -1))}</p>`,
      );
      i++;
      continue;
    }

    // List item or regular paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim().length > 0 &&
      !lines[i]!.trim().startsWith("#") &&
      !lines[i]!.trim().startsWith("<details>") &&
      !lines[i]!.trim().startsWith("</details>") &&
      !lines[i]!.trim().startsWith("```") &&
      lines[i]!.trim() !== "$$" &&
      !lines[i]!.trim().startsWith(">") &&
      !/^!\[/.test(lines[i]!.trim()) &&
      !/^\[\^[^\]]+\]:/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    const rawPara = paraLines.join(" ");
    const cleanText = stripReadableInline(rawPara);
    if (cleanText.length > 0) {
      const bid = nextId();
      blocks.push({
        blockId: bid,
        kind: inDetails ? "disclosure" : "paragraph",
        order: blocks.length,
        headingPath: [...headingPath],
        headingAnchor: currentAnchor,
        text: cleanText,
        isCollapsed: inDetails,
      });
      pushHtml(
        `<p id="${bid}" data-block-id="${bid}">${renderInlineHtml(rawPara)}</p>`,
      );
    }
  }
  flushDetails();

  // Tags, directory prefixes, and language are data-pagefind-filter ONLY — never body text.
  const filterSpans = [
    ...filterTags.map(
      (tag) => `<span data-pagefind-filter="tag:${escapeHtml(tag)}"></span>`,
    ),
    ...directoryPrefixes.map(
      (dir) => `<span data-pagefind-filter="dir:${escapeHtml(dir)}"></span>`,
    ),
    `<span data-pagefind-filter="lang:${escapeHtml(fm.language)}"></span>`,
  ].join("\n");

  const html = [
    "<!doctype html>",
    `<html lang="${escapeHtml(fm.language)}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<title>${escapeHtml(fm.title)}</title>`,
    "<style>",
    "html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; font-family: system-ui, sans-serif; }",
    ".grove-header { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #f7f7f5; border-bottom: 1px solid #d9d9d5; display: flex; align-items: center; padding: 0 16px; z-index: 10; }",
    "#viewport { position: fixed; top: 56px; left: 0; right: 0; bottom: 0; overflow-y: auto; padding: 24px 32px 240px; }",
    ".grove-nav { margin-bottom: 16px; font-size: 14px; }",
    ".grove-nav a { margin-right: 12px; color: #35765a; }",
    "article p { margin: 16px 0; line-height: 1.7; }",
    "</style>",
    "</head>",
    "<body>",
    `<header class="grove-header" data-pagefind-ignore data-grove-ignore><strong>Library</strong></header>`,
    '<div id="viewport">',
    `<nav class="grove-nav" data-pagefind-ignore data-grove-ignore><a href="${escapeHtml(basePath)}/">Home</a><a href="${escapeHtml(route)}">Self</a></nav>`,
    `<article lang="${escapeHtml(fm.language)}" data-pagefind-body data-article-id="${escapeHtml(fm.id)}" data-library-id="${escapeHtml(libraryId)}" data-build-id="${escapeHtml(buildId)}">`,
    ...bodyHtmlParts,
    "</article>",
    '<div hidden data-grove-ignore aria-hidden="true">',
    filterSpans,
    "</div>",
    "</div>",
    "</body>",
    "</html>",
  ].join("\n");

  return { blocks, html };
}

function collectMarkdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results.sort();
}

function buildDecoyStressFrontmatters(): Array<{
  readonly relPath: string;
  readonly fm: ParsedFrontmatter;
}> {
  const entries: Array<{
    readonly relPath: string;
    readonly fm: ParsedFrontmatter;
  }> = [];
  for (let i = 1; i <= 35; i++) {
    const num = String(i).padStart(2, "0");
    entries.push({
      relPath: `content/stress/decoy-${num}.md`,
      fm: {
        id: `kb-decoy-${num}`,
        title: `Notes sur ecole ${num}`,
        language: "fr",
        type: "concept",
        summary: `Decoy ${num} folded accent title and body.`,
        aliases: [],
        tags: ["Stress"],
        body: `\n## Note ${num}\n\nCette fiche ecole ${num} sert uniquement à vérifier qu'aucune troncature top-N ne masque un résultat accentué.\n`,
      },
    });
  }
  entries.push({
    relPath: "content/stress/accent-target.md",
    fm: {
      id: "kb-accent-target",
      title: "Optics reference note",
      language: "fr",
      type: "concept",
      summary: "Single exact accented body hit ranked ahead of 35 decoys.",
      aliases: [],
      tags: ["Stress"],
      body: "\n## Observation\n\nObservation précise faite dans cette école synthétique.\n",
    },
  });
  entries.push({
    relPath: "content/stress/ou-plain.md",
    fm: {
      id: "kb-ou-plain",
      title: "Choix ou alternative",
      language: "fr",
      type: "concept",
      summary: "French control containing plain ou without grave accent.",
      aliases: [],
      tags: ["Stress"],
      body: "\n## Comparaison\n\nCette note utilise ou seul sans accent grave pour vérifier le classement.\n",
    },
  });
  return entries;
}

export function buildCorpus(options: BuildCorpusOptions): BuiltCorpus {
  const basePath = options.basePath ?? "";
  const excludeSet = new Set(options.excludeArticleIds ?? []);
  const contentDir = join(options.libraryDir, "content");
  const draftsDir = join(options.libraryDir, "drafts");
  const retiredDir = join(options.libraryDir, "archive", "knowledge");

  const contentFiles = collectMarkdownFiles(contentDir);
  const excludedDraftCount = collectMarkdownFiles(draftsDir).length;
  const excludedRetiredCount = collectMarkdownFiles(retiredDir).length;

  const parsedEntries: Array<{
    readonly relPath: string;
    readonly fm: ParsedFrontmatter;
  }> = [];
  let excludedScopeCount = 0;

  for (const fullPath of contentFiles) {
    const relPath = posix.normalize(
      relative(options.libraryDir, fullPath).replaceAll("\\", "/"),
    );
    const raw = readFileSync(fullPath, "utf8");
    const fm = parseFrontmatter(raw);
    if (excludeSet.has(fm.id)) {
      excludedScopeCount++;
      continue;
    }
    parsedEntries.push({ relPath, fm });
  }

  if (options.includeAccentDecoyStress) {
    parsedEntries.push(...buildDecoyStressFrontmatters());
  }

  const memberIds = parsedEntries.map((e) => e.fm.id).sort();
  const scopeId = computeScopeId({
    libraryId: options.libraryId,
    mode: options.scopeMode ?? "full",
    roots: options.scopeMode === "selected" ? memberIds : [],
    memberArticleIds: memberIds,
  });

  const articleVersions: Record<
    string,
    { contentVersion: string; metaVersion: string }
  > = {};
  const draftMeta: Array<{
    readonly relPath: string;
    readonly fm: ParsedFrontmatter;
    readonly contentVersion: string;
    readonly metaVersion: string;
  }> = [];

  for (const { relPath, fm } of parsedEntries) {
    const cv = computeContentVersion({
      title: fm.title,
      headings: [],
      body: fm.body,
      footnotes: [],
      codeBlocks: [],
      mathBlocks: [],
      resolvedLinkTargetIds: [],
      resolvedAssetIds: [],
    });
    const mv = computeMetaVersion({
      summary: fm.summary,
      tags: fm.tags,
      aliases: fm.aliases,
      relations: [],
      labels: [],
    });
    articleVersions[fm.id] = { contentVersion: cv, metaVersion: mv };
    draftMeta.push({ relPath, fm, contentVersion: cv, metaVersion: mv });
  }

  const buildId = computeBuildId({
    libraryId: options.libraryId,
    scopeId,
    articleVersions,
    parserVersion: "m0-05-1.0.0",
    indexVersion: "pagefind-1.6.0",
    textVersion: TEXT_VERSION,
    mode: "static",
    basePath,
  });

  const articles: CorpusArticle[] = [];
  const blockMapArticles: Record<string, BlockMapArticle> = {};
  const aliases: AliasLookupEntry[] = [];

  for (const item of draftMeta) {
    const { relPath, fm } = item;
    const categoryPath = deriveArticleCategoryPath(relPath, fm.type);
    const directoryPrefixes = computeDirectoryPrefixes(
      fm.type !== "index" && relPath.endsWith("/index.md")
        ? posix.dirname(relPath.slice("content/".length))
        : categoryPath,
    );
    const route =
      fm.type === "index" && relPath === "content/index.md"
        ? `${basePath}/`
        : deriveArticleRoute(
            fm.id,
            fm.type === "index" ? "category" : "article",
            basePath,
          );
    const extraTags = options.extraFilterTagsByArticleId?.[fm.id] ?? [];
    const filterTags = [...new Set([...fm.tags, ...extraTags])].sort();

    const { blocks, html } = parseMarkdownToBlocks(
      fm,
      route,
      filterTags,
      directoryPrefixes,
      options.libraryId,
      buildId,
      basePath,
    );
    const joinedText = blocks.map((b) => b.text).join(" ");
    const targetLanguages = detectTargetLanguages(
      fm.language,
      joinedText,
      fm.body,
    );

    const article: CorpusArticle = {
      libraryId: options.libraryId,
      articleId: fm.id,
      title: fm.title,
      language: fm.language,
      type: fm.type,
      summary: fm.summary,
      aliases: fm.aliases,
      tags: fm.tags,
      filterTags,
      relativePath: relPath,
      categoryPath,
      directoryPrefixes,
      route,
      contentVersion: item.contentVersion,
      metaVersion: item.metaVersion,
      blocks,
      html,
      targetLanguages,
      rawBodyHasHan: /\p{Script=Han}/u.test(joinedText),
      rawBodyHasFrench:
        fm.language === "fr" ||
        /lang="fr"/i.test(fm.body) ||
        /[àâçéèêëîïôùûüÿœæ]/i.test(joinedText),
      rawBodyHasLatin: /[A-Za-z]/.test(joinedText),
    };
    articles.push(article);

    blockMapArticles[fm.id] = {
      articleId: fm.id,
      title: fm.title,
      route,
      language: fm.language,
      categoryPath,
      directoryPrefixes,
      tags: fm.tags,
      blocks,
    };

    for (const alias of fm.aliases) {
      aliases.push({
        articleId: fm.id,
        alias,
        title: fm.title,
        route,
        language: fm.language,
        categoryPath,
        directoryPrefixes,
        tags: fm.tags,
      });
    }

    if (options.outDir) {
      const outPath =
        fm.type === "index" && relPath === "content/index.md"
          ? join(options.outDir, "index.html")
          : join(
              options.outDir,
              fm.type === "index" ? "c" : "a",
              fm.id,
              "index.html",
            );
      mkdirSync(posix.dirname(outPath.replaceAll("\\", "/")), {
        recursive: true,
      });
      writeFileSync(outPath, html, "utf8");
    }
  }

  const blockMap: BlockMapPayload = {
    libraryId: options.libraryId,
    scopeId,
    buildId,
    basePath,
    articles: blockMapArticles,
  };
  const aliasPayload: AliasPayload = {
    libraryId: options.libraryId,
    scopeId,
    buildId,
    aliases,
  };

  if (options.outDir) {
    const metaDir = join(options.outDir, "_grove");
    mkdirSync(metaDir, { recursive: true });
    writeFileSync(
      join(metaDir, "block-map.json"),
      JSON.stringify(blockMap, null, 2),
      "utf8",
    );
    writeFileSync(
      join(metaDir, "aliases.json"),
      JSON.stringify(aliasPayload, null, 2),
      "utf8",
    );
  }

  return {
    libraryId: options.libraryId,
    scopeId,
    buildId,
    basePath,
    articles,
    excludedDraftCount,
    excludedRetiredCount,
    excludedScopeCount,
    blockMap,
    aliasPayload,
  };
}
