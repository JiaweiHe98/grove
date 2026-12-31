import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";

const ALLOWED_SVG_TAGS = new Set([
  "svg",
  "g",
  "defs",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "marker",
  "clippath",
  "lineargradient",
  "radialgradient",
  "stop",
  "pattern",
  "mask",
  "symbol",
  "use",
  "style",
]);

const FORBIDDEN_SVG_TAGS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "embed",
  "object",
  "audio",
  "video",
  "canvas",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "link",
  "meta",
  "base",
  "a",
  "image",
  "feimage",
]);

const ALLOWED_SVG_ATTRS = new Set([
  "xmlns",
  "xmlns:xlink",
  "viewbox",
  "preserveaspectratio",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "dx",
  "dy",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "fill-rule",
  "clip-rule",
  "clip-path",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-miterlimit",
  "opacity",
  "transform",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "text-decoration",
  "id",
  "class",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-hidden",
  "style",
  "marker-start",
  "marker-mid",
  "marker-end",
  "markerwidth",
  "markerheight",
  "markerunits",
  "refx",
  "refy",
  "orient",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientunits",
  "gradienttransform",
  "spreadmethod",
  "fx",
  "fy",
  "patternunits",
  "patterntransform",
  "maskunits",
  "maskcontentunits",
  "href",
  "xlink:href",
  "version",
  "focusable",
]);

const URL_ATTRS = new Set(["href", "xlink:href"]);
const PAINT_REF_ATTRS = new Set([
  "fill",
  "stroke",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "mask",
  "filter",
]);

const SYSTEM_SANS_STACK =
  'var(--grove-font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)';

export interface SanitizeSvgOptions {
  readonly scopeClass?: string;
  readonly ariaLabel?: string;
  readonly replaceExternalFonts?: boolean;
  readonly sourcePath?: string;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);?/g, (_m, hex) => {
      const code = Number.parseInt(String(hex), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);?/g, (_m, dec) => {
      const code = Number.parseInt(String(dec), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function hasUnsafeUrlScheme(rawValue: string): boolean {
  let decoded = "";
  for (const ch of decodeXmlEntities(rawValue)) {
    const code = ch.charCodeAt(0);
    if (code <= 0x20) continue;
    decoded += ch.toLowerCase();
  }
  return (
    decoded.startsWith("javascript:") ||
    decoded.startsWith("vbscript:") ||
    decoded.startsWith("data:") ||
    decoded.startsWith("http:") ||
    decoded.startsWith("https:") ||
    decoded.startsWith("//")
  );
}

function isSafeFragmentUrl(rawValue: string): boolean {
  const trimmed = decodeXmlEntities(rawValue).trim();
  return /^#[A-Za-z0-9_.:-]+$/.test(trimmed);
}

function decodeCssEscapes(css: string): string {
  // Strip CSS comments first so they cannot split tokens like `u/**/rl(` or `@im/**/port`.
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  // CSS ignores backslash followed by a newline inside tokens/strings.
  const withoutLineCont = withoutComments.replace(/\\(?:\r\n|[\n\r\f])/g, "");
  // Decode CSS hex escapes (\XXXXXX[ws]?) and single-character escapes (\c).
  return withoutLineCont
    .replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
        return "\uFFFD";
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\n\r\f0-9a-fA-F])/g, "$1");
}

function stripStyleBreakout(css: string): string {
  let out = css;
  // Loop until fixed point so nested sequences like `</st</style>yle>` cannot reassemble.
  while (/<\s*\/\s*style/i.test(out)) {
    out = out.replace(/<\s*\/\s*style(?:\b[^>]*)?>?/gi, "");
  }
  // Neutralize any remaining `<` so decoded entities can never introduce tags inside `<style>`.
  return out.replaceAll("<", "\\3c ");
}

