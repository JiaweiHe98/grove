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

export interface ExtractedLinkRef {
  readonly rawHref: string;
  readonly isExternal: boolean;
  readonly isAnchorOnly: boolean;
}

export interface ExtractedAssetRef {
  readonly rawSrc: string;
  readonly alt: string;
  readonly isComplex: boolean;
  readonly blockId: string;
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
  };
  readonly resolveAsset: (rawSrc: string) => {
    readonly src: string;
    readonly width?: number;
    readonly height?: number;
  };
}

const CALIBRATED_LANGS = new Set(["zh", "en", "fr"]);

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

function detectUnsafeRawMarkdown(body: string, sourcePath: string): void {
  if (/<script\b/i.test(body)) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden <script> tag detected in ${sourcePath}`,
      { field: "body" },
    );
  }
  if (/\son[a-z]+\s*=\s*["']?/i.test(body)) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden inline event handler attribute detected in ${sourcePath}`,
      { field: "body" },
    );
  }
  if (/\]\(\s*javascript:/i.test(body)) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Forbidden javascript: link protocol detected in ${sourcePath}`,
      { field: "body" },
    );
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
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
        } else if (ch === fenceChar) {
          inFence = false;
          fenceChar = "";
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
        const key = `GROVEMATHDISP${String(mathCounter++)}TOKEN`;
        mathPlaceholders.set(key, {
          display: true,
          tex: mathBuf.join("\n").trim(),
        });
        outLines.push("", `<div data-grove-math="display">${key}</div>`, "");
      }
      continue;
    }
    if (inDisplayMath) {
      mathBuf.push(line);
      continue;
    }

    // Collect GFM-style footnote definitions `[^id]: text` so we can render
    // clean previewable footnotes with exact back-link IDs.
    const fnDefMatch = /^\[\^([a-zA-Z0-9_-]+)\]:\s*(.*)$/.exec(trimmed);
    if (fnDefMatch && fnDefMatch[1] !== undefined) {
      footnoteDefs.set(fnDefMatch[1], fnDefMatch[2] ?? "");
      continue;
    }

    // Drop duplicate H1 title lines when articles repeat the frontmatter title.
    if (/^#\s+/.test(trimmed)) {
      continue;
    }

    // Replace inline `$...$` outside code spans with safe placeholders.
    const parts = line.split(/(`[^`]*`)/g);
    const rewritten = parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (_m, tex) => {
          const key = `GROVEMATHINL${String(mathCounter++)}TOKEN`;
          mathPlaceholders.set(key, {
            display: false,
            tex: String(tex).trim(),
          });
          return `<span data-grove-math="inline">${key}</span>`;
        });
      })
      .join("");
    outLines.push(rewritten);
  }

  if (inDisplayMath) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Unclosed display math block in ${sourcePath}`,
      { field: "body" },
    );
  }

  // Validate footnote references exist before finishing.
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

function estimateReadingSeconds(input: {
  readonly language: string;
  readonly readingParameters: ReadingParameters;
  readonly proseSegments: readonly {
    readonly lang: string;
    readonly text: string;
  }[];
  readonly codeBlockEntries: readonly CodeBlockVersionEntry[];
  readonly mathBlockEntries: readonly MathBlockVersionEntry[];
  readonly ordinaryFigures: number;
  readonly complexFigures: number;
}): { readonly readSeconds: number; readonly isUncalibratedLanguage: boolean } {
  const primaryBase = baseLanguage(input.language);
  const isUncalibrated = !CALIBRATED_LANGS.has(primaryBase);
  if (isUncalibrated) {
    return { readSeconds: 0, isUncalibratedLanguage: true };
  }

  const p = input.readingParameters;
  let zhChars = 0;
  let enWords = 0;
  let frWords = 0;

  for (const seg of input.proseSegments) {
    const counts = countWordsAndHan(seg.text);
    zhChars += counts.han;
    const segLang = baseLanguage(seg.lang || primaryBase);
    if (segLang === "fr") {
      frWords += counts.nonHanWords;
    } else {
      enWords += counts.nonHanWords;
    }
  }

  let codeNonBlankLines = 0;
  for (const cb of input.codeBlockEntries) {
    if (cb.language.toLowerCase() === "mermaid") continue;
    for (const line of cb.code.split("\n")) {
      if (line.trim().length > 0) codeNonBlankLines += 1;
    }
  }

  const displayMathCount = input.mathBlockEntries.filter(
    (m) => m.display,
  ).length;

  const seconds =
    (zhChars / p.zhCharsPerMin) * 60 +
    (enWords / p.enWordsPerMin) * 60 +
    (frWords / p.frWordsPerMin) * 60 +
    (codeNonBlankLines / p.codeNonBlankLinesPerMin) * 60 +
    displayMathCount * p.displayMathSeconds +
    input.ordinaryFigures * p.ordinaryFigureSeconds +
    input.complexFigures * p.complexFigureSeconds;

  return {
    readSeconds: seconds > 0 ? seconds : 0,
    isUncalibratedLanguage: false,
  };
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
  // Only permit aspect-ratio set by the trusted engine transform.
  const match = /^aspect-ratio:\s*\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/.exec(
    style.trim(),
  );
  return match ? style.trim() : "";
}

/**
 * Renders one Markdown body through a single unified/remark/rehype/sanitize
 * AST pipeline while extracting headings, footnotes, links, assets, reading
 * budgets, and shared Unicode code-point canonical blocks in exact lockstep.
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
  const proseSegments: { readonly lang: string; readonly text: string }[] = [];
  let ordinaryFigures = 0;
  let complexFigures = 0;
  let currentHeadingPath: string[] = [];
  let currentHeadingAnchor = "top";
  let blockOrder = 0;

  const allocateBlockId = (): string => {
    const id = `blk-${String(blockOrder).padStart(4, "0")}`;
    return id;
  };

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

  // Push synthetic title entry into block-map so search/anchors can target top.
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

  // Track footnote references in order of appearance.
  const footnoteRefCounts = new Map<string, number>();
  const usedFootnoteOrder: string[] = [];

  function transformInlineAndMath(
    node: ElementContent,
    activeLang: string,
    collectProse: boolean,
  ): ElementContent {
    if (isText(node)) {
      // Rewrite footnote references `[^id]` into previewable superscript links.
      const re = /\[\^([a-zA-Z0-9_-]+)\]/g;
      if (re.test(node.value)) {
        const parts: ElementContent[] = [];
        let lastIndex = 0;
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(node.value)) !== null) {
          if (m.index > lastIndex) {
            const before = node.value.slice(lastIndex, m.index);
            if (collectProse)
              proseSegments.push({ lang: activeLang, text: before });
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
          if (collectProse)
            proseSegments.push({ lang: activeLang, text: after });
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
        proseSegments.push({ lang: activeLang, text: node.value });
      }
      return node;
    }

    if (!isElement(node)) return node;

    const props = node.properties ?? {};
    const nodeLang =
      typeof props["lang"] === "string" ? props["lang"] : activeLang;

    // Restore inline math token cleanly without counting math as prose words.
    if (node.tagName === "span" && props["dataGroveMath"] === "inline") {
      const key = nodeText(node).trim();
      const entry = mathPlaceholders.get(key);
      if (entry) {
        mathBlockEntries.push({ display: false, tex: entry.tex });
        return {
          type: "element",
          tagName: "span",
          properties: {
            className: ["grove-math-inline"],
            "data-grove-math": "inline",
          },
          children: [{ type: "text", value: entry.tex }],
        };
      }
    }

    // Rewrite links and record outgoing citation targets.
    if (node.tagName === "a" && typeof props["href"] === "string") {
      const rawHref = props["href"];
      const isAnchorOnly = rawHref.startsWith("#");
      const resolved = isAnchorOnly
        ? { href: rawHref, isExternal: false }
        : ctx.resolveHref(rawHref);
      linkRefs.push({
        rawHref,
        isExternal: resolved.isExternal,
        isAnchorOnly,
      });
      node.properties = {
        ...props,
        href: resolved.href,
        ...(resolved.isExternal
          ? { rel: ["noopener", "noreferrer"], target: "_blank" }
          : {}),
      };
    }

    // Sanitize image attributes on any inline images.
    if (node.tagName === "img" && typeof props["style"] === "string") {
      const safeStyle = stripInlineStyleSafety(props["style"]);
      if (safeStyle) node.properties = { ...props, style: safeStyle };
      else delete node.properties["style"];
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

      // Display math block restored from placeholder.
      if (
        child.tagName === "div" &&
        child.properties?.["dataGroveMath"] === "display"
      ) {
        const key = nodeText(child).trim();
        const entry = mathPlaceholders.get(key);
        if (entry) {
          mathBlockEntries.push({ display: true, tex: entry.tex });
          const blockId = pushBlock("display-math", entry.tex, collapsed);
          out.push({
            type: "element",
            tagName: "div",
            properties: {
              className: ["grove-math-display"],
              "data-grove-math": "display",
              "data-block-id": blockId,
              "data-block-kind": "display-math",
              "data-block-order": String(blockOrder - 1),
            },
            children: [
              {
                type: "element",
                tagName: "code",
                properties: { className: ["grove-math-source"] },
                children: [{ type: "text", value: entry.tex }],
              },
            ],
          });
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
        const isComplex = ctx.complexFigures.includes(rawSrc);
        if (isComplex) complexFigures += 1;
        else ordinaryFigures += 1;

        const resolvedAsset = ctx.resolveAsset(rawSrc);
        const figBlockId = pushBlock("figure", alt || rawSrc, collapsed);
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

        // Look ahead for adjacent standalone italic caption paragraph.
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
          proseSegments.push({ lang: ctx.language, text: captionText });
          figureChildren.push({
            type: "element",
            tagName: "figcaption",
            properties: {
              "data-block-id": capBlockId,
              "data-block-kind": "caption",
              "data-block-order": String(blockOrder - 1),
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
            "data-block-order": String(blockOrder - 1),
          },
          children: figureChildren,
        });
        continue;
      }

      // Headings h2..h6.
      if (/^h[2-6]$/.test(child.tagName)) {
        const level = Number(child.tagName[1]);
        const transformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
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
        } else {
          currentHeadingPath = [
            ...currentHeadingPath.slice(0, Math.max(0, level - 2)),
            text,
          ];
        }
        currentHeadingAnchor = anchor;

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
        };
        out.push(transformed);
        continue;
      }

      // Fenced code blocks (distinguish Mermaid diagrams as figures per 02 §8).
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
          ordinaryFigures += 1;
          const blockId = pushBlock(
            "mermaid-diagram",
            normalizedCode,
            collapsed,
          );
          out.push({
            type: "element",
            tagName: "pre",
            properties: {
              className: ["grove-mermaid-source"],
              "data-block-id": blockId,
              "data-block-kind": "mermaid-diagram",
              "data-block-order": String(blockOrder - 1),
              "data-grove-lang": "mermaid",
            },
            children: [
              {
                type: "element",
                tagName: "code",
                properties: { className: ["language-mermaid"] },
                children: [{ type: "text", value: normalizedCode }],
              },
            ],
          });
        } else {
          const blockId = pushBlock("code", normalizedCode, collapsed);
          out.push({
            type: "element",
            tagName: "pre",
            properties: {
              className: ["grove-code-block"],
              "data-block-id": blockId,
              "data-block-kind": "code",
              "data-block-order": String(blockOrder - 1),
              "data-grove-lang": codeLang || "text",
            },
            children: [
              {
                type: "element",
                tagName: "code",
                properties: codeLang
                  ? { className: [`language-${codeLang}`] }
                  : {},
                children: [{ type: "text", value: normalizedCode }],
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
          rebuilt.push(transformInlineAndMath(summaryEl, ctx.language, true));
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
            // Strip marker token from rendered text node while preserving badge.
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

      // Tables: wrap in horizontally scrollable container so narrow viewports never overflow.
      if (child.tagName === "table") {
        const tableTransformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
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
          },
          children: [tableTransformed],
        });
        continue;
      }

      // Lists: process inner items individually for clean coordinate blocks.
      if (child.tagName === "ul" || child.tagName === "ol") {
        child.children = child.children.map((li) => {
          if (!isElement(li) || li.tagName !== "li") return li;
          const transformed = transformInlineAndMath(
            li,
            ctx.language,
            true,
          ) as Element;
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
            };
          }
          return transformed;
        });
        out.push(child);
        continue;
      }

      // Regular paragraph blocks.
      if (child.tagName === "p") {
        const transformed = transformInlineAndMath(
          child,
          ctx.language,
          true,
        ) as Element;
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

  const footnotes: FootnoteEntry[] = [];
  const footnoteVersionEntries: FootnoteVersionEntry[] = [];
  for (const fnId of usedFootnoteOrder) {
    const rawText = footnoteDefs.get(fnId) ?? "";
    proseSegments.push({ lang: ctx.language, text: rawText });
    const fnBlockId = pushBlock("footnote", rawText, false);
    const fnHtml = `<li id="fn-${encodeURIComponent(fnId)}" data-block-id="${fnBlockId}" data-block-kind="footnote">${escapeHtml(rawText)} <a href="#fnref-${encodeURIComponent(fnId)}-1" data-grove-ignore="true" aria-label="Return to reference">↩</a></li>`;
    footnotes.push({
      id: fnId,
      label: fnId,
      text: rawText,
      html: fnHtml,
    });
    footnoteVersionEntries.push({ id: fnId, text: rawText });
  }

  let html = unified().use(rehypeStringify).stringify(hast);
  if (footnotes.length > 0) {
    html += `\n<section class="grove-footnotes" aria-label="Footnotes"><hr /><ol>${footnotes.map((fn) => fn.html).join("")}</ol></section>`;
  }

  const { readSeconds, isUncalibratedLanguage } = estimateReadingSeconds({
    language: ctx.language,
    readingParameters: ctx.readingParameters,
    proseSegments,
    codeBlockEntries,
    mathBlockEntries,
    ordinaryFigures,
    complexFigures,
  });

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
  };
}
