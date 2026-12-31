import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  GROVE_ERROR_CODES,
  GroveError,
  type ArticleType,
  type ReadingParameters,
} from "../core/index.js";
import {
  calculateReadingSeconds,
  computeCombinedResourceVersion,
  evaluateReadingBudget,
  highlightCodeToHast,
  loadKnowledgeLibrary,
  renderKatexMath,
  renderMarkdownDocument,
  renderMermaidDiagram,
  sanitizeSvg,
  validateSvgSafety,
} from "../content/index.js";

const F01_F02 = JSON.parse(
  readFileSync("tests/expectations/f01-f02-content-and-identity.json", "utf8"),
) as {
  readonly readingBudgets: {
    readonly defaultRates: Omit<ReadingParameters, "version">;
    readonly calculations: readonly {
      readonly id: string;
      readonly ratesOverride?: Partial<Omit<ReadingParameters, "version">>;
      readonly zhChars: number;
      readonly enWords: number;
      readonly frWords: number;
      readonly codeNonBlankLines: number;
      readonly displayMathCount: number;
      readonly ordinaryFigures: number;
      readonly complexFigures: number;
      readonly expectedSeconds: number;
    }[];
    readonly typeLimits: {
      readonly boundaryControls: readonly {
        readonly caseId: string;
        readonly type?: ArticleType;
        readonly entries?: number;
        readonly introSeconds?: number;
        readonly sectionSeconds?: number;
        readonly totalSeconds?: number;
        readonly seconds?: number;
        readonly language?: string;
        readonly manualDuration?: number | null;
        readonly expected: "pass" | "warn" | "block";
      }[];
    };
  };
};

const DEFAULT_RATES: ReadingParameters = {
  version: 1,
  ...F01_F02.readingBudgets.defaultRates,
};

function renderSimple(
  body: string,
  overrides: Partial<{
    title: string;
    language: string;
    complexFigures: readonly string[];
    resolveAsset: (rawSrc: string) => {
      src: string;
      width?: number;
      height?: number;
    };
    resolveHref: (rawHref: string) => { href: string; isExternal: boolean };
  }> = {},
) {
  return renderMarkdownDocument(body, {
    title: overrides.title ?? "Rich Content Sample",
    language: overrides.language ?? "en",
    sourceRelativePath: "content/sample.md",
    complexFigures: overrides.complexFigures ?? [],
    readingParameters: DEFAULT_RATES,
    resolveHref:
      overrides.resolveHref ??
      ((raw) => ({
        href: raw,
        isExternal: raw.startsWith("http://") || raw.startsWith("https://"),
      })),
    resolveAsset:
      overrides.resolveAsset ??
      ((raw) => ({ src: `/_grove/assets/${raw}`, width: 320, height: 120 })),
  });
}

