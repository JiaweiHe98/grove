import type { Element, ElementContent, Root } from "hast";
import { renderMermaidSVG } from "beautiful-mermaid";
import katex from "katex";
import {
  createCssVariablesTheme,
  createHighlighterCoreSync,
  type HighlighterCore,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import bashLang from "shiki/langs/bash.mjs";
import cLang from "shiki/langs/c.mjs";
import cppLang from "shiki/langs/cpp.mjs";
import cssLang from "shiki/langs/css.mjs";
import diffLang from "shiki/langs/diff.mjs";
import goLang from "shiki/langs/go.mjs";
import htmlLang from "shiki/langs/html.mjs";
import javaLang from "shiki/langs/java.mjs";
import javascriptLang from "shiki/langs/javascript.mjs";
import jsonLang from "shiki/langs/json.mjs";
import jsxLang from "shiki/langs/jsx.mjs";
import markdownLang from "shiki/langs/markdown.mjs";
import pythonLang from "shiki/langs/python.mjs";
import rustLang from "shiki/langs/rust.mjs";
import shellscriptLang from "shiki/langs/shellscript.mjs";
import sqlLang from "shiki/langs/sql.mjs";
import tomlLang from "shiki/langs/toml.mjs";
import tsxLang from "shiki/langs/tsx.mjs";
import typescriptLang from "shiki/langs/typescript.mjs";
import yamlLang from "shiki/langs/yaml.mjs";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";
import { sanitizeSvg } from "./svg-sanitize.js";

const GROVE_SHIKI_THEME = "grove-vars";

const LANG_ALIASES: Readonly<Record<string, string>> = {
  ts: "typescript",
  typescript: "typescript",
  tsx: "tsx",
  js: "javascript",
  javascript: "javascript",
  jsx: "jsx",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  bash: "bash",
  sh: "shellscript",
  shell: "shellscript",
  shellscript: "shellscript",
  zsh: "shellscript",
  py: "python",
  python: "python",
  rs: "rust",
  rust: "rust",
  go: "go",
  golang: "go",
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  java: "java",
  html: "html",
  htm: "html",
  css: "css",
  sql: "sql",
  md: "markdown",
  markdown: "markdown",
  diff: "diff",
  patch: "diff",
  toml: "toml",
};

let cachedHighlighter: HighlighterCore | null = null;

function getHighlighter(): HighlighterCore {
  if (cachedHighlighter) return cachedHighlighter;
  const cssVarsTheme = createCssVariablesTheme({
    name: GROVE_SHIKI_THEME,
    variablePrefix: "--grove-shiki-",
    variableDefaults: {},
    fontStyle: true,
  });
  cachedHighlighter = createHighlighterCoreSync({
    themes: [cssVarsTheme],
    langs: [
      typescriptLang,
      tsxLang,
      javascriptLang,
      jsxLang,
      jsonLang,
      yamlLang,
      bashLang,
      shellscriptLang,
      pythonLang,
      rustLang,
      goLang,
      cLang,
      cppLang,
      javaLang,
      htmlLang,
      cssLang,
      sqlLang,
      markdownLang,
      diffLang,
      tomlLang,
    ],
    engine: createJavaScriptRegexEngine(),
  });
  return cachedHighlighter;
}

/**
 * Highlights a fenced code block synchronously into a hast `<code>` element
 * using CSS variables calibrated in `reader/styles/tokens.css` for >=4.5:1
 * contrast in both light and dark themes. Unknown languages fall back cleanly
 * to plain escaped code.
 */
export function highlightCodeToHast(
  code: string,
  rawLang: string,
): {
  readonly codeElement: Element;
  readonly highlighted: boolean;
  readonly resolvedLang: string;
} {
  const normalized = rawLang.trim().toLowerCase();
  const mapped = LANG_ALIASES[normalized];
  if (!mapped) {
    return {
      codeElement: {
        type: "element",
        tagName: "code",
        properties: normalized ? { className: [`language-${normalized}`] } : {},
        children: [{ type: "text", value: code }],
      },
      highlighted: false,
      resolvedLang: normalized || "text",
    };
  }

  try {
    const highlighter = getHighlighter();
    const hastRoot = highlighter.codeToHast(code, {
      lang: mapped,
      theme: GROVE_SHIKI_THEME,
    }) as Root;
    const pre = hastRoot.children.find(
      (c): c is Element => c.type === "element" && c.tagName === "pre",
    );
    const codeEl = pre?.children.find(
      (c): c is Element => c.type === "element" && c.tagName === "code",
    );
    if (codeEl) {
      codeEl.properties = {
        ...(codeEl.properties ?? {}),
        className: [`language-${normalized}`],
      };
      // Insert real LF text nodes between `.line` spans so `pre.textContent`
      // preserves original line breaks verbatim for copy/coordinates.
      const lineSpans = codeEl.children.filter(
        (c): c is Element => c.type === "element",
      );
      if (lineSpans.length > 1) {
        const withNewlines: ElementContent[] = [];
        for (let i = 0; i < lineSpans.length; i++) {
          withNewlines.push(lineSpans[i]!);
          if (i < lineSpans.length - 1) {
            withNewlines.push({ type: "text", value: "\n" });
          }
        }
        codeEl.children = withNewlines;
      }
      return {
        codeElement: codeEl,
        highlighted: true,
        resolvedLang: normalized,
      };
    }
  } catch {
    // Fall back to plain code without throwing for non-fatal grammar edge cases.
  }

  return {
    codeElement: {
      type: "element",
      tagName: "code",
      properties: { className: [`language-${normalized}`] },
      children: [{ type: "text", value: code }],
    },
    highlighted: false,
    resolvedLang: normalized,
  };
}

const KATEX_ALLOWED_TAGS = new Set([
  "span",
  "math",
  "semantics",
  "mrow",
  "mi",
  "mo",
  "mn",
  "ms",
  "mtext",
  "mspace",
  "mfrac",
  "msqrt",
  "mroot",
  "msub",
  "msup",
  "msubsup",
  "munder",
  "mover",
  "munderover",
  "mtable",
  "mtr",
  "mtd",
  "mpadded",
  "mphantom",
  "mstyle",
  "menclose",
  "annotation",
  "svg",
  "path",
  "line",
  "rect",
  "g",
]);

const KATEX_ALLOWED_ATTRS = new Set([
  "class",
  "style",
  "aria-hidden",
  "data-grove-ignore",
  "xmlns",
  "display",
  "encoding",
  "mathvariant",
  "stretchy",
  "fence",
  "separator",
  "lspace",
  "rspace",
  "accent",
  "accentunder",
  "columnalign",
  "rowalign",
  "columnspacing",
  "rowspacing",
  "displaystyle",
  "scriptlevel",
  "depth",
  "height",
  "width",
  "viewbox",
  "preserveaspectratio",
  "d",
  "fill",
  "stroke",
  "stroke-width",
  "x1",
  "y1",
  "x2",
  "y2",
  "x",
  "y",
  "rx",
  "ry",
  "transform",
  "id",
  "rowspan",
  "colspan",
  "linethickness",
  "form",
  "minsize",
  "maxsize",
  "symmetric",
  "movablelimits",
  "largeop",
  "voffset",
]);

function sanitizeKatexStyle(rawStyle: string): string {
  const lower = rawStyle.toLowerCase();
  if (
    lower.includes("url(") ||
    lower.includes("expression(") ||
    lower.includes("javascript:") ||
    lower.includes("vbscript:") ||
    lower.includes("@import")
  ) {
    return "";
  }
  return rawStyle.trim();
}

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function sanitizeKatexHtml(rawHtml: string): string {
  const out: string[] = [];
  const tokenRe =
    /<\/([A-Za-z][A-Za-z0-9:-]*)\s*>|<([A-Za-z][A-Za-z0-9:-]*)([\s\S]*?)(\/?)>/g;
  let cursor = 0;
  let dropDepth = 0;
  let dropTag = "";
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(rawHtml)) !== null) {
    const textChunk = rawHtml.slice(cursor, m.index);
    cursor = m.index + m[0].length;
    if (dropDepth === 0 && textChunk.length > 0) {
      out.push(textChunk);
    }

    if (m[1] !== undefined) {
      const tagLower = m[1].toLowerCase();
      if (dropDepth > 0) {
        if (tagLower === dropTag) {
          dropDepth -= 1;
          if (dropDepth === 0) dropTag = "";
        }
        continue;
      }
      if (KATEX_ALLOWED_TAGS.has(tagLower)) {
        out.push(`</${tagLower}>`);
      }
      continue;
    }

    const tagLower = (m[2] ?? "").toLowerCase();
    const attrRaw = m[3] ?? "";
    const selfClosing = m[4] === "/";
    if (dropDepth > 0) {
      if (!selfClosing && tagLower === dropTag) dropDepth += 1;
      continue;
    }
    if (!KATEX_ALLOWED_TAGS.has(tagLower)) {
      if (!selfClosing) {
        dropDepth = 1;
        dropTag = tagLower;
      }
      continue;
    }

    const safeAttrs: string[] = [];
    let isMathmlSpan = false;
    let hasIgnoreAttr = false;

    const attrRe =
      /([A-Za-z][A-Za-z0-9:_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrRaw)) !== null) {
      const name = am[1] ?? "";
      const lower = name.toLowerCase();
      if (lower.startsWith("on") || !KATEX_ALLOWED_ATTRS.has(lower)) continue;
      const val = am[2] ?? am[3] ?? am[4] ?? "";
      if (lower === "style") {
        const clean = sanitizeKatexStyle(val);
        if (clean) safeAttrs.push(`style="${escapeAttr(clean)}"`);
        continue;
      }
      if (
        lower === "class" &&
        (val.split(/\s+/).includes("katex-mathml") ||
          val.split(/\s+/).includes("katex-html"))
      ) {
        isMathmlSpan = true;
      }
      if (lower === "data-grove-ignore") {
        hasIgnoreAttr = true;
      }
      const canonical =
        lower === "viewbox"
          ? "viewBox"
          : lower === "preserveaspectratio"
            ? "preserveAspectRatio"
            : name;
      safeAttrs.push(`${canonical}="${escapeAttr(val)}"`);
    }

    // Mark KaTeX assistive MathML output so D30 Unicode coordinate extraction
    // suffers zero offset skew.
    if (isMathmlSpan && !hasIgnoreAttr) {
      safeAttrs.push('data-grove-ignore="true"');
    }

    const attrStr = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
    out.push(
      selfClosing ? `<${tagLower}${attrStr} />` : `<${tagLower}${attrStr}>`,
    );
  }

  if (dropDepth === 0 && cursor < rawHtml.length) {
    out.push(rawHtml.slice(cursor));
  }
  return out.join("");
}