function hasForbiddenCssConstruct(normalizedCss: string): boolean {
  if (
    /@import\b/i.test(normalizedCss) ||
    /expression\s*\(/i.test(normalizedCss) ||
    /javascript\s*:/i.test(normalizedCss) ||
    /vbscript\s*:/i.test(normalizedCss) ||
    /behavior\s*:/i.test(normalizedCss) ||
    /-moz-binding\s*:/i.test(normalizedCss)
  ) {
    return true;
  }
  for (const urlMatch of normalizedCss.matchAll(/url\s*\(([^)]*)\)/gi)) {
    const inner = String(urlMatch[1])
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) {
      return true;
    }
  }
  return false;
}

function sanitizeStyleCssValue(rawCss: string): string {
  const normalized = decodeCssEscapes(decodeXmlEntities(rawCss));
  if (hasForbiddenCssConstruct(normalized)) {
    return "";
  }
  return normalized.trim();
}

function splitTopLevelSelectors(selectorList: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i]!;
    if (quote) {
      if (ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      if (bracketDepth > 0) bracketDepth--;
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selectorList.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selectorList.slice(start));
  return parts;
}

function scopeSingleSelector(selector: string, scopeClass: string): string {
  const trimmed = selector.trim();
  if (!trimmed) return "";
  const cls = `.${scopeClass}`;
  if (
    trimmed === cls ||
    (trimmed.startsWith(cls) && /^[\s.#:[>+~]/.test(trimmed[cls.length] ?? ""))
  ) {
    return trimmed;
  }
  if (/^svg(?=$|[\s.#:[>+~])/i.test(trimmed)) {
    return `${cls}${trimmed.slice(3)}`;
  }
  return `${cls} ${trimmed}`;
}

const CONDITIONAL_GROUP_AT_RULES = new Set([
  "media",
  "supports",
  "layer",
  "container",
  "document",
]);

function scopeCssRules(css: string, scopeClass: string): string {
  let out = "";
  let i = 0;
  const len = css.length;
  let preludeStart = 0;
  let quote: string | null = null;

  while (i < len) {
    const ch = css[i]!;
    if (quote) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === ";") {
      // Standalone at-rule (e.g. @namespace ...;) — pass through as-is.
      out += css.slice(preludeStart, i + 1);
      i++;
      preludeStart = i;
      continue;
    }
    if (ch === "{") {
      const prelude = css.slice(preludeStart, i);
      const blockStart = i + 1;
      let depth = 1;
      let j = blockStart;
      let innerQuote: string | null = null;
      while (j < len && depth > 0) {
        const c = css[j]!;
        if (innerQuote) {
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === innerQuote) innerQuote = null;
          j++;
          continue;
        }
        if (c === '"' || c === "'") {
          innerQuote = c;
        } else if (c === "{") {
          depth++;
        } else if (c === "}") {
          depth--;
          if (depth === 0) break;
        }
        j++;
      }
      const blockBody = css.slice(blockStart, j);
      const trimmedPrelude = prelude.trim();
      if (trimmedPrelude.startsWith("@")) {
        const atMatch = /^@([a-z-]+)/i.exec(trimmedPrelude);
        const atName = (atMatch?.[1] ?? "").toLowerCase();
        if (CONDITIONAL_GROUP_AT_RULES.has(atName)) {
          out += `${trimmedPrelude} {${scopeCssRules(blockBody, scopeClass)}}`;
        } else {
          out += `${trimmedPrelude} {${blockBody}}`;
        }
      } else if (trimmedPrelude.length > 0) {
        const scoped = splitTopLevelSelectors(trimmedPrelude)
          .map((sel) => scopeSingleSelector(sel, scopeClass))
          .filter((sel) => sel.length > 0)
          .join(", ");
        if (scoped.length > 0) {
          out += `${scoped} {${blockBody}}`;
        }
      }
      i = j < len ? j + 1 : len;
      preludeStart = i;
      continue;
    }
    i++;
  }

  if (preludeStart < len) {
    const trailing = css.slice(preludeStart).trim();
    if (trailing.length > 0) {
      out += trailing;
    }
  }
  return out;
}

function stripCssAtImport(css: string): string {
  let out = "";
  let i = 0;
  const len = css.length;
  while (i < len) {
    if (css[i] === "@" && /^@import\b/i.test(css.slice(i, i + 8))) {
      let j = i + 7;
      let quote: string | null = null;
      let parenDepth = 0;
      while (j < len) {
        const c = css[j]!;
        if (quote) {
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === "(") {
          parenDepth++;
        } else if (c === ")") {
          if (parenDepth > 0) parenDepth--;
        } else if (c === ";" && parenDepth === 0) {
          j++;
          break;
        }
        j++;
      }
      i = j;
      continue;
    }
    out += css[i]!;
    i++;
  }
  return out;
}

function sanitizeSvgStyleBlock(
  cssText: string,
  options: SanitizeSvgOptions,
): string {
  // Decode XML entities and CSS escapes first so obfuscated rules cannot evade sanitization.
  let out = decodeCssEscapes(decodeXmlEntities(cssText));
  out = stripStyleBreakout(out);
  // Strip all @import rules (e.g. Google Fonts injected by beautiful-mermaid), respecting quotes.
  out = stripCssAtImport(out);
  // Strip IE expression(), javascript:, vbscript:, behavior:, and external url(...).
  out = out.replace(/expression\s*\([^)]*\)/gi, "");
  out = out.replace(/javascript\s*:[^;]*(;|$)/gi, "");
  out = out.replace(/vbscript\s*:[^;]*(;|$)/gi, "");
  out = out.replace(/behavior\s*:[^;]*(;|$)/gi, "");
  out = out.replace(/-moz-binding\s*:[^;]*(;|$)/gi, "");
  out = out.replace(/url\s*\(([^)]*)\)/gi, (full, inner) => {
    const unquoted = String(inner)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (/^#[A-Za-z0-9_.:-]+$/.test(unquoted)) return full;
    return "none";
  });
  if (options.replaceExternalFonts) {
    out = out.replace(
      /font-family\s*:\s*[^;}]+/gi,
      `font-family: ${SYSTEM_SANS_STACK}`,
    );
  }
  // Scope every CSS rule to the inline SVG root class so rules like `body {}` or `* {}` never leak.
  if (options.scopeClass) {
    out = scopeCssRules(out, options.scopeClass);
  }
  // Defense-in-depth: if any forbidden construct survived stripping, drop the style block.
  if (hasForbiddenCssConstruct(decodeCssEscapes(out))) {
    return "";
  }
  return stripStyleBreakout(out)
    .replace(/^\s*\n/gm, "")
    .trim();
}

