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

function sanitizeStyleCssValue(rawCss: string): string {
  const decoded = decodeXmlEntities(rawCss);
  if (
    /@import\b/i.test(decoded) ||
    /expression\s*\(/i.test(decoded) ||
    /javascript:/i.test(decoded) ||
    /vbscript:/i.test(decoded) ||
    /behavior\s*:/i.test(decoded) ||
    /-moz-binding\s*:/i.test(decoded)
  ) {
    return "";
  }
  // Allow only internal fragment url(#...) references.
  let unsafe = false;
  const cleaned = decoded.replace(/url\s*\(([^)]*)\)/gi, (full, inner) => {
    const unquoted = String(inner)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (/^#[A-Za-z0-9_.:-]+$/.test(unquoted)) return full;
    unsafe = true;
    return "";
  });
  if (unsafe) return "";
  return cleaned.trim();
}

function sanitizeSvgStyleBlock(
  cssText: string,
  options: SanitizeSvgOptions,
): string {
  let out = decodeXmlEntities(cssText);
  // Strip all @import rules (e.g. Google Fonts injected by beautiful-mermaid).
  out = out.replace(/@import\b[^;]*;?/gi, "");
  // Strip IE expression(), javascript:, vbscript:, behavior:, and external url(...).
  out = out.replace(/expression\s*\([^)]*\)/gi, "");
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
  // Scope bare `svg` and `text` selectors so inline SVGs never leak CSS globally.
  if (options.scopeClass) {
    const cls = `.${options.scopeClass}`;
    out = out.replace(/(^|[}\s,])svg(?=\s*\{)/gm, `$1${cls}`);
    out = out.replace(/(^|[}\s,])text(?=\s*\{)/gm, `$1${cls} text`);
  }
  return out
    .replaceAll("</style", "")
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

/**
 * Inspects an SVG source string for forbidden active content or external fetches.
 * Returns human-readable violation strings free of raw document payloads.
 */
export function validateSvgSafety(
  rawSvg: string,
  sourcePath: string,
): readonly string[] {
  const violations: string[] = [];
  if (!/<svg\b/i.test(rawSvg)) {
    violations.push(`Invalid SVG markup in ${sourcePath}: missing <svg> root`);
    return violations;
  }

  // Strip comments before scanning tag structure, while flagging embedded scripts.
  const withoutComments = rawSvg.replace(/<!--[\s\S]*?-->/g, "");
  const tagRe = /<\/?([A-Za-z][A-Za-z0-9:._-]*)([\s\S]*?)(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(withoutComments)) !== null) {
    const isClose = match[0].startsWith("</");
    const tagLower = (match[1] ?? "").toLowerCase();
    if (FORBIDDEN_SVG_TAGS.has(tagLower) && !isClose) {
      violations.push(
        `Forbidden SVG element <${tagLower}> detected in ${sourcePath}`,
      );
      continue;
    }
    if (isClose) continue;
    const attrs = parseAttributes(match[2] ?? "");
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
        const decoded = decodeXmlEntities(attr.value).trim();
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
        const decoded = decodeXmlEntities(attr.value);
        if (
          /@import\b/i.test(decoded) ||
          /expression\s*\(/i.test(decoded) ||
          /javascript:/i.test(decoded) ||
          /vbscript:/i.test(decoded)
        ) {
          violations.push(`Forbidden SVG inline style rule in ${sourcePath}`);
        } else {
          for (const urlMatch of decoded.matchAll(/url\s*\(([^)]*)\)/gi)) {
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

  for (const styleMatch of withoutComments.matchAll(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
  )) {
    const css = decodeXmlEntities(styleMatch[1] ?? "");
    if (/@import\b/i.test(css)) {
      violations.push(`Forbidden @import inside SVG <style> (${sourcePath})`);
    }
    if (/expression\s*\(|javascript:|vbscript:/i.test(css)) {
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
  const withoutProlog = rawSvg
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();

  if (!/<svg\b/i.test(withoutProlog)) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Invalid SVG content in ${sourcePath}`,
      { field: "svg" },
    );
  }

  const out: string[] = [];
  const tokenRe =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z][A-Za-z0-9:._-]*)\s*>|<([A-Za-z][A-Za-z0-9:._-]*)([\s\S]*?)(\/?)>/g;

  let cursor = 0;
  let dropDepth = 0;
  let dropTag = "";
  let inStyle = false;
  let styleBuf = "";
  let svgRootSeen = false;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(withoutProlog)) !== null) {
    const textChunk = withoutProlog.slice(cursor, m.index);
    cursor = m.index + m[0].length;

    if (dropDepth === 0 && textChunk.length > 0) {
      if (inStyle) {
        styleBuf += textChunk;
      } else if (svgRootSeen) {
        out.push(textChunk);
      }
    }

    // CDATA section
    if (m[1] !== undefined) {
      if (dropDepth === 0) {
        if (inStyle) {
          styleBuf += m[1];
        } else if (svgRootSeen) {
          out.push(
            m[1]
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;"),
          );
        }
      }
      continue;
    }

    // Closing tag
    if (m[2] !== undefined) {
      const tagLower = m[2].toLowerCase();
      if (dropDepth > 0) {
        if (tagLower === dropTag) {
          dropDepth -= 1;
          if (dropDepth === 0) dropTag = "";
        }
        continue;
      }
      if (tagLower === "style" && inStyle) {
        const cleanCss = sanitizeSvgStyleBlock(styleBuf, options);
        styleBuf = "";
        inStyle = false;
        if (cleanCss.length > 0) {
          out.push(`<style>${cleanCss}</style>`);
        }
        continue;
      }
      if (ALLOWED_SVG_TAGS.has(tagLower) && svgRootSeen) {
        out.push(`</${tagLower}>`);
      }
      continue;
    }

    // Opening / self-closing tag
    const tagRaw = m[3] ?? "";
    const tagLower = tagRaw.toLowerCase();
    const attrRaw = m[4] ?? "";
    const selfClosing = m[5] === "/";

    if (dropDepth > 0) {
      if (!selfClosing && tagLower === dropTag) {
        dropDepth += 1;
      }
      continue;
    }

    if (FORBIDDEN_SVG_TAGS.has(tagLower) || !ALLOWED_SVG_TAGS.has(tagLower)) {
      if (!selfClosing) {
        dropDepth = 1;
        dropTag = tagLower;
      }
      continue;
    }

    if (tagLower === "style") {
      if (!selfClosing) {
        inStyle = true;
        styleBuf = "";
      }
      continue;
    }

    const attrs = parseAttributes(attrRaw);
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
        const decoded = decodeXmlEntities(attr.value).trim();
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
      selfClosing ? `<${tagLower}${attrStr} />` : `<${tagLower}${attrStr}>`,
    );
  }

  if (
    dropDepth === 0 &&
    !inStyle &&
    svgRootSeen &&
    cursor < withoutProlog.length
  ) {
    out.push(withoutProlog.slice(cursor));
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