describe("M2-01 rich content, safety, and D17/D37 reading budgets", () => {
  test("matches all frozen f01-f02 reading budget calculations verbatim", () => {
    for (const calc of F01_F02.readingBudgets.calculations) {
      const rates = {
        ...F01_F02.readingBudgets.defaultRates,
        ...(calc.ratesOverride ?? {}),
      };
      const actual = calculateReadingSeconds(
        {
          zhChars: calc.zhChars,
          enWords: calc.enWords,
          frWords: calc.frWords,
          codeNonBlankLines: calc.codeNonBlankLines,
          displayMathCount: calc.displayMathCount,
          ordinaryFigures: calc.ordinaryFigures,
          complexFigures: calc.complexFigures,
        },
        rates,
      );
      expect(actual, calc.id).toBeCloseTo(calc.expectedSeconds, 6);
    }

    // Verify Markdown pipeline excludes inline math from prose, excludes CJK inside code
    // from Han prose counts, counts apostrophes as one word (l'école), and counts Mermaid
    // as a figure (15s ordinary / 30s complex) rather than code lines.
    const mixed = renderSimple(
      [
        '<span lang="fr">l\'école</span> with inline math $a + b + c + d$ stays compact.',
        "",
        "```ts",
        "// 注释不应该重复计算为正文汉字",
        "const a = 1;",
        "",
        "const b = 2;",
        "```",
        "",
        "```mermaid",
        "flowchart LR",
        "  A[One] --> B[Two]",
        "  B --> C[Three]",
        "  C --> D[Four]",
        "  D --> E[Five]",
        "```",
        "",
        "*Complex pipeline flow.*",
        "",
        "```mermaid",
        "flowchart TD",
        "  X[In] --> Y[Out]",
        "```",
        "",
        "$$",
        "a \\sin\\theta = \\lambda",
        "$$",
      ].join("\n"),
      { complexFigures: ["Complex pipeline flow."] },
    );

    expect(mixed.codeNonBlankLines).toBe(3); // 3 non-blank TS lines; 0 mermaid lines
    expect(mixed.displayMathCount).toBe(1);
    expect(mixed.ordinaryFigures).toBe(1);
    expect(mixed.complexFigureCount).toBe(1);
    // l'école (1 fr word) + "with inline math stays compact" (5 en words) + caption "Complex pipeline flow" (3 en words)
    // = 9 prose words / 220 * 60 + 3/30*60 + 12 + 15 + 30
    const expected = (9 / 220) * 60 + 6 + 12 + 15 + 30;
    expect(mixed.readSeconds).toBeCloseTo(expected, 5);
  });

  test("enforces all 14 frozen D17/D37 boundaryControls including nested Index concealment", () => {
    for (const ctrl of F01_F02.readingBudgets.typeLimits.boundaryControls) {
      if (ctrl.caseId === "uncalibrated-language-no-manual") {
        const res = evaluateReadingBudget({
          articleId: "kb-ja",
          type: "concept",
          language: ctrl.language ?? "ja",
          readSeconds: 0,
          isUncalibratedLanguage: true,
          contentVersion: "sha256:" + "a".repeat(64),
          resourceVersion: "sha256:" + "b".repeat(64),
          readingParametersVersion: 1,
          libraryId: "lib-test",
          exception: null,
        });
        expect(res.status, ctrl.caseId).toBe(ctrl.expected);
        continue;
      }

      const type = ctrl.type!;
      const res = evaluateReadingBudget({
        articleId: `kb-${ctrl.caseId}`,
        type,
        language: "en",
        readSeconds: ctrl.seconds ?? ctrl.totalSeconds ?? 60,
        isUncalibratedLanguage: false,
        contentVersion: "sha256:" + "a".repeat(64),
        resourceVersion: "sha256:" + "b".repeat(64),
        readingParametersVersion: 1,
        libraryId: "lib-test",
        ...(type === "index"
          ? {
              indexGroupEntryCounts: [
                { heading: "Group", count: ctrl.entries ?? 0 },
              ],
            }
          : {}),
        ...(type === "reference"
          ? {
              referenceSections: [
                { label: "Introduction", seconds: ctrl.introSeconds ?? 0 },
                { label: "Core", seconds: ctrl.sectionSeconds ?? 0 },
              ],
            }
          : {}),
        ...(type === "glossary"
          ? { glossaryEntryCount: ctrl.entries ?? 0 }
          : {}),
        ...(type === "faq" ? { faqEntryCount: ctrl.entries ?? 0 } : {}),
      });
      expect(res.status, ctrl.caseId).toBe(ctrl.expected);
    }

    // Nesting inside a list cannot conceal 16 entries under one Index peer heading.
    const nestedIndex = renderSimple(
      [
        "## Core Group",
        "",
        "- Item 1",
        "  - Nested 1",
        "  - Nested 2",
        "  - Nested 3",
        "- Item 2",
        "- Item 3",
        "- Item 4",
        "- Item 5",
        "- Item 6",
        "- Item 7",
        "- Item 8",
        "- Item 9",
        "- Item 10",
        "- Item 11",
        "- Item 12",
        "- Item 13",
      ].join("\n"),
    );
    expect(nestedIndex.indexGroupEntryCounts[0]?.count).toBe(16);
    const nestedEval = evaluateReadingBudget({
      articleId: "kb-nested-index",
      type: "index",
      language: "en",
      readSeconds: nestedIndex.readSeconds,
      isUncalibratedLanguage: false,
      contentVersion: "sha256:" + "a".repeat(64),
      resourceVersion: "sha256:" + "b".repeat(64),
      readingParametersVersion: 1,
      libraryId: "lib-test",
      indexGroupEntryCounts: nestedIndex.indexGroupEntryCounts,
    });
    expect(nestedEval.status).toBe("block");

    // Reference counts intro + ## sections (with ### descendants) separately.
    const refWords = Array.from({ length: 1105 }, () => "word").join(" ");
    const refDoc = renderSimple(
      `## Part A\n\n${refWords}\n\n### Sub A1\n\nword`,
    );
    expect(refDoc.referenceSections[1]?.seconds).toBeGreaterThan(300);
  });

  test("validates bound vs expired exceptions and warns on stale below-limit exception (lib-alpha)", () => {
    const cv = "sha256:" + "1".repeat(64);
    const rv = computeCombinedResourceVersion([]);

    // Valid manual duration exception unblocks uncalibrated language `ja`.
    const validManual = evaluateReadingBudget({
      articleId: "kb-ja",
      type: "concept",
      language: "ja",
      readSeconds: 0,
      isUncalibratedLanguage: true,
      contentVersion: cv,
      resourceVersion: rv,
      readingParametersVersion: 1,
      libraryId: "lib-test",
      exception: {
        schemaVersion: 1,
        libraryId: "lib-test",
        articleId: "kb-ja",
        rule: "uncalibrated-language-manual-duration",
        actualValue: 240,
        contentVersion: cv,
        resourceVersion: rv,
        readingParametersVersion: 1,
        reason: "Manual reading review completed",
        userConfirmed: true,
        confirmedDate: "2026-12-29",
        manualDurationSeconds: 240,
        manualReviewBasis: "Timed read-through",
      },
    });
    expect(validManual.status).toBe("pass");
    expect(validManual.effectiveSeconds).toBe(240);

    // Expired resourceVersion or readingParametersVersion blocks when over hard limit.
    const expiredHard = evaluateReadingBudget({
      articleId: "kb-long",
      type: "quick-note",
      language: "en",
      readSeconds: 360,
      isUncalibratedLanguage: false,
      contentVersion: cv,
      resourceVersion: "sha256:" + "2".repeat(64),
      readingParametersVersion: 1,
      libraryId: "lib-test",
      exception: {
        schemaVersion: 1,
        libraryId: "lib-test",
        articleId: "kb-long",
        rule: "quick-note-max-seconds",
        actualValue: 360,
        contentVersion: cv,
        resourceVersion: rv,
        readingParametersVersion: 1,
        reason: "Confirmed exception before image change",
        userConfirmed: true,
        confirmedDate: "2026-12-29",
      },
    });
    expect(expiredHard.status).toBe("block");
    expect(
      expiredHard.blockers.some((b) => b.code === "INVALID_EXCEPTION"),
    ).toBe(true);

    // Stale legacy exception on an article within hard limits emits warning only (lib-alpha kb-lens-guide).
    const libAlpha = loadKnowledgeLibrary(
      resolve("tests/fixtures/libraries/lib-alpha"),
    );
    const legacyEx = libAlpha.exceptionsByArticleId.get("kb-lens-guide")!;
    const staleWarn = evaluateReadingBudget({
      articleId: "kb-lens-guide",
      type: "tutorial",
      language: "en",
      readSeconds: 410,
      isUncalibratedLanguage: false,
      contentVersion: cv,
      resourceVersion: legacyEx.resourceVersion,
      readingParametersVersion: 1,
      libraryId: "lib-alpha",
      exception: legacyEx,
    });
    expect(staleWarn.status).toBe("warn");
    expect(staleWarn.staleExceptionWarning).toBeTruthy();
  });

  test("renders KaTeX inline/display safely with data-grove-ignore and rejects invalid/unclosed math", () => {
    const rendered = renderSimple(
      "Escaped \\$100 stays prose; inline $f/2.8$ renders.\n\n$$\na \\sin\\theta = \\lambda\n$$\n",
    );
    expect(rendered.html).toContain(
      'class="katex-mathml" data-grove-ignore="true"',
    );
    expect(rendered.html).toContain('data-grove-math-source="f/2.8"');
    expect(rendered.html).toContain(
      'data-grove-math-source="a \\sin\\theta = \\lambda"',
    );
    expect(rendered.html).not.toContain("url(");
    expect(rendered.html).not.toMatch(/<script/i);
    expect(rendered.html).not.toMatch(/\son[a-z]+\s*=/i);

    // Escaped dollar outside math is allowed.
    expect(() => renderSimple("Price is \\$25 total.")).not.toThrow();

    // Unclosed display math, unclosed inline math, and invalid LaTeX reject with INVALID_MATH.
    for (const bad of [
      "$$\na + b",
      "Unclosed $x + y math here",
      "Invalid $\\frac{1}{$",
      "$$\n\\unknowncmd\n$$",
    ]) {
      let caught: unknown;
      try {
        renderSimple(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(GroveError);
      expect((caught as GroveError).code).toBe(GROVE_ERROR_CODES.INVALID_MATH);
    }

    // Direct helper rejects empty math.
    expect(() => renderKatexMath("   ", true, "x.md")).toThrow(GroveError);
  });

  test("renders Shiki CSS-variable highlighting synchronously with RT-06 copy wrapper and unknown-lang fallback", () => {
    const doc = renderSimple(
      [
        "```ts",
        "function area(r: number): number {",
        "  return Math.PI * r * r;",
        "}",
        "```",
        "",
        "```obscurelang",
        "hello <world>",
        "```",
      ].join("\n"),
    );
    expect(doc.html).toContain('class="grove-code-wrap"');
    expect(doc.html).toContain("--grove-shiki-token-keyword");
    expect(doc.html).toContain('data-grove-ignore="true"');
    expect(doc.html).toContain('data-grove-copy-kind="code"');
    expect(doc.html).toContain(
      'data-grove-copy-source="function area(r: number): number {\n  return Math.PI * r * r;\n}"',
    );
    expect(doc.html).toMatch(/hello (?:&lt;|&#x3C;)world(?:&gt;|>)/);

    const unknown = highlightCodeToHast("x = 1", "doesnotexist");
    expect(unknown.highlighted).toBe(false);
    expect(highlightCodeToHast("SELECT 1;", "sql").highlighted).toBe(true);
    expect(highlightCodeToHast("fn main() {}", "rust").highlighted).toBe(true);
    expect(highlightCodeToHast("echo hi", "sh").highlighted).toBe(true);
  });

  test("renders sanitized Mermaid SVGs without Google Fonts @import and enforces complexFigures exact-1 match", () => {
    const doc = renderSimple(
      [
        "```mermaid",
        "flowchart LR",
        "  A[Source] --> B[Slit]",
        "  B --> C[Screen]",
        "```",
        "",
        "*Single slit flow.*",
      ].join("\n"),
      { complexFigures: ["Single slit flow."] },
    );
    expect(doc.html).toContain('class="grove-figure grove-mermaid-figure"');
    expect(doc.html).toContain('data-block-kind="mermaid-diagram"');
    expect(doc.html).toContain("<figcaption data-block-id=");
    expect(doc.html).toContain('data-block-kind="caption"');
    expect(doc.html).not.toContain("@import");
    expect(doc.html).not.toContain("fonts.googleapis.com");
    expect(doc.html).toContain(".grove-mermaid-svg text");
    expect(doc.complexFigureCount).toBe(1);
    expect(doc.ordinaryFigures).toBe(0);

    // 0 matches -> AMBIGUOUS_COMPLEX_FIGURE.
    expect(() =>
      renderSimple("No diagram here.", { complexFigures: ["Missing caption"] }),
    ).toThrow(GroveError);
    try {
      renderSimple("No diagram here.", { complexFigures: ["Missing caption"] });
    } catch (err) {
      expect((err as GroveError).code).toBe(
        GROVE_ERROR_CODES.AMBIGUOUS_COMPLEX_FIGURE,
      );
    }

    // >1 matches -> AMBIGUOUS_COMPLEX_FIGURE.
    try {
      renderSimple(
        "```mermaid\ngraph LR\n  A --> B\n```\n\n*Dup cap*\n\n```mermaid\ngraph LR\n  C --> D\n```\n\n*Dup cap*",
        { complexFigures: ["Dup cap"] },
      );
      expect.unreachable("Should have thrown AMBIGUOUS_COMPLEX_FIGURE");
    } catch (err) {
      expect((err as GroveError).code).toBe(
        GROVE_ERROR_CODES.AMBIGUOUS_COMPLEX_FIGURE,
      );
    }

    // Invalid Mermaid syntax -> INVALID_MERMAID.
    for (const bad of [
      "not a diagram",
      "graph LR\n  A -->",
      "sequenceDiagram\n  bad",
      "",
    ]) {
      try {
        renderMermaidDiagram(bad, "bad.md");
        expect.unreachable(
          `Expected INVALID_MERMAID for ${JSON.stringify(bad)}`,
        );
      } catch (err) {
        expect((err as GroveError).code).toBe(
          GROVE_ERROR_CODES.INVALID_MERMAID,
        );
      }
    }
  });

  test("sanitizeSvg strips active/external payloads while preserving internal markers", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60" onload="alert(1)">',
      "<style>@import url('https://fonts.googleapis.com/css?family=Inter'); .bad{background:url(https://evil/x.png)} text{fill:#222}</style>",
      "<script>alert(1)</script>",
      "<foreignObject><div>xss</div></foreignObject>",
      '<iframe src="https://evil"></iframe>',
      '<a href="javascript:alert(1)"><text>click</text></a>',
      '<use href="https://evil/sprite.svg#x" />',
      '<defs><marker id="arr"><polygon points="0 0,4 2,0 4"/></marker></defs>',
      '<path d="M0 0L10 10" marker-end="url(#arr)" onclick="x()"/>',
      "</svg>",
    ].join("");
    const violations = validateSvgSafety(dirty, "dirty.svg");
    expect(violations.length).toBeGreaterThanOrEqual(5);

    const clean = sanitizeSvg(dirty, { scopeClass: "grove-mermaid-svg" });
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/foreignObject/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/onload|onclick/i);
    expect(clean).not.toContain("@import");
    expect(clean).not.toContain("fonts.googleapis.com");
    expect(clean).not.toContain("https://evil");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain('marker-end="url(#arr)"');

    // Paint-ref external url() and <feImage> must be flagged by validateSvgSafety and stripped by sanitizeSvg.
    const paintDirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">',
      '<defs><filter id="f"><feImage href="https://evil/img.png"/></filter></defs>',
      '<rect width="10" height="10" fill="url(https://evil/grad.svg#g)" filter="url( https://evil/f.svg#f )" stroke="url(#ok)"/>',
      "</svg>",
    ].join("");
    const paintViolations = validateSvgSafety(paintDirty, "paint-dirty.svg");
    expect(paintViolations.some((v) => v.includes("<feimage>"))).toBe(true);
    expect(paintViolations.some((v) => v.includes("'fill'"))).toBe(true);
    expect(paintViolations.some((v) => v.includes("'filter'"))).toBe(true);
    expect(paintViolations.some((v) => v.includes("'stroke'"))).toBe(false);

    const paintClean = sanitizeSvg(paintDirty);
    expect(paintClean).not.toMatch(/feImage/i);
    expect(paintClean).not.toContain("https://evil");
    expect(paintClean).toContain('stroke="url(#ok)"');
  });

  test("hardens SVG sanitizer against style breakout, CSS escapes, global CSS leaks, SMIL, and quoted '>' attrs", () => {
    // 1. Case-insensitive, entity-encoded, and nested </style> breakout attempts.
    const styleBreakout = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40">',
      "<style>text{fill:#111}&lt;/STYLE&gt;&lt;script&gt;alert(1)&lt;/script&gt;</style>",
      "<style>text{fill:#222}</STYLE><script>alert(2)</script></style>",
      "<style>text{fill:#333}&lt;/st&lt;/style&gt;yle&gt;&lt;script&gt;alert(3)&lt;/script&gt;</style>",
      "</svg>",
    ].join("");
    const breakoutViolations = validateSvgSafety(styleBreakout, "breakout.svg");
    expect(
      breakoutViolations.some(
        (v) => v.includes("</style>") || v.includes("<script>"),
      ),
    ).toBe(true);
    const breakoutClean = sanitizeSvg(styleBreakout, {
      scopeClass: "grove-mermaid-svg",
    });
    expect(breakoutClean.toLowerCase()).not.toContain("<script");
    expect(breakoutClean.toLowerCase()).not.toContain("</style><script");
    // Ensure every emitted <style> has a matching </style> and no stray </style> tags.
    const openStyleCount = (breakoutClean.match(/<style>/g) ?? []).length;
    const closeStyleCount = (breakoutClean.match(/<\/style>/g) ?? []).length;
    expect(openStyleCount).toBe(closeStyleCount);

    // 2. CSS backslash escapes (\75 rl, @\69 mport, expr\65 ssion) and global selector leakage.
    const cssEscapeAndLeak = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40">',
      "<style>@\\69 mport 'https://evil.example/a.css'; body { background: \\75 rl(https://evil.example/x.png); } a, * { color: red; } .node { fill: #fff; } @media (prefers-color-scheme: dark) { rect { fill: #000; } }</style>",
      '<rect width="10" height="10" style="background: \\75 rl(https://evil.example/inline.png); width: expr\\65 ssion(alert(1));" />',
      "</svg>",
    ].join("");
    const cssViolations = validateSvgSafety(cssEscapeAndLeak, "css-escape.svg");
    expect(cssViolations.some((v) => v.includes("@import"))).toBe(true);
    expect(cssViolations.some((v) => v.includes("url()"))).toBe(true);
    expect(cssViolations.some((v) => v.includes("inline style"))).toBe(true);

    const cssClean = sanitizeSvg(cssEscapeAndLeak, {
      scopeClass: "grove-mermaid-svg",
    });
    expect(cssClean).not.toContain("evil.example");
    expect(cssClean.toLowerCase()).not.toContain("@import");
    expect(cssClean.toLowerCase()).not.toContain("expression(");
    // All selectors must be scoped under .grove-mermaid-svg so body/a/* cannot leak globally.
    expect(cssClean).toContain(".grove-mermaid-svg body");
    expect(cssClean).toContain(".grove-mermaid-svg a");
    expect(cssClean).toContain(".grove-mermaid-svg *");
    expect(cssClean).toContain(".grove-mermaid-svg .node");
    expect(cssClean).toContain(".grove-mermaid-svg rect");
    expect(cssClean).not.toMatch(/style="[^"]*evil\.example/i);

    // 3. SMIL elements (<set>, <animate>, <animateTransform>) rejected by allowlist.
    const smilSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40">',
      '<set attributeName="href" to="javascript:alert(1)" />',
      '<animate attributeName="x" from="0" to="10" dur="1s" />',
      '<rect width="10" height="10" />',
      "</svg>",
    ].join("");
    const smilViolations = validateSvgSafety(smilSvg, "smil.svg");
    expect(smilViolations.some((v) => v.includes("<set>"))).toBe(true);
    expect(smilViolations.some((v) => v.includes("<animate>"))).toBe(true);
    const smilClean = sanitizeSvg(smilSvg);
    expect(smilClean).not.toMatch(/<set\b/i);
    expect(smilClean).not.toMatch(/<animate\b/i);
    expect(smilClean).toContain("<rect");

    // 4. Quoted attribute containing `>` followed by event handler.
    const gtAttrSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40">',
      '<rect aria-label="a > b" onload="alert(1)" width="10" height="10" />',
      "</svg>",
    ].join("");
    const gtViolations = validateSvgSafety(gtAttrSvg, "gt-attr.svg");
    expect(gtViolations.some((v) => v.includes("'onload'"))).toBe(true);
    const gtClean = sanitizeSvg(gtAttrSvg);
    expect(gtClean).not.toMatch(/onload/i);
    expect(gtClean).toContain('aria-label="a &gt; b"');
    expect(gtClean).toContain('width="10"');
  });

  test("enforces strict F10 safety rejections outside code spans/fences", () => {
    const badSamples = [
      "<script>alert(1)</script>",
      '<iframe src="https://example.com"></iframe>',
      '<object data="x.swf"></object>',
      '<embed src="x.swf">',
      '<form action="/steal"></form>',
      "<style>body{display:none}</style>",
      '<div onclick="alert(1)">hi</div>',
      "[x](javascript:alert(1))",
      "[x](vbscript:msgbox(1))",
      "[x](data:text/html,<script>1</script>)",
      "![hot](https://example.com/img.png)",
      "![data](data:image/png;base64,AAAA)",
      '<img src="https://example.com/a.png" />',
      '<span class="x">bad</span>',
      '<span lang="fr" style="color:red">école</span>',
    ];
    for (const sample of badSamples) {
      let caught: unknown;
      try {
        renderSimple(sample);
      } catch (err) {
        caught = err;
      }
      expect(caught, sample).toBeInstanceOf(GroveError);
      expect((caught as GroveError).code, sample).toBe(
        GROVE_ERROR_CODES.UNSAFE_CONTENT,
      );
    }

    // Valid <span lang="fr"> and fenced code examples containing <script>/onclick stay allowed.
    const safe = renderSimple(
      [
        'French term <span lang="fr">école</span> and `onclick=alert(1)` inside code span.',
        "",
        "```html",
        '<script>console.log("example only")</script>',
        "```",
      ].join("\n"),
    );
    expect(safe.html).toContain('<span lang="fr">école</span>');
    expect(safe.html).toContain("console.log");
  });
});