function parseAttributes(attrText: string): Array<{
  readonly name: string;
  readonly value: string;
}> {
  const attrs: Array<{ name: string; value: string }> = [];
  let i = 0;
  const len = attrText.length;
  while (i < len) {
    while (i < len && /\s/.test(attrText[i]!)) i++;
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrText[i]!)) {
      i++;
    }
    const rawName = attrText.slice(nameStart, i);
    if (!rawName) {
      i++;
      continue;
    }
    while (i < len && /\s/.test(attrText[i]!)) i++;
    let value = "";
    if (attrText[i] === "=") {
      i++;
      while (i < len && /\s/.test(attrText[i]!)) i++;
      if (attrText[i] === '"' || attrText[i] === "'") {
        const quote = attrText[i]!;
        i++;
        const valStart = i;
        while (i < len && attrText[i] !== quote) i++;
        value = attrText.slice(valStart, i);
        if (i < len) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s/>]/.test(attrText[i]!)) i++;
        value = attrText.slice(valStart, i);
      }
    }
    attrs.push({ name: rawName, value });
  }
  return attrs;
}

type SvgToken =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "cdata"; readonly text: string }
  | { readonly kind: "close"; readonly tagName: string }
  | {
      readonly kind: "open";
      readonly tagName: string;
      readonly attrRaw: string;
      readonly selfClosing: boolean;
    };

function isTagNameStart(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z");
}

function isTagNameChar(ch: string): boolean {
  return (
    isTagNameStart(ch) ||
    (ch >= "0" && ch <= "9") ||
    ch === ":" ||
    ch === "." ||
    ch === "_" ||
    ch === "-"
  );
}

