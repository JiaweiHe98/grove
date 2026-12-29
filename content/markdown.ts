import type { Element, ElementContent, Root, Text } from "hast";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
  GROVE_ERROR_CODES,
  GroveError,
  extractBlockTextMap,
  type BlockKind,
  type BlockMapBlock,
  type CanonicalBlock,
  type CodeBlockVersionEntry,
  type CoordinateNode,
  type FootnoteEntry,
  type FootnoteVersionEntry,
  type HeadingEntry,
  type HeadingVersionEntry,
  type MathBlockVersionEntry,
  type ReadingParameters,
} from "../core/index.js";
import {
  calculateReadingSeconds,
  isCalibratedLanguage,
  type ReadingUnitCounts,
  type ReferenceSectionTiming,
} from "./reading-budget.js";
import {
  highlightCodeToHast,
  renderKatexMath,
  renderMermaidDiagram,
} from "./rich-render.js";

export interface ExtractedLinkRef {
  readonly rawHref: string;
  readonly isExternal: boolean;
  readonly isAnchorOnly: boolean;
  readonly fragment: string | null;
}

export interface ExtractedAssetRef {
  readonly rawSrc: string;
  readonly alt: string;
  readonly isComplex: boolean;
  readonly blockId: string;
}

export interface IndexGroupCount {
  readonly heading: string;
  readonly count: number;
}

export interface RenderedMarkdownResult {
  readonly html: string;
  readonly headings: readonly HeadingEntry[];
  readonly footnotes: readonly FootnoteEntry[];
  readonly canonicalBlocks: readonly CanonicalBlock[];
  readonly blockMapEntries: readonly BlockMapBlock[];
  readonly headingVersionEntries: readonly HeadingVersionEntry[];
  readonly footnoteVersionEntries: readonly FootnoteVersionEntry[];
  readonly codeBlockEntries: readonly CodeBlockVersionEntry[];
  readonly mathBlockEntries: readonly MathBlockVersionEntry[];
  readonly linkRefs: readonly ExtractedLinkRef[];
  readonly assetRefs: readonly ExtractedAssetRef[];
  readonly readSeconds: number;
  readonly isUncalibratedLanguage: boolean;
  readonly canonicalBodyText: string;
  readonly ordinaryFigures: number;
  readonly complexFigureCount: number;
  readonly codeNonBlankLines: number;
  readonly displayMathCount: number;
  readonly indexGroupEntryCounts: readonly IndexGroupCount[];
  readonly referenceSections: readonly ReferenceSectionTiming[];
  readonly glossaryEntryCount: number;
  readonly faqEntryCount: number;
}

export interface MarkdownRenderContext {
  readonly title: string;
  readonly language: string;
  readonly sourceRelativePath: string;
  readonly complexFigures: readonly string[];
  readonly readingParameters: ReadingParameters;
  readonly resolveHref: (rawHref: string) => {
    readonly href: string;
    readonly isExternal: boolean;
    readonly articleId?: string;
    readonly fragment?: string | null;
  };
  readonly resolveAsset: (rawSrc: string) => {
    readonly src: string;
    readonly width?: number;
    readonly height?: number;
  };
}

const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "details",
    "summary",
    "figure",
    "figcaption",
    "span",
    "section",
    "aside",
    "div",
    "sup",
    "sub",
    "kbd",
    "mark",
    "abbr",
    "dl",
    "dt",
    "dd",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [
      ...(defaultSchema.attributes?.["*"] ?? []),
      "lang",
      "dir",
      "className",
      "data-block-id",
      "data-block-kind",
      "data-block-order",
      "data-grove-ignore",
      "data-grove-callout",
      "data-grove-math",
      "data-grove-footnote-ref",
      "data-grove-footnote-id",
      "data-grove-heading-anchor",
      "aria-label",
      "aria-describedby",
      "aria-hidden",
      "role",
      "id",
    ],
    a: [...(defaultSchema.attributes?.["a"] ?? []), "href", "title", "rel"],
    img: [
      ...(defaultSchema.attributes?.["img"] ?? []),
      "src",
      "alt",
      "title",
      "width",
      "height",
      "loading",
      "decoding",
      "style",
    ],
    span: ["lang", "className", "data-grove-ignore", "data-grove-math"],
    div: [
      "className",
      "role",
      "data-grove-callout",
      "data-grove-math",
      "data-block-id",
      "data-block-kind",
      "data-block-order",
    ],
    details: ["open", "className"],
    code: ["className"],
    pre: [
      "className",
      "data-block-id",
      "data-block-kind",
      "data-block-order",
      "data-grove-lang",
    ],
  },
  protocols: {
    href: ["http", "https", "mailto"],
    src: [],
  },
};

function isElement(node: ElementContent | Root): node is Element {
  return node.type === "element";
}

function isText(node: ElementContent | Root): node is Text {
  return node.type === "text";
}

function nodeText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") {
    return node.children.map(nodeText).join("");
  }
  return "";
}

function hastToCoordinateNode(node: ElementContent): CoordinateNode {
  if (node.type === "text") {
    return { kind: "text", value: node.value };
  }
  if (node.type === "element") {
    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(node.properties ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "dataGroveIgnore" || k === "data-grove-ignore") {
        attrs["data-grove-ignore"] = v === true ? "true" : String(v);
      } else if (typeof v === "string" || typeof v === "number") {
        attrs[k] = String(v);
      }
    }
    return {
      kind: "element",
      tag: node.tagName,
      attrs,
      children: node.children
        .filter((c) => c.type === "text" || c.type === "element")
        .map(hastToCoordinateNode),
    };
  }
  return { kind: "text", value: "" };
}