/**
 * Renders inline or display LaTeX via KaTeX at build time, marks `.katex-mathml`
 * with `data-grove-ignore="true"`, and strictly sanitizes attributes/styles.
 * Throws `GroveError(INVALID_MATH)` on empty or invalid LaTeX.
 */
export function renderKatexMath(
  tex: string,
  displayMode: boolean,
  sourcePath: string,
): string {
  const trimmed = tex.trim();
  if (trimmed.length === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MATH,
      `Empty ${displayMode ? "display" : "inline"} math expression in ${sourcePath}`,
      { field: "math" },
    );
  }
  let rawHtml: string;
  try {
    rawHtml = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: "warn",
      output: "htmlAndMathml",
      trust: false,
    });
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MATH,
      `Invalid LaTeX in ${sourcePath}: ${err instanceof Error ? err.message : "parse error"}`,
      { field: "math", cause: err },
    );
  }
  return sanitizeKatexHtml(rawHtml);
}

const DANGLING_MERMAID_EDGE_RE =
  /^\s*(?:[^\s#%]+\s+)?(?:-->|==>|-.->|---?)\s*$/;

/**
 * Renders a Mermaid diagram block at build time via `beautiful-mermaid`, strips
 * external font imports, scopes embedded styles to `.grove-mermaid-svg`, and
 * runs the strict SVG allowlist sanitizer.
 */
export function renderMermaidDiagram(
  source: string,
  sourcePath: string,
  ariaLabel?: string,
): string {
  const trimmed = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  if (trimmed.length === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MERMAID,
      `Empty Mermaid diagram in ${sourcePath}`,
      { field: "mermaid" },
    );
  }

  const lines = trimmed
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("%%"));
  const header = lines[0] ?? "";
  const isGraphLike = /^(graph|flowchart|stateDiagram)/i.test(header);
  if (isGraphLike) {
    for (const line of lines.slice(1)) {
      if (DANGLING_MERMAID_EDGE_RE.test(line)) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_MERMAID,
          `Incomplete Mermaid edge syntax in ${sourcePath}`,
          { field: "mermaid" },
        );
      }
    }
  }

  let rawSvg: string;
  try {
    rawSvg = renderMermaidSVG(trimmed, {
      bg: "var(--grove-side)",
      fg: "var(--grove-text)",
      line: "var(--grove-muted)",
      accent: "var(--grove-accent-text)",
      muted: "var(--grove-muted)",
      surface: "var(--grove-surface)",
      border: "var(--grove-border)",
      font: "system-ui",
      transparent: true,
    });
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MERMAID,
      `Invalid Mermaid diagram in ${sourcePath}: ${err instanceof Error ? err.message : "render error"}`,
      { field: "mermaid", cause: err },
    );
  }

  if (
    !/<svg\b/i.test(rawSvg) ||
    /viewBox\s*=\s*["']0\s+0\s+0\s+0["']/i.test(rawSvg) ||
    /\bwidth\s*=\s*["']0["']/i.test(rawSvg) ||
    /\bheight\s*=\s*["']0["']/i.test(rawSvg)
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_MERMAID,
      `Mermaid diagram produced empty output in ${sourcePath}`,
      { field: "mermaid" },
    );
  }

  return sanitizeSvg(rawSvg, {
    scopeClass: "grove-mermaid-svg",
    ariaLabel: ariaLabel?.trim() || "Mermaid diagram",
    replaceExternalFonts: true,
    sourcePath,
  });
}