/**
 * Quote-aware SVG/XML tokenizer so `>` inside quoted attribute values
 * (e.g. `aria-label="a > b" onload="alert(1)"`) cannot truncate tag parsing early.
 */
function tokenizeSvg(source: string): SvgToken[] {
  const tokens: SvgToken[] = [];
  const len = source.length;
  let i = 0;
  let textStart = 0;

  const flushText = (end: number): void => {
    if (end > textStart) {
      tokens.push({ kind: "text", text: source.slice(textStart, end) });
    }
  };

  while (i < len) {
    if (source[i] !== "<") {
      i++;
      continue;
    }

    // Comment: <!-- ... -->
    if (source.startsWith("<!--", i)) {
      flushText(i);
      const end = source.indexOf("-->", i + 4);
      i = end === -1 ? len : end + 3;
      textStart = i;
      continue;
    }

    // CDATA: <![CDATA[ ... ]]>
    if (source.startsWith("<![CDATA[", i)) {
      flushText(i);
      const end = source.indexOf("]]>", i + 9);
      const dataEnd = end === -1 ? len : end;
      tokens.push({ kind: "cdata", text: source.slice(i + 9, dataEnd) });
      i = end === -1 ? len : end + 3;
      textStart = i;
      continue;
    }

    // Processing instruction: <? ... ?>
    if (source.startsWith("<?", i)) {
      flushText(i);
      const end = source.indexOf("?>", i + 2);
      i = end === -1 ? len : end + 2;
      textStart = i;
      continue;
    }

    // DOCTYPE declaration: <!DOCTYPE ...> (may contain [...] internal subset)
    if (/^<!DOCTYPE\b/i.test(source.slice(i, i + 10))) {
      flushText(i);
      let j = i + 9;
      let bracketDepth = 0;
      let quote: string | null = null;
      while (j < len) {
        const c = source[j]!;
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === "[") {
          bracketDepth++;
        } else if (c === "]") {
          if (bracketDepth > 0) bracketDepth--;
        } else if (c === ">" && bracketDepth === 0) {
          j++;
          break;
        }
        j++;
      }
      i = j;
      textStart = i;
      continue;
    }

    // Closing tag: </tagName ...>
    if (
      source[i + 1] === "/" &&
      i + 2 < len &&
      isTagNameStart(source[i + 2]!)
    ) {
      let j = i + 2;
      while (j < len && isTagNameChar(source[j]!)) j++;
      const tagName = source.slice(i + 2, j);
      let k = j;
      while (k < len && /\s/.test(source[k]!)) k++;
      if (k < len && source[k] === ">") {
        flushText(i);
        tokens.push({ kind: "close", tagName });
        i = k + 1;
        textStart = i;
        continue;
      }
    }

    // Opening or self-closing tag: <tagName ...>
    if (i + 1 < len && isTagNameStart(source[i + 1]!)) {
      let j = i + 1;
      while (j < len && isTagNameChar(source[j]!)) j++;
      const tagName = source.slice(i + 1, j);
      const attrStart = j;
      let quote: string | null = null;
      let foundClose = false;
      while (j < len) {
        const c = source[j]!;
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === ">") {
          foundClose = true;
          break;
        }
        j++;
      }
      if (foundClose) {
        flushText(i);
        let attrEnd = j;
        let selfClosing = false;
        let probe = j - 1;
        while (probe >= attrStart && /\s/.test(source[probe]!)) probe--;
        if (probe >= attrStart && source[probe] === "/") {
          selfClosing = true;
          attrEnd = probe;
        }
        tokens.push({
          kind: "open",
          tagName,
          attrRaw: source.slice(attrStart, attrEnd),
          selfClosing,
        });
        i = j + 1;
        textStart = i;
        continue;
      }
    }

    i++;
  }

  flushText(len);
  return tokens;
}

/**
 * Inspects an SVG source string against the strict element allowlist and checks
 * for forbidden active content, CSS escapes, or external fetches.
 * Returns human-readable violation strings free of raw document payloads.
 */