function headingSlug(text: string): string {
  const base = text
    .trim()
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{Script=Han}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return base || "section";
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  let cursor = index - 1;
  while (cursor >= 0 && text[cursor] === "\\") {
    backslashes += 1;
    cursor -= 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Splits a Markdown line into segments separating multi-backtick inline code
 * spans from regular prose/markup so checks never misfire on code literals.
 */
function splitInlineCodeSpans(line: string): Array<{
  readonly text: string;
  readonly isCode: boolean;
}> {
  const segments: Array<{ text: string; isCode: boolean }> = [];
  let i = 0;
  let proseStart = 0;

  while (i < line.length) {
    if (line[i] === "`" && !isEscaped(line, i)) {
      let tickLen = 0;
      const tickStart = i;
      while (i < line.length && line[i] === "`") {
        tickLen += 1;
        i += 1;
      }
      const closer = "`".repeat(tickLen);
      let closeIdx = -1;
      let search = i;
      while (search < line.length) {
        const found = line.indexOf(closer, search);
        if (found === -1) break;
        const beforeOk = found === 0 || line[found - 1] !== "`";
        const afterOk =
          found + tickLen >= line.length || line[found + tickLen] !== "`";
        if (beforeOk && afterOk) {
          closeIdx = found;
          break;
        }
        search = found + 1;
      }
      if (closeIdx !== -1) {
        if (tickStart > proseStart) {
          segments.push({
            text: line.slice(proseStart, tickStart),
            isCode: false,
          });
        }
        segments.push({
          text: line.slice(tickStart, closeIdx + tickLen),
          isCode: true,
        });
        i = closeIdx + tickLen;
        proseStart = i;
        continue;
      }
      continue;
    }
    i += 1;
  }

  if (proseStart < line.length) {
    segments.push({ text: line.slice(proseStart), isCode: false });
  }
  return segments;
}

const FORBIDDEN_RAW_TAG_RE = /<\s*(script|iframe|object|embed|form|style)\b/i;
const INLINE_HANDLER_RE = /<[^>]+\s+on[a-z]+\s*=/i;
const UNSAFE_MD_LINK_RE =
  /\]\(\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i;
const UNSAFE_HTML_URL_ATTR_RE =
  /\b(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i;
const HOTLINK_MD_IMAGE_RE = /!\[[^\]]*\]\(\s*(?:https?:\/\/|data:)/i;
const HOTLINK_HTML_IMAGE_RE =
  /<img\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:\/\/|data:)/i;

function validateAuthorSpanAttributes(text: string, sourcePath: string): void {
  const spanRe = /<span\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = spanRe.exec(text)) !== null) {
    const attrText = (match[1] ?? "").trim();
    if (attrText.length === 0) continue;
    const attrRe =
      /([A-Za-z][A-Za-z0-9:_-]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrText)) !== null) {
      const name = (am[1] ?? "").toLowerCase();
      if (name !== "lang") {
        throw new GroveError(
          GROVE_ERROR_CODES.UNSAFE_CONTENT,
          `Disallowed attribute '${am[1] ?? name}' on author <span> in ${sourcePath} (only 'lang' is permitted)`,
          { field: "span" },
        );
      }
    }
  }
}

function detectUnsafeFragment(fragment: string, sourcePath: string): void {
  const tagMatch = FORBIDDEN_RAW_TAG_RE.exec(fragment);
  if (tagMatch && tagMatch[1]) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden <${tagMatch[1].toLowerCase()}> tag detected in ${sourcePath}`,
      { field: "body" },
    );
  }
  if (INLINE_HANDLER_RE.test(fragment)) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden inline event handler attribute detected in ${sourcePath}`,
      { field: "body" },
    );
  }
  if (
    UNSAFE_MD_LINK_RE.test(fragment) ||
    UNSAFE_HTML_URL_ATTR_RE.test(fragment)
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden unsafe URL scheme detected in ${sourcePath}`,
      { field: "link" },
    );
  }
  if (
    HOTLINK_MD_IMAGE_RE.test(fragment) ||
    HOTLINK_HTML_IMAGE_RE.test(fragment)
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden hotlinked or data: image detected in ${sourcePath}`,
      { field: "image" },
    );
  }
  validateAuthorSpanAttributes(fragment, sourcePath);
}

/**
 * Checks author Markdown outside fenced code blocks and inline code spans for
 * F10-forbidden HTML elements, inline handlers, unsafe URL schemes, hotlinked
 * images, and disallowed attributes on `<span>`.
 */
function detectUnsafeRawMarkdown(body: string, sourcePath: string): void {
  const normalized = body.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch && fenceMatch[1] !== undefined) {
      const ch = fenceMatch[1][0]!;
      const len = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
        continue;
      }
      if (ch === fenceChar && len >= fenceLen) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        continue;
      }
    }
    if (inFence) continue;

    for (const seg of splitInlineCodeSpans(line)) {
      if (seg.isCode) continue;
      detectUnsafeFragment(seg.text, sourcePath);
    }
  }
}

interface PreprocessResult {
  readonly processedMarkdown: string;
  readonly mathPlaceholders: ReadonlyMap<
    string,
    { readonly display: boolean; readonly tex: string }
  >;
  readonly footnoteDefs: ReadonlyMap<string, string>;
}

function parseInlineMathSegment(
  prose: string,
  sourcePath: string,
  register: (tex: string) => string,
): string {
  let out = "";
  let i = 0;

  while (i < prose.length) {
    const ch = prose[i]!;
    if (ch === "$" && !isEscaped(prose, i)) {
      if (prose[i + 1] === "$") {
        // Inline `$$...$$` on a single line.
        const endIdx = (() => {
          let cursor = i + 2;
          while (cursor < prose.length) {
            const found = prose.indexOf("$$", cursor);
            if (found === -1) return -1;
            if (!isEscaped(prose, found)) return found;
            cursor = found + 2;
          }
          return -1;
        })();
        if (endIdx === -1) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_MATH,
            `Unclosed display math delimiter '$$' in ${sourcePath}`,
            { field: "math" },
          );
        }
        const tex = prose.slice(i + 2, endIdx).trim();
        if (tex.length === 0) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_MATH,
            `Empty display math delimiter '$$$$' in ${sourcePath}`,
            { field: "math" },
          );
        }
        const key = register(tex);
        out += `<span data-grove-math="inline">${key}</span>`;
        i = endIdx + 2;
        continue;
      }

      // Single-dollar inline math `$...$`.
      let closeIdx = -1;
      let cursor = i + 1;
      while (cursor < prose.length) {
        const found = prose.indexOf("$", cursor);
        if (found === -1) break;
        if (!isEscaped(prose, found)) {
          closeIdx = found;
          break;
        }
        cursor = found + 1;
      }
      if (closeIdx === -1) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_MATH,
          `Unclosed inline math delimiter '$' in ${sourcePath}`,
          { field: "math" },
        );
      }
      const tex = prose.slice(i + 1, closeIdx).trim();
      if (tex.length === 0) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_MATH,
          `Empty inline math expression '$$' in ${sourcePath}`,
          { field: "math" },
        );
      }
      const key = register(tex);
      out += `<span data-grove-math="inline">${key}</span>`;
      i = closeIdx + 1;
      continue;
    }
    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Normalizes fenced display math (`$$...$$`), inline math (`$...$`),
 * and footnote definitions/references into safe deterministic tokens
 * before remark parsing so math delimiters cannot be mangled by Markdown
 * emphasis rules or cause duplicate KaTeX text.
 */