export function validateSvgSafety(
  rawSvg: string,
  sourcePath: string,
): readonly string[] {
  const violations: string[] = [];
  const tokens = tokenizeSvg(rawSvg);
  const hasSvgRoot = tokens.some(
    (t) => t.kind === "open" && t.tagName.toLowerCase() === "svg",
  );
  if (!hasSvgRoot) {
    violations.push(`Invalid SVG markup in ${sourcePath}: missing <svg> root`);
    return violations;
  }

  let inStyle = false;
  let styleBuf = "";

  for (const token of tokens) {
    if (inStyle) {
      if (token.kind === "close" && token.tagName.toLowerCase() === "style") {
        const css = decodeCssEscapes(decodeXmlEntities(styleBuf));
        if (/<\s*\/\s*style/i.test(decodeXmlEntities(styleBuf))) {
          violations.push(
            `Forbidden </style> breakout inside SVG <style> (${sourcePath})`,
          );
        }
        if (/@import\b/i.test(css)) {
          violations.push(
            `Forbidden @import inside SVG <style> (${sourcePath})`,
          );
        }
        if (
          /expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|-moz-binding\s*:/i.test(
            css,
          )
        ) {
          violations.push(
            `Forbidden executable CSS inside SVG <style> (${sourcePath})`,
          );
        }
        for (const urlMatch of css.matchAll(/url\s*\(([^)]*)\)/gi)) {
          const inner = String(urlMatch[1])
            .trim()
            .replace(/^["']|["']$/g, "");
          if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) {
            violations.push(
              `Forbidden external/unsafe url() in SVG <style> (${sourcePath})`,
            );
          }
        }
        inStyle = false;
        styleBuf = "";
      } else if (token.kind === "text" || token.kind === "cdata") {
        styleBuf += token.text;
      }
      continue;
    }

    if (token.kind !== "open") continue;

    const tagLower = token.tagName.toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(tagLower) || FORBIDDEN_SVG_TAGS.has(tagLower)) {
      violations.push(
        `Forbidden SVG element <${tagLower}> detected in ${sourcePath}`,
      );
      continue;
    }

    if (tagLower === "style" && !token.selfClosing) {
      inStyle = true;
      styleBuf = "";
    }

    const attrs = parseAttributes(token.attrRaw);
    for (const attr of attrs) {
      const attrLower = attr.name.toLowerCase();
      if (attrLower.startsWith("on")) {
        violations.push(
          `Forbidden SVG event handler '${attr.name}' in ${sourcePath}`,
        );
      } else if (
        (URL_ATTRS.has(attrLower) || attrLower === "src") &&
        attr.value.trim().length > 0 &&
        !isSafeFragmentUrl(attr.value)
      ) {
        violations.push(
          `Forbidden external/unsafe SVG reference in '${attr.name}' (${sourcePath})`,
        );
      } else if (PAINT_REF_ATTRS.has(attrLower)) {
        const decoded = decodeCssEscapes(decodeXmlEntities(attr.value)).trim();
        if (/url\s*\(/i.test(decoded)) {
          for (const urlMatch of decoded.matchAll(/url\s*\(([^)]*)\)/gi)) {
            const inner = String(urlMatch[1])
              .trim()
              .replace(/^["']|["']$/g, "");
            if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) {
              violations.push(
                `Forbidden external/unsafe url() in SVG '${attr.name}' (${sourcePath})`,
              );
            }
          }
        }
        if (hasUnsafeUrlScheme(decoded)) {
          violations.push(
            `Forbidden external/unsafe SVG paint reference in '${attr.name}' (${sourcePath})`,
          );
        }
      } else if (attrLower === "style") {
        const normalized = decodeCssEscapes(decodeXmlEntities(attr.value));
        if (
          /@import\b/i.test(normalized) ||
          /expression\s*\(/i.test(normalized) ||
          /javascript\s*:/i.test(normalized) ||
          /vbscript\s*:/i.test(normalized) ||
          /behavior\s*:/i.test(normalized) ||
          /-moz-binding\s*:/i.test(normalized)
        ) {
          violations.push(`Forbidden SVG inline style rule in ${sourcePath}`);
        } else {
          for (const urlMatch of normalized.matchAll(/url\s*\(([^)]*)\)/gi)) {
            const inner = String(urlMatch[1])
              .trim()
              .replace(/^["']|["']$/g, "");
            if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) {
              violations.push(
                `Forbidden external/unsafe url() in SVG style (${sourcePath})`,
              );
            }
          }
        }
      }
    }
  }

  return violations;
}

/**
 * Sanitizes an SVG document against a strict element/attribute allowlist.
 * Removes dangerous elements (with their entire subtree), `on*` handlers,
 * unsafe URL schemes, `@import` rules, and external `url(...)` references.
 */
export function sanitizeSvg(
  rawSvg: string,
  options: SanitizeSvgOptions = {},
): string {
  const sourcePath = options.sourcePath ?? "inline.svg";
  const tokens = tokenizeSvg(rawSvg);
  const hasSvgRoot = tokens.some(
    (t) => t.kind === "open" && t.tagName.toLowerCase() === "svg",
  );
  if (!hasSvgRoot) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Invalid SVG content in ${sourcePath}`,
      { field: "svg" },
    );
  }

  const out: string[] = [];
  let dropDepth = 0;
  let dropTag = "";
  let inStyle = false;
  let styleBuf = "";
  let svgRootSeen = false;

  for (const token of tokens) {
    if (token.kind === "text") {
      if (dropDepth === 0 && token.text.length > 0) {
        if (inStyle) {
          styleBuf += token.text;
        } else if (svgRootSeen) {
          out.push(token.text);
        }
      }
      continue;
    }

    if (token.kind === "cdata") {
      if (dropDepth === 0) {
        if (inStyle) {
          styleBuf += token.text;
        } else if (svgRootSeen) {
          out.push(
            token.text
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;"),
          );
        }
      }
      continue;
    }

    if (token.kind === "close") {
      const tagLower = token.tagName.toLowerCase();
      if (dropDepth > 0) {
        if (tagLower === dropTag) {
          dropDepth -= 1;
          if (dropDepth === 0) dropTag = "";
        }
        continue;
      }
      if (tagLower === "style") {
        if (inStyle) {
          const cleanCss = sanitizeSvgStyleBlock(styleBuf, options);
          styleBuf = "";
          inStyle = false;
          if (cleanCss.length > 0) {
            out.push(`<style>${cleanCss}</style>`);
          }
        }
        continue;
      }
      if (inStyle) {
        // Ignore unexpected closing tags inside <style> rather than echoing them.
        continue;
      }
      if (ALLOWED_SVG_TAGS.has(tagLower) && svgRootSeen) {
        out.push(`</${tagLower}>`);
      }
      continue;
    }

    // Opening / self-closing tag
    const tagLower = token.tagName.toLowerCase();

    if (inStyle) {
      // Ignore unexpected opening tags inside <style> rather than allowing breakout.
      continue;
    }

    if (dropDepth > 0) {
      if (!token.selfClosing && tagLower === dropTag) {
        dropDepth += 1;
      }
      continue;
    }

    if (FORBIDDEN_SVG_TAGS.has(tagLower) || !ALLOWED_SVG_TAGS.has(tagLower)) {
      if (!token.selfClosing) {
        dropDepth = 1;
        dropTag = tagLower;
      }
      continue;
    }

    if (tagLower === "style") {
      if (!token.selfClosing) {
        inStyle = true;
        styleBuf = "";
      }
      continue;
    }

    const attrs = parseAttributes(token.attrRaw);
    const safeAttrs: string[] = [];
    let hasClass = false;
    let hasAriaLabel = false;
    let hasRole = false;

    for (const attr of attrs) {
      const attrLower = attr.name.toLowerCase();
      if (attrLower.startsWith("on")) continue;

      const isAllowedData =
        tagLower === "svg" ||
        attrLower === "data-id" ||
        attrLower === "data-label" ||
        attrLower === "data-shape" ||
        attrLower === "data-from" ||
        attrLower === "data-to" ||
        attrLower === "data-style" ||
        attrLower === "data-arrow-start" ||
        attrLower === "data-arrow-end";

      const isSvgSafeAttr =
        ALLOWED_SVG_ATTRS.has(attrLower) ||
        (isAllowedData && /^data-[a-z0-9-]+$/.test(attrLower));
      if (!isSvgSafeAttr) continue;

      if (URL_ATTRS.has(attrLower)) {
        if (!isSafeFragmentUrl(attr.value)) continue;
        safeAttrs.push(`${attrLower}="${escapeXmlAttr(attr.value.trim())}"`);
        continue;
      }

      if (PAINT_REF_ATTRS.has(attrLower)) {
        const decoded = decodeCssEscapes(decodeXmlEntities(attr.value)).trim();
        if (/url\s*\(/i.test(decoded)) {
          let bad = false;
          for (const um of decoded.matchAll(/url\s*\(([^)]*)\)/gi)) {
            const inner = String(um[1])
              .trim()
              .replace(/^["']|["']$/g, "");
            if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) {
              bad = true;
              break;
            }
          }
          if (bad) continue;
        }
        if (hasUnsafeUrlScheme(decoded)) continue;
      }

      if (attrLower === "style") {
        const cleanStyle = sanitizeStyleCssValue(attr.value);
        if (cleanStyle.length > 0) {
          safeAttrs.push(`style="${escapeXmlAttr(cleanStyle)}"`);
        }
        continue;
      }

      if (tagLower === "svg" && attrLower === "class") {
        hasClass = true;
        const merged = options.scopeClass
          ? [
              ...new Set([
                ...attr.value.split(/\s+/).filter(Boolean),
                options.scopeClass,
              ]),
            ].join(" ")
          : attr.value;
        safeAttrs.push(`class="${escapeXmlAttr(merged)}"`);
        continue;
      }
      if (tagLower === "svg" && attrLower === "aria-label") {
        hasAriaLabel = true;
      }
      if (tagLower === "svg" && attrLower === "role") {
        hasRole = true;
      }

      const canonicalName =
        attrLower === "viewbox"
          ? "viewBox"
          : attrLower === "preserveaspectratio"
            ? "preserveAspectRatio"
            : attrLower === "markerwidth"
              ? "markerWidth"
              : attrLower === "markerheight"
                ? "markerHeight"
                : attrLower === "markerunits"
                  ? "markerUnits"
                  : attrLower === "refx"
                    ? "refX"
                    : attrLower === "refy"
                      ? "refY"
                      : attrLower === "gradientunits"
                        ? "gradientUnits"
                        : attrLower === "gradienttransform"
                          ? "gradientTransform"
                          : attrLower === "spreadmethod"
                            ? "spreadMethod"
                            : attrLower === "patternunits"
                              ? "patternUnits"
                              : attrLower === "patterntransform"
                                ? "patternTransform"
                                : attrLower === "maskunits"
                                  ? "maskUnits"
                                  : attrLower === "maskcontentunits"
                                    ? "maskContentUnits"
                                    : attr.name;

      safeAttrs.push(
        `${canonicalName}="${escapeXmlAttr(decodeXmlEntities(attr.value))}"`,
      );
    }

    if (tagLower === "svg") {
      svgRootSeen = true;
      if (options.scopeClass && !hasClass) {
        safeAttrs.push(`class="${escapeXmlAttr(options.scopeClass)}"`);
      }
      if (options.ariaLabel && !hasAriaLabel) {
        safeAttrs.push(`aria-label="${escapeXmlAttr(options.ariaLabel)}"`);
      }
      if (!hasRole && options.ariaLabel) {
        safeAttrs.push('role="img"');
      }
      if (!safeAttrs.some((a) => a.startsWith("xmlns="))) {
        safeAttrs.unshift('xmlns="http://www.w3.org/2000/svg"');
      }
    }

    const attrStr = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
    out.push(
      token.selfClosing
        ? `<${tagLower}${attrStr} />`
        : `<${tagLower}${attrStr}>`,
    );
  }

  const sanitized = out.join("").trim();
  if (!sanitized.startsWith("<svg")) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Sanitized SVG lost root <svg> element in ${sourcePath}`,
      { field: "svg" },
    );
  }
  return sanitized;
}