function preprocessMarkdown(
  bodyMarkdown: string,
  sourcePath: string,
): PreprocessResult {
  const normalized = bodyMarkdown
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const mathPlaceholders = new Map<
    string,
    { readonly display: boolean; readonly tex: string }
  >();
  const footnoteDefs = new Map<string, string>();
  const outLines: string[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inDisplayMath = false;
  let mathBuf: string[] = [];
  let mathCounter = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!inDisplayMath) {
      const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fenceMatch && fenceMatch[1] !== undefined) {
        const ch = fenceMatch[1][0]!;
        const len = fenceMatch[1].length;
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = len;
        } else if (ch === fenceChar && len >= fenceLen) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
        }
        outLines.push(line);
        continue;
      }
    }

    if (inFence) {
      outLines.push(line);
      continue;
    }

    if (trimmed === "$$") {
      if (!inDisplayMath) {
        inDisplayMath = true;
        mathBuf = [];
      } else {
        inDisplayMath = false;
        const tex = mathBuf.join("\n").trim();
        if (tex.length === 0) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_MATH,
            `Empty display math block in ${sourcePath}`,
            { field: "math" },
          );
        }
        const key = `GROVEMATHDISP${String(mathCounter++)}TOKEN`;
        mathPlaceholders.set(key, { display: true, tex });
        outLines.push("", `<div data-grove-math="display">${key}</div>`, "");
      }
      continue;
    }
    if (inDisplayMath) {
      mathBuf.push(line);
      continue;
    }

    // Collect GFM-style footnote definitions `[^id]: text` cleanly.
    const fnDefMatch = /^\[\^([a-zA-Z0-9_-]+)\]:\s*(.*)$/.exec(trimmed);
    if (fnDefMatch && fnDefMatch[1] !== undefined) {
      const defBody = fnDefMatch[2] ?? "";
      detectUnsafeFragment(defBody, sourcePath);
      footnoteDefs.set(fnDefMatch[1], defBody);
      continue;
    }

    // Drop duplicate H1 title lines when articles repeat the frontmatter title.
    if (/^#\s+/.test(trimmed)) {
      continue;
    }

    const segments = splitInlineCodeSpans(line);
    const rewritten = segments
      .map((seg) => {
        if (seg.isCode) return seg.text;
        return parseInlineMathSegment(seg.text, sourcePath, (tex) => {
          const key = `GROVEMATHINL${String(mathCounter++)}TOKEN`;
          mathPlaceholders.set(key, { display: false, tex });
          return key;
        });
      })
      .join("");
    outLines.push(rewritten);
  }

  if (inDisplayMath) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MATH,
      `Unclosed display math block in ${sourcePath}`,
      { field: "math" },
    );
  }

  const joined = outLines.join("\n");
  for (const match of joined.matchAll(/\[\^([a-zA-Z0-9_-]+)\]/g)) {
    const fnId = match[1];
    if (fnId && !footnoteDefs.has(fnId)) {
      throw new GroveError(
        GROVE_ERROR_CODES.BROKEN_LINK,
        `Undefined footnote reference '[^${fnId}]' in ${sourcePath}`,
        { field: "footnotes" },
      );
    }
  }

  return { processedMarkdown: joined, mathPlaceholders, footnoteDefs };
}

function countWordsAndHan(text: string): {
  readonly han: number;
  readonly nonHanWords: number;
} {
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const nonHan = text.replace(/\p{Script=Han}/gu, " ");
  const nonHanWords = (
    nonHan.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:'[A-Za-zÀ-ÖØ-öø-ÿ]+)*/g) ?? []
  ).length;
  return { han, nonHanWords };
}

function baseLanguage(tag: string): string {
  return tag.trim().toLowerCase().split("-")[0] ?? "en";
}

function isStandaloneItalicParagraph(node: ElementContent): string | null {
  if (!isElement(node) || node.tagName !== "p") return null;
  const meaningful = node.children.filter(
    (c) => !(isText(c) && c.value.trim().length === 0),
  );
  if (meaningful.length !== 1) return null;
  const only = meaningful[0];
  if (!only || !isElement(only) || only.tagName !== "em") return null;
  return nodeText(only).trim();
}

function findSingleImageChild(node: ElementContent): Element | null {
  if (!isElement(node) || node.tagName !== "p") return null;
  const meaningful = node.children.filter(
    (c) => !(isText(c) && c.value.trim().length === 0),
  );
  if (meaningful.length !== 1) return null;
  const only = meaningful[0];
  if (!only || !isElement(only) || only.tagName !== "img") return null;
  return only;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function stripInlineStyleSafety(style: string): string {
  const match = /^aspect-ratio:\s*\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/.exec(
    style.trim(),
  );
  return match ? style.trim() : "";
}

function countAllListItems(listNode: Element): number {
  let count = 0;
  for (const child of listNode.children) {
    if (!isElement(child)) continue;
    if (child.tagName === "li") {
      count += 1;
      for (const nested of child.children) {
        if (
          isElement(nested) &&
          (nested.tagName === "ul" || nested.tagName === "ol")
        ) {
          count += countAllListItems(nested);
        }
      }
    } else if (child.tagName === "ul" || child.tagName === "ol") {
      count += countAllListItems(child);
    }
  }
  return count;
}

function normalizeTermKey(text: string): string {
  return text.trim().normalize("NFC").toLowerCase();
}

function createMutableCounts(): {
  zhChars: number;
  enWords: number;
  frWords: number;
  codeNonBlankLines: number;
  displayMathCount: number;
  ordinaryFigures: number;
  complexFigures: number;
} {
  return {
    zhChars: 0,
    enWords: 0,
    frWords: 0,
    codeNonBlankLines: 0,
    displayMathCount: 0,
    ordinaryFigures: 0,
    complexFigures: 0,
  };
}

/**
 * Renders one Markdown body through a single unified/remark/rehype/sanitize
 * AST pipeline with build-time KaTeX, Shiki CSS-variable highlighting,
 * sanitized Mermaid diagrams, strict F10 safety rejection, D17/D37 reading
 * metrics, and shared Unicode code-point canonical blocks in exact lockstep.
 */
export function renderMarkdownDocument(
  bodyMarkdown: string,
  ctx: MarkdownRenderContext,
): RenderedMarkdownResult {
  detectUnsafeRawMarkdown(bodyMarkdown, ctx.sourceRelativePath);
  const { processedMarkdown, mathPlaceholders, footnoteDefs } =
    preprocessMarkdown(bodyMarkdown, ctx.sourceRelativePath);

  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, SANITIZE_SCHEMA);

  const mdast = processor.parse(processedMarkdown);
  const hast = processor.runSync(mdast) as Root;

  const headings: HeadingEntry[] = [];
  const headingVersionEntries: HeadingVersionEntry[] = [];
  const usedSlugs = new Map<string, number>();
  const canonicalBlocks: CanonicalBlock[] = [];
  const blockMapEntries: BlockMapBlock[] = [];
  const codeBlockEntries: CodeBlockVersionEntry[] = [];
  const mathBlockEntries: MathBlockVersionEntry[] = [];
  const linkRefs: ExtractedLinkRef[] = [];
  const assetRefs: ExtractedAssetRef[] = [];
  const primaryBase = baseLanguage(ctx.language);
  const isUncalibratedLanguage = !isCalibratedLanguage(ctx.language);

  const totalCounts = createMutableCounts();
  let currentRefSection = {
    label: "Introduction",
    counts: createMutableCounts(),
  };
  const refSectionAccumulators = [currentRefSection];
  let activeBlockCounts: ReturnType<typeof createMutableCounts> | null = null;

  const blockReadSecondsAttr = (
    counts: ReturnType<typeof createMutableCounts>,
  ): string =>
    (isUncalibratedLanguage
      ? 0
      : calculateReadingSeconds(counts, ctx.readingParameters)
    ).toFixed(4);

  const addProse = (
    lang: string,
    text: string,
    includeInSection = true,
  ): void => {
    if (!text) return;
    const { han, nonHanWords } = countWordsAndHan(text);
    const segLang = baseLanguage(lang || primaryBase);
    totalCounts.zhChars += han;
    if (segLang === "fr") totalCounts.frWords += nonHanWords;
    else totalCounts.enWords += nonHanWords;
    if (includeInSection) {
      currentRefSection.counts.zhChars += han;
      if (segLang === "fr") currentRefSection.counts.frWords += nonHanWords;
      else currentRefSection.counts.enWords += nonHanWords;
    }
    if (activeBlockCounts) {
      activeBlockCounts.zhChars += han;
      if (segLang === "fr") activeBlockCounts.frWords += nonHanWords;
      else activeBlockCounts.enWords += nonHanWords;
    }
  };

  // Track complexFigures matches across BOTH local image src AND Mermaid captions.
  const complexMatchCounts = new Map<string, number>();
  for (const entry of ctx.complexFigures) {
    complexMatchCounts.set(entry, 0);
  }
  const registerComplexCandidate = (candidate: string | null): boolean => {
    if (!candidate) return false;
    if (complexMatchCounts.has(candidate)) {
      complexMatchCounts.set(
        candidate,
        (complexMatchCounts.get(candidate) ?? 0) + 1,
      );
      return true;
    }
    return false;
  };

  // Track structural entry counts for D37 special types.
  const indexGroupCounts = new Map<string, number>();
  let currentIndexHeading = "Ungrouped";
  const dtTerms = new Set<string>();
  const h2Terms = new Set<string>();
  const h3Terms = new Set<string>();
  const summaryItems = new Set<string>();
  const topLevelListItems = new Set<string>();

  let currentHeadingPath: string[] = [];
  let currentHeadingAnchor = "top";
  let blockOrder = 0;

  const allocateBlockId = (): string =>
    `blk-${String(blockOrder).padStart(4, "0")}`;

  const pushBlock = (
    kind: BlockKind,
    text: string,
    collapsed: boolean,
  ): string => {
    const blockId = allocateBlockId();
    canonicalBlocks.push({
      blockId,
      kind,
      order: blockOrder,
      text,
      ...(currentHeadingPath.length > 0
        ? { headingPath: [...currentHeadingPath] }
        : {}),
    });
    blockMapEntries.push({
      blockId,
      kind,
      order: blockOrder,
      headingPath: [...currentHeadingPath],
      headingAnchor: currentHeadingAnchor,
      text,
      isCollapsed: collapsed,
      codePointLength: [...text].length,
    });
    blockOrder += 1;
    return blockId;
  };

  blockMapEntries.push({
    blockId: "blk-title",
    kind: "title",
    order: -1,
    headingPath: [],
    headingAnchor: "top",
    text: ctx.title,
    isCollapsed: false,
    codePointLength: [...ctx.title].length,
  });

  const footnoteRefCounts = new Map<string, number>();
  const usedFootnoteOrder: string[] = [];

  function transformInlineAndMath(
    node: ElementContent,
    activeLang: string,
    collectProse: boolean,
  ): ElementContent {
    if (isText(node)) {
      const re = /\[\^([a-zA-Z0-9_-]+)\]/g;
      if (re.test(node.value)) {
        const parts: ElementContent[] = [];
        let lastIndex = 0;
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(node.value)) !== null) {
          if (m.index > lastIndex) {
            const before = node.value.slice(lastIndex, m.index);
            if (collectProse) addProse(activeLang, before);
            parts.push({ type: "text", value: before });
          }
          const fnId = m[1]!;
          const count = (footnoteRefCounts.get(fnId) ?? 0) + 1;
          footnoteRefCounts.set(fnId, count);
          if (!usedFootnoteOrder.includes(fnId)) usedFootnoteOrder.push(fnId);
          parts.push({
            type: "element",
            tagName: "sup",
            properties: {
              className: ["grove-fn-ref"],
              "data-grove-ignore": "true",
            },
            children: [
              {
                type: "element",
                tagName: "a",
                properties: {
                  href: `#fn-${encodeURIComponent(fnId)}`,
                  id: `fnref-${encodeURIComponent(fnId)}-${String(count)}`,
                  "data-grove-footnote-ref": fnId,
                  "aria-label": `Footnote ${fnId}`,
                },
                children: [{ type: "text", value: fnId }],
              },
            ],
          });
          lastIndex = m.index + m[0].length;
        }
        if (lastIndex < node.value.length) {
          const after = node.value.slice(lastIndex);
          if (collectProse) addProse(activeLang, after);
          parts.push({ type: "text", value: after });
        }
        return {
          type: "element",
          tagName: "span",
          properties: { className: ["grove-inline-run"] },
          children: parts,
        };
      }
      if (collectProse && node.value.length > 0) {
        addProse(activeLang, node.value);
      }
      return node;
    }

    if (!isElement(node)) return node;

    const props = node.properties ?? {};
    const nodeLang =
      typeof props["lang"] === "string" ? props["lang"] : activeLang;

    // Restore inline math token cleanly via KaTeX without counting math as prose words.
    if (node.tagName === "span") {
      const key = nodeText(node).trim();
      const entry = mathPlaceholders.get(key);
      if (entry && !entry.display) {
        mathBlockEntries.push({ display: false, tex: entry.tex });
        const renderedMath = renderKatexMath(
          entry.tex,
          false,
          ctx.sourceRelativePath,
        );
        const copyBtn = `<button type="button" class="grove-inline-math-copy" data-grove-ignore="true" data-grove-copy-kind="inline-math" data-grove-copy-source="${escapeHtml(entry.tex)}" aria-label="Copy formula" title="Copy formula">⧉</button>`;
        return {
          type: "raw",
          value: `<span class="grove-math-inline" data-grove-math="inline" data-grove-math-source="${escapeHtml(entry.tex)}">${renderedMath}${copyBtn}</span>`,
        } as unknown as ElementContent;
      }
    }

    if (node.tagName === "a" && typeof props["href"] === "string") {
      const rawHref = props["href"];
      const isAnchorOnly = rawHref.startsWith("#");
      const hashIdx = rawHref.indexOf("#");
      const fragment = hashIdx >= 0 ? rawHref.slice(hashIdx + 1) : null;
      const resolved = isAnchorOnly
        ? { href: rawHref, isExternal: false }
        : ctx.resolveHref(rawHref);
      linkRefs.push({
        rawHref,
        isExternal: resolved.isExternal,
        isAnchorOnly,
        fragment,
      });
      const previewAttrs: Record<string, string> = {};
      if (!resolved.isExternal && resolved.articleId) {
        previewAttrs["data-grove-preview-target"] = resolved.articleId;
        if (resolved.fragment) {
          previewAttrs["data-grove-preview-fragment"] = resolved.fragment;
        }
      }
      node.properties = {
        ...props,
        href: resolved.href,
        ...previewAttrs,
        ...(resolved.isExternal
          ? { rel: ["noopener", "noreferrer"], target: "_blank" }
          : {}),
      };
    }

    if (node.tagName === "img" && typeof props["src"] === "string") {
      const rawSrc = props["src"];
      const alt = typeof props["alt"] === "string" ? props["alt"] : "";
      const isComplex = registerComplexCandidate(rawSrc);
      if (isComplex) {
        totalCounts.complexFigures += 1;
        currentRefSection.counts.complexFigures += 1;
        if (activeBlockCounts) activeBlockCounts.complexFigures += 1;
      } else {
        totalCounts.ordinaryFigures += 1;
        currentRefSection.counts.ordinaryFigures += 1;
        if (activeBlockCounts) activeBlockCounts.ordinaryFigures += 1;
      }
      const resolvedAsset = ctx.resolveAsset(rawSrc);
      assetRefs.push({
        rawSrc,
        alt,
        isComplex,
        blockId: currentHeadingAnchor,
      });
      const imgProps: Record<string, unknown> = {
        ...props,
        src: resolvedAsset.src,
        alt,
        loading: "lazy",
        decoding: "async",
      };
      if (
        resolvedAsset.width !== undefined &&
        resolvedAsset.height !== undefined &&
        resolvedAsset.width > 0 &&
        resolvedAsset.height > 0
      ) {
        imgProps["width"] = resolvedAsset.width;
        imgProps["height"] = resolvedAsset.height;
        imgProps["style"] =
          `aspect-ratio: ${String(resolvedAsset.width)} / ${String(resolvedAsset.height)}`;
      } else if (typeof props["style"] === "string") {
        const safeStyle = stripInlineStyleSafety(props["style"]);
        if (safeStyle) imgProps["style"] = safeStyle;
        else delete imgProps["style"];
      }
      node.properties = imgProps as Element["properties"];
      return node;
    }

    const skipProse =
      node.tagName === "code" ||
      props["dataGroveIgnore"] !== undefined ||
      props["data-grove-ignore"] !== undefined;

    node.children = node.children.map((child) =>
      transformInlineAndMath(child, nodeLang, collectProse && !skipProse),
    );
    return node;
  }

  function processContainerChildren(
    children: ElementContent[],
    collapsed: boolean,
  ): ElementContent[] {
    const out: ElementContent[] = [];

    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (isText(child) && child.value.trim().length === 0) continue;

      if (!isElement(child)) {
        out.push(child);
        continue;
      }

      // Display math block restored from placeholder via KaTeX.
      if (child.tagName === "div") {
        const key = nodeText(child).trim();
        const entry = mathPlaceholders.get(key);
        if (entry && entry.display) {
          mathBlockEntries.push({ display: true, tex: entry.tex });
          totalCounts.displayMathCount += 1;
          currentRefSection.counts.displayMathCount += 1;
          const mathBlockCounts = createMutableCounts();
          mathBlockCounts.displayMathCount = 1;
          const renderedMath = renderKatexMath(
            entry.tex,
            true,
            ctx.sourceRelativePath,
          );
          const blockId = pushBlock("display-math", entry.tex, collapsed);
          const orderStr = String(blockOrder - 1);
          const escapedTex = escapeHtml(entry.tex);
          out.push({
            type: "raw",
            value:
              `<div class="grove-math-display" data-grove-math="display" data-grove-math-source="${escapedTex}" data-block-id="${blockId}" data-block-kind="display-math" data-block-order="${orderStr}" data-read-seconds="${blockReadSecondsAttr(mathBlockCounts)}">` +
              `<div class="grove-math-toolbar" data-grove-ignore="true"><span class="grove-math-lang">Math</span><button type="button" class="grove-copy-btn" data-grove-copy-kind="display-math" data-grove-copy-source="${escapedTex}" aria-label="Copy display formula">Copy</button></div>` +
              `<div class="grove-math-rendered">${renderedMath}</div>` +
              `</div>`,
          } as unknown as ElementContent);
          continue;
        }
      }

      // Standalone image paragraph -> <figure> with intrinsic dimensions + caption.
      const img = findSingleImageChild(child);
      if (img && typeof img.properties?.["src"] === "string") {
        const rawSrc = img.properties["src"];
        const alt =
          typeof img.properties["alt"] === "string"
            ? img.properties["alt"]
            : "";
        const isComplex = registerComplexCandidate(rawSrc);
        const figCounts = createMutableCounts();
        if (isComplex) {
          totalCounts.complexFigures += 1;
          currentRefSection.counts.complexFigures += 1;
          figCounts.complexFigures = 1;
        } else {
          totalCounts.ordinaryFigures += 1;
          currentRefSection.counts.ordinaryFigures += 1;
          figCounts.ordinaryFigures = 1;
        }

        const resolvedAsset = ctx.resolveAsset(rawSrc);
        const figBlockId = pushBlock("figure", alt || rawSrc, collapsed);
        const figOrder = String(blockOrder - 1);
        assetRefs.push({
          rawSrc,
          alt,
          isComplex,
          blockId: figBlockId,
        });

        const imgProps: Record<string, string | number> = {
          src: resolvedAsset.src,
          alt,
          loading: "lazy",
          decoding: "async",
        };
        if (
          resolvedAsset.width !== undefined &&
          resolvedAsset.height !== undefined &&
          resolvedAsset.width > 0 &&
          resolvedAsset.height > 0
        ) {
          imgProps["width"] = resolvedAsset.width;
          imgProps["height"] = resolvedAsset.height;
          imgProps["style"] =
            `aspect-ratio: ${String(resolvedAsset.width)} / ${String(resolvedAsset.height)}`;
        }

        const figureChildren: ElementContent[] = [
          {
            type: "element",
            tagName: "img",
            properties: imgProps,
            children: [],
          },
        ];

        let lookIdx = i + 1;
        while (
          lookIdx < children.length &&
          isText(children[lookIdx]!) &&
          (children[lookIdx] as Text).value.trim().length === 0
        ) {
          lookIdx += 1;
        }
        const captionText =
          lookIdx < children.length
            ? isStandaloneItalicParagraph(children[lookIdx]!)
            : null;
        if (captionText !== null) {
          const capBlockId = pushBlock("caption", captionText, collapsed);
          const capCounts = createMutableCounts();
          const prevBlockCounts = activeBlockCounts;
          activeBlockCounts = capCounts;
          addProse(ctx.language, captionText);
          activeBlockCounts = prevBlockCounts;
          figureChildren.push({
            type: "element",
            tagName: "figcaption",
            properties: {
              "data-block-id": capBlockId,
              "data-block-kind": "caption",
              "data-block-order": String(blockOrder - 1),
              "data-read-seconds": blockReadSecondsAttr(capCounts),
            },
            children: [{ type: "text", value: captionText }],
          });
          i = lookIdx;
        }

        out.push({
          type: "element",
          tagName: "figure",
          properties: {
            className: ["grove-figure"],
            "data-block-id": figBlockId,
            "data-block-kind": "figure",
            "data-block-order": figOrder,
            "data-read-seconds": blockReadSecondsAttr(figCounts),
          },
          children: figureChildren,
        });
        continue;
      }

      // Headings h2..h6.
      if (/^h[2-6]$/.test(child.tagName)) {
        const level = Number(child.tagName[1]);
        const headingCounts = createMutableCounts();
        const prevBlockCounts = activeBlockCounts;
        activeBlockCounts = headingCounts;
        const transformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
        activeBlockCounts = prevBlockCounts;
        const map = extractBlockTextMap(
          hastToCoordinateNode(transformed),
          "heading",
        );
        const text = map.canonicalText;
        const baseSlug = headingSlug(text);
        const seenCount = usedSlugs.get(baseSlug) ?? 0;
        usedSlugs.set(baseSlug, seenCount + 1);
        const anchor =
          seenCount === 0 ? baseSlug : `${baseSlug}-${String(seenCount + 1)}`;

        if (level === 2) {
          currentHeadingPath = [text];
          h2Terms.add(normalizeTermKey(text));
          currentRefSection = { label: text, counts: createMutableCounts() };
          refSectionAccumulators.push(currentRefSection);
        } else {
          if (level === 3) h3Terms.add(normalizeTermKey(text));
          currentHeadingPath = [
            ...currentHeadingPath.slice(0, Math.max(0, level - 2)),
            text,
          ];
        }
        currentHeadingAnchor = anchor;
        currentIndexHeading = text;

        const blockId = pushBlock("heading", text, collapsed);
        headings.push({ level, text, anchor, blockId });
        headingVersionEntries.push({ level, text, anchor });

        transformed.properties = {
          ...(transformed.properties ?? {}),
          id: anchor,
          "data-block-id": blockId,
          "data-block-kind": "heading",
          "data-block-order": String(blockOrder - 1),
          "data-grove-heading-anchor": anchor,
          "data-read-seconds": blockReadSecondsAttr(headingCounts),
        };
        // Append RT-02 section copy controls AFTER canonical block text extraction
        // so contentVersion hashes and block coordinates remain strictly unchanged.
        if (level <= 4) {
          transformed.children.push({
            type: "element",
            tagName: "span",
            properties: {
              className: ["grove-heading-actions"],
              "data-grove-ignore": "true",
              "data-pagefind-ignore": "true",
            },
            children: [
              {
                type: "element",
                tagName: "button",
                properties: {
                  type: "button",
                  className: ["grove-heading-action-btn"],
                  "data-grove-copy-link": "section",
                  "data-grove-copy-fragment": anchor,
                  "data-grove-copy-heading": text,
                  "aria-label": `Copy link to ${text}`,
                  title: "Copy section link",
                },
                children: [{ type: "text", value: "#" }],
              },
              {
                type: "element",
                tagName: "button",
                properties: {
                  type: "button",
                  className: ["grove-heading-action-btn"],
                  "data-grove-copy-citation": "section",
                  "data-grove-copy-fragment": anchor,
                  "data-grove-copy-heading": text,
                  "aria-label": `Copy citation for ${text}`,
                  title: "Copy section citation",
                },
                children: [{ type: "text", value: "Cite" }],
              },
            ],
          });
        }
        out.push(transformed);
        continue;
      }

      // Fenced code blocks (Shiki for code; sanitized inline SVG figure for Mermaid).
      if (child.tagName === "pre") {
        const codeEl = child.children.find(
          (c): c is Element => isElement(c) && c.tagName === "code",
        );
        const clsList = Array.isArray(codeEl?.properties?.["className"])
          ? (codeEl!.properties!["className"] as string[])
          : [];
        const langClass = clsList.find((c) => c.startsWith("language-")) ?? "";
        const codeLang = langClass.slice("language-".length);
        const rawCode = codeEl ? nodeText(codeEl) : nodeText(child);
        const normalizedCode = rawCode
          .replaceAll("\r\n", "\n")
          .replaceAll("\r", "\n")
          .replace(/\n$/, "");
        codeBlockEntries.push({ language: codeLang, code: normalizedCode });

        if (codeLang.toLowerCase() === "mermaid") {
          let lookIdx = i + 1;
          while (
            lookIdx < children.length &&
            isText(children[lookIdx]!) &&
            (children[lookIdx] as Text).value.trim().length === 0
          ) {
            lookIdx += 1;
          }
          const captionText =
            lookIdx < children.length
              ? isStandaloneItalicParagraph(children[lookIdx]!)
              : null;

          const isComplex = registerComplexCandidate(captionText);
          const figCounts = createMutableCounts();
          if (isComplex) {
            totalCounts.complexFigures += 1;
            currentRefSection.counts.complexFigures += 1;
            figCounts.complexFigures = 1;
          } else {
            totalCounts.ordinaryFigures += 1;
            currentRefSection.counts.ordinaryFigures += 1;
            figCounts.ordinaryFigures = 1;
          }

          const sanitizedSvg = renderMermaidDiagram(
            normalizedCode,
            ctx.sourceRelativePath,
            captionText ?? undefined,
          );
          const blockId = pushBlock(
            "mermaid-diagram",
            normalizedCode,
            collapsed,
          );
          const orderStr = String(blockOrder - 1);
          let captionHtml = "";
          if (captionText !== null) {
            const capBlockId = pushBlock("caption", captionText, collapsed);
            const capCounts = createMutableCounts();
            const prevBlockCounts = activeBlockCounts;
            activeBlockCounts = capCounts;
            addProse(ctx.language, captionText);
            activeBlockCounts = prevBlockCounts;
            captionHtml = `<figcaption data-block-id="${capBlockId}" data-block-kind="caption" data-block-order="${String(blockOrder - 1)}" data-read-seconds="${blockReadSecondsAttr(capCounts)}">${escapeHtml(captionText)}</figcaption>`;
            i = lookIdx;
          }
          out.push({
            type: "raw",
            value:
              `<figure class="grove-figure grove-mermaid-figure" data-block-id="${blockId}" data-block-kind="mermaid-diagram" data-block-order="${orderStr}" data-read-seconds="${blockReadSecondsAttr(figCounts)}">` +
              `<div class="grove-mermaid-stage">${sanitizedSvg}</div>` +
              captionHtml +
              `</figure>`,
          } as unknown as ElementContent);
        } else {
          let nonBlankLines = 0;
          for (const line of normalizedCode.split("\n")) {
            if (line.trim().length > 0) nonBlankLines += 1;
          }
          totalCounts.codeNonBlankLines += nonBlankLines;
          currentRefSection.counts.codeNonBlankLines += nonBlankLines;
          const codeCounts = createMutableCounts();
          codeCounts.codeNonBlankLines = nonBlankLines;

          const highlighted = highlightCodeToHast(normalizedCode, codeLang);
          const blockId = pushBlock("code", normalizedCode, collapsed);
          const preClasses = highlighted.highlighted
            ? ["grove-code-block", "shiki", "grove-vars"]
            : ["grove-code-block"];
          out.push({
            type: "element",
            tagName: "div",
            properties: {
              className: ["grove-code-wrap"],
              "data-grove-lang": highlighted.resolvedLang,
            },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: {
                  className: ["grove-code-toolbar"],
                  "data-grove-ignore": "true",
                },
                children: [
                  {
                    type: "element",
                    tagName: "span",
                    properties: { className: ["grove-code-lang"] },
                    children: [
                      { type: "text", value: highlighted.resolvedLang },
                    ],
                  },
                  {
                    type: "element",
                    tagName: "button",
                    properties: {
                      type: "button",
                      className: ["grove-copy-btn"],
                      "data-grove-copy-kind": "code",
                      "data-grove-copy-source": normalizedCode,
                      "aria-label": "Copy code",
                    },
                    children: [{ type: "text", value: "Copy" }],
                  },
                ],
              },
              {
                type: "element",
                tagName: "pre",
                properties: {
                  className: preClasses,
                  "data-block-id": blockId,
                  "data-block-kind": "code",
                  "data-block-order": String(blockOrder - 1),
                  "data-grove-lang": highlighted.resolvedLang,
                  "data-read-seconds": blockReadSecondsAttr(codeCounts),
                },
                children: [highlighted.codeElement],
              },
            ],
          });
        }
        continue;
      }

      // Disclosures (<details><summary>...</summary>...</details>).
      if (child.tagName === "details") {
        const summaryIdx = child.children.findIndex(
          (c) => isElement(c) && c.tagName === "summary",
        );
        const summaryEl =
          summaryIdx >= 0 ? (child.children[summaryIdx] as Element) : undefined;
        const inner = child.children.filter((_, idx) => idx !== summaryIdx);
        const rebuilt: ElementContent[] = [];
        if (summaryEl) {
          summaryItems.add(normalizeTermKey(nodeText(summaryEl)));
          const sumCounts = createMutableCounts();
          const prevBlockCounts = activeBlockCounts;
          activeBlockCounts = sumCounts;
          const sumNode = transformInlineAndMath(
            summaryEl,
            ctx.language,
            true,
          ) as Element;
          activeBlockCounts = prevBlockCounts;
          sumNode.properties = {
            ...(sumNode.properties ?? {}),
            "data-read-seconds": blockReadSecondsAttr(sumCounts),
          };
          rebuilt.push(sumNode);
        }
        rebuilt.push(...processContainerChildren(inner, true));
        out.push({
          type: "element",
          tagName: "details",
          properties: {
            ...(child.properties ?? {}),
            className: ["grove-disclosure"],
          },
          children: rebuilt,
        });
        continue;
      }

      // Definition lists (<dl><dt>...</dt><dd>...</dd></dl>).
      if (child.tagName === "dl") {
        child.children = child.children.map((dlChild) => {
          if (isElement(dlChild) && dlChild.tagName === "dt") {
            dtTerms.add(normalizeTermKey(nodeText(dlChild)));
          }
          return transformInlineAndMath(dlChild, ctx.language, true);
        });
        out.push(child);
        continue;
      }

      // Blockquotes and callouts (> [!Opinion], > [!NOTE], etc.).
      if (child.tagName === "blockquote") {
        const firstP = child.children.find(
          (c): c is Element => isElement(c) && c.tagName === "p",
        );
        let calloutKind: string | undefined;
        if (firstP) {
          const txt = nodeText(firstP).trim();
          const m =
            /^\[!(Opinion|Hypothesis|Unverified|Controversial|Outdated|Historical|NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(
              txt,
            );
          if (m && m[1]) {
            calloutKind = m[1];
            const firstText = firstP.children[0];
            if (firstText && isText(firstText)) {
              firstText.value = firstText.value.replace(m[0], "");
            }
          }
        }
        const innerChildren = processContainerChildren(
          child.children,
          collapsed,
        );
        if (calloutKind) {
          out.push({
            type: "element",
            tagName: "div",
            properties: {
              className: ["grove-callout"],
              "data-grove-callout": calloutKind,
              role: "note",
            },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: {
                  className: ["grove-callout-label"],
                  "data-grove-ignore": "true",
                },
                children: [{ type: "text", value: calloutKind }],
              },
              ...innerChildren,
            ],
          });
        } else {
          out.push({
            type: "element",
            tagName: "blockquote",
            properties: { className: ["grove-quote"] },
            children: innerChildren,
          });
        }
        continue;
      }

      // Tables wrapped in horizontally scrollable container.
      if (child.tagName === "table") {
        const tableCounts = createMutableCounts();
        const prevBlockCounts = activeBlockCounts;
        activeBlockCounts = tableCounts;
        const tableTransformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
        activeBlockCounts = prevBlockCounts;
        const map = extractBlockTextMap(
          hastToCoordinateNode(tableTransformed),
          "table-cell",
        );
        const blockId = pushBlock("table-cell", map.canonicalText, collapsed);
        out.push({
          type: "element",
          tagName: "div",
          properties: {
            className: ["grove-table-scroll"],
            "data-block-id": blockId,
            "data-block-kind": "table-cell",
            "data-block-order": String(blockOrder - 1),
            "data-read-seconds": blockReadSecondsAttr(tableCounts),
          },
          children: [tableTransformed],
        });
        continue;
      }

      // Lists: count all nested <li> entries inside the current peer group heading
      // so nesting cannot conceal excess Index/Glossary/FAQ entries (D37).
      if (child.tagName === "ul" || child.tagName === "ol") {
        const listCount = countAllListItems(child);
        indexGroupCounts.set(
          currentIndexHeading,
          (indexGroupCounts.get(currentIndexHeading) ?? 0) + listCount,
        );
        child.children = child.children.map((li) => {
          if (!isElement(li) || li.tagName !== "li") return li;
          const rawLiText = nodeText(li).split("\n")[0] ?? "";
          if (rawLiText.trim())
            topLevelListItems.add(normalizeTermKey(rawLiText));
          const liCounts = createMutableCounts();
          const prevBlockCounts = activeBlockCounts;
          activeBlockCounts = liCounts;
          const transformed = transformInlineAndMath(
            li,
            ctx.language,
            true,
          ) as Element;
          activeBlockCounts = prevBlockCounts;
          const map = extractBlockTextMap(
            hastToCoordinateNode(transformed),
            "paragraph",
          );
          if (map.canonicalText.length > 0) {
            const blockId = pushBlock(
              "paragraph",
              map.canonicalText,
              collapsed,
            );
            transformed.properties = {
              ...(transformed.properties ?? {}),
              "data-block-id": blockId,
              "data-block-kind": "paragraph",
              "data-block-order": String(blockOrder - 1),
              "data-read-seconds": blockReadSecondsAttr(liCounts),
            };
          }
          return transformed;
        });
        out.push(child);
        continue;
      }

      // Regular paragraph blocks.
      if (child.tagName === "p") {
        const paraCounts = createMutableCounts();
        const prevBlockCounts = activeBlockCounts;
        activeBlockCounts = paraCounts;
        const transformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
        activeBlockCounts = prevBlockCounts;
        const map = extractBlockTextMap(
          hastToCoordinateNode(transformed),
          collapsed ? "disclosure" : "paragraph",
        );
        if (map.canonicalText.length > 0) {
          const kind: BlockKind = collapsed ? "disclosure" : "paragraph";
          const blockId = pushBlock(kind, map.canonicalText, collapsed);
          transformed.properties = {
            ...(transformed.properties ?? {}),
            "data-block-id": blockId,
            "data-block-kind": kind,
            "data-block-order": String(blockOrder - 1),
            "data-read-seconds": blockReadSecondsAttr(paraCounts),
          };
        }
        out.push(transformed);
        continue;
      }

      out.push(transformInlineAndMath(child, ctx.language, true));
    }

    return out;
  }

  hast.children = processContainerChildren(
    hast.children.filter((c): c is ElementContent => c.type !== "doctype"),
    false,
  );

  // Enforce exact-1 match for every `frontmatter.complexFigures` entry (F02).
  for (const [entry, count] of complexMatchCounts) {
    if (count !== 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.AMBIGUOUS_COMPLEX_FIGURE,
        `complexFigures entry '${entry}' in ${ctx.sourceRelativePath} matched ${String(count)} figures (must match exactly 1 local image path or Mermaid caption)`,
        { field: "complexFigures" },
      );
    }
  }

  const footnotes: FootnoteEntry[] = [];
  const footnoteVersionEntries: FootnoteVersionEntry[] = [];
  for (const fnId of usedFootnoteOrder) {
    const rawText = footnoteDefs.get(fnId) ?? "";
    // Footnotes count once in document total (not attributed to the final ## section).
    const fnCounts = createMutableCounts();
    const prevBlockCounts: ReturnType<typeof createMutableCounts> | null =
      activeBlockCounts;
    activeBlockCounts = fnCounts;
    addProse(ctx.language, rawText, false);
    activeBlockCounts = prevBlockCounts;
    const fnBlockId = pushBlock("footnote", rawText, false);
    const fnHtml = `<li id="fn-${encodeURIComponent(fnId)}" data-block-id="${fnBlockId}" data-block-kind="footnote" data-read-seconds="${blockReadSecondsAttr(fnCounts)}">${escapeHtml(rawText)} <a href="#fnref-${encodeURIComponent(fnId)}-1" data-grove-ignore="true" aria-label="Return to reference">↩</a></li>`;
    footnotes.push({
      id: fnId,
      label: fnId,
      text: rawText,
      html: fnHtml,
    });
    footnoteVersionEntries.push({ id: fnId, text: rawText });
  }

  let html = unified()
    .use(rehypeStringify, { allowDangerousHtml: true })
    .stringify(hast);
  if (footnotes.length > 0) {
    html += `\n<section class="grove-footnotes" aria-label="Footnotes"><hr /><ol>${footnotes.map((fn) => fn.html).join("")}</ol></section>`;
  }

  const readSeconds = isUncalibratedLanguage
    ? 0
    : calculateReadingSeconds(
        totalCounts as ReadingUnitCounts,
        ctx.readingParameters,
      );

  const referenceSections: ReferenceSectionTiming[] =
    refSectionAccumulators.map((acc) => ({
      label: acc.label,
      seconds: isUncalibratedLanguage
        ? 0
        : calculateReadingSeconds(acc.counts, ctx.readingParameters),
    }));

  const indexGroupEntryCounts: IndexGroupCount[] = [
    ...indexGroupCounts.entries(),
  ].map(([heading, count]) => ({ heading, count }));

  const glossaryEntryCount =
    dtTerms.size > 0
      ? dtTerms.size
      : h3Terms.size > 0
        ? h3Terms.size
        : h2Terms.size > 0
          ? h2Terms.size
          : topLevelListItems.size;

  const faqEntryCount =
    h3Terms.size > 0
      ? h3Terms.size
      : h2Terms.size > 0
        ? h2Terms.size
        : summaryItems.size > 0
          ? summaryItems.size
          : topLevelListItems.size;

  const canonicalBodyText = canonicalBlocks.map((b) => b.text).join("\n");

  return {
    html,
    headings,
    footnotes,
    canonicalBlocks,
    blockMapEntries,
    headingVersionEntries,
    footnoteVersionEntries,
    codeBlockEntries,
    mathBlockEntries,
    linkRefs,
    assetRefs,
    readSeconds,
    isUncalibratedLanguage,
    canonicalBodyText,
    ordinaryFigures: totalCounts.ordinaryFigures,
    complexFigureCount: totalCounts.complexFigures,
    codeNonBlankLines: totalCounts.codeNonBlankLines,
    displayMathCount: totalCounts.displayMathCount,
    indexGroupEntryCounts,
    referenceSections,
    glossaryEntryCount,
    faqEntryCount,
  };
}
