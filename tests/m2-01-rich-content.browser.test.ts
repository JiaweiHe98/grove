import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  startBuiltSiteServer,
  type StaticTestServer,
} from "./m1-test-server.js";

const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m201-browser-"));
const EVIDENCE_DIR =
  process.env["GROVE_M2_01_EVIDENCE_DIR"] ??
  mkdtempSync(join(tmpdir(), "grove-m2-01-20261229-v1-"));
mkdirSync(EVIDENCE_DIR, { recursive: true });

function createRichLibrary(dir: string): string {
  mkdirSync(join(dir, "content", "rich", "assets"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-m201",
      name: "Library",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 220,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }),
  );
  writeFileSync(
    join(dir, "content", "rich", "assets", "wave.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 100" width="320" height="100" role="img" aria-label="Wave"><rect width="320" height="100" fill="#f7f7f5" stroke="#d9d9d5"/><path d="M20 50 Q90 10 160 50 T300 50" fill="none" stroke="#35765a" stroke-width="2.5"/></svg>',
  );
  writeFileSync(
    join(dir, "content", "rich", "showcase.md"),
    [
      "---",
      "id: kb-rich-showcase",
      "title: Rich Content [KaTeX, Shiki, Mermaid] Guide",
      "language: en",
      "type: concept",
      "summary: Synthetic browser verification page for KaTeX fonts, Shiki themes, Mermaid SVG, RT-06 copy, and RT-07 footnotes.",
      "tags: [Verification]",
      "complexFigures:",
      "  - Flow from source to screen.",
      "---",
      "",
      "## Formulas and Footnotes",
      "",
      "Inline ratio $f/2.8$ scales opening diameter relative to focal length.[^1]",
      "",
      "$$",
      "a \\sin\\theta = \\lambda",
      "$$",
      "",
      "> [!Opinion]",
      "> Inspect diagrams before deriving the angle equation.",
      "",
      "> [!NOTE]",
      "> Local fonts and SVG diagrams require zero external CDN requests.",
      "",
      "## Highlighted Code",
      "",
      "```ts",
      "function area(r: number): number {",
      "  // Compute aperture opening area",
      '  const unit = "mm^2";',
      "  return Math.PI * r * r;",
      "}",
      "```",
      "",
      "## Mermaid Flow",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[Light Source] --> B[Aperture Slit]",
      "  B --> C[Diffraction Screen]",
      "```",
      "",
      "*Flow from source to screen.*",
      "",
      "## Spacer Section",
      "",
      ...Array.from(
        { length: 10 },
        (_, i) =>
          `Paragraph ${String(i + 1)} keeps the second footnote reference near the bottom of the viewport so popover flipping and focus restoration are exercised cleanly.`,
      ),
      "",
      "Second invocation near the bottom edge.[^1]",
      "",
      "[^1]: First minimum condition in far-field single-slit diffraction.",
      "",
    ].join("\n"),
  );
  return dir;
}

let server: StaticTestServer;

beforeAll(async () => {
  const libDir = createRichLibrary(join(WORK_ROOT, "lib"));
  const outDir = join(WORK_ROOT, "site");
  await buildStaticSite({ libraryDir: libDir, outDir });
  server = await startBuiltSiteServer(outDir);
  console.log(`M2-01 screenshot evidence directory: ${EVIDENCE_DIR}`);
}, 60_000);

afterAll(async () => {
  await server?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M2-01 rich content browser (${spec.name})`, () => {
    let browser: Browser;

    beforeAll(async () => {
      let executablePath: string | undefined;
      const defaultExe = spec.engine.executablePath();
      if (!existsSync(defaultExe)) {
        const browsersDir = process.env["PLAYWRIGHT_BROWSERS_PATH"];
        if (browsersDir && existsSync(browsersDir)) {
          const prefix =
            spec.name === "chromium" ? "chromium_headless_shell-" : "webkit-";
          const match = readdirSync(browsersDir)
            .filter((d) => d.startsWith(prefix))
            .sort()
            .at(-1);
          if (match) {
            const candidate =
              spec.name === "chromium"
                ? join(
                    browsersDir,
                    match,
                    "chrome-headless-shell-linux64",
                    "chrome-headless-shell",
                  )
                : join(browsersDir, match, "pw_run.sh");
            if (existsSync(candidate)) executablePath = candidate;
          }
        }
      }
      browser = await spec.engine.launch({
        ...(spec.name === "chromium"
          ? { ignoreDefaultArgs: ["--hide-scrollbars"] }
          : {}),
        ...(executablePath ? { executablePath } : {}),
      });
    }, 30_000);

    afterAll(async () => {
      await browser?.close();
    }, 30_000);

    test("renders local KaTeX fonts, Shiki >=4.5:1 tokens, Mermaid SVG, RT-06 copy/fallback, and RT-07 popover focus return", async () => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      const externalRequests: string[] = [];
      const katexFontRequests: string[] = [];

      page.on("request", (req) => {
        const u = req.url();
        if (!u.startsWith(server.origin) && !u.startsWith("data:")) {
          externalRequests.push(u);
        }
        if (u.startsWith(server.origin) && /KaTeX.*\.(woff2?|ttf)/i.test(u)) {
          katexFontRequests.push(u);
        }
      });

      const viewports = [
        { width: 1440, height: 900 },
        { width: 900, height: 1024 },
        { width: 390, height: 844 },
      ];

      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${server.baseUrl}a/kb-rich-showcase/`, {
          waitUntil: "networkidle",
        });
        if (theme === "dark") {
          await page.locator("#grove-theme-toggle").click();
        }
        for (const vp of viewports) {
          await page.setViewportSize(vp);
          await page.waitForTimeout(40);
          const audit = await page.evaluate(() => {
            function parseRgb(str: string): [number, number, number, number] {
              const m =
                /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/.exec(
                  str,
                );
              if (!m) return [255, 255, 255, 1];
              return [
                Number(m[1]),
                Number(m[2]),
                Number(m[3]),
                m[4] !== undefined ? Number(m[4]) : 1,
              ];
            }
            function relLum([r, g, b]: [
              number,
              number,
              number,
              number,
            ]): number {
              const lin = [r, g, b].map((c) => {
                const s = c / 255;
                return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
            }
            function effectiveBg(
              el: Element | null,
            ): [number, number, number, number] {
              let cur: Element | null = el;
              while (cur) {
                const bg = parseRgb(getComputedStyle(cur).backgroundColor);
                if (bg[3] >= 0.95) return bg;
                cur = cur.parentElement;
              }
              return parseRgb(getComputedStyle(document.body).backgroundColor);
            }
            function contrast(
              fg: [number, number, number, number],
              bg: [number, number, number, number],
            ): number {
              const l1 = relLum(fg);
              const l2 = relLum(bg);
              return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            }

            const viewport = document.getElementById("viewport");
            const overflowPx = viewport
              ? Math.max(0, viewport.scrollWidth - viewport.clientWidth)
              : 0;

            let minContrast = 99;
            let lowestPair = "none";
            const checkEls = [
              ...document.querySelectorAll<HTMLElement>(
                "pre.grove-code-block .line span, .grove-callout-label, .grove-callout p, .grove-code-lang, .grove-copy-btn, figcaption",
              ),
            ];
            for (const el of checkEls) {
              if (!el.textContent?.trim() || el.offsetParent === null) continue;
              const fg = parseRgb(getComputedStyle(el).color);
              const bg = effectiveBg(el);
              const ratio = contrast(fg, bg);
              if (ratio < minContrast) {
                minContrast = ratio;
                lowestPair = `${el.className || el.tagName} "${el.textContent.trim().slice(0, 20)}" (${ratio.toFixed(2)}:1)`;
              }
            }
            return {
              overflowPx,
              minContrast,
              lowestPair,
              tokenCount: checkEls.length,
            };
          });

          expect(
            audit.overflowPx,
            `${spec.name} ${theme} ${vp.width}x${vp.height} overflow`,
          ).toBeLessThanOrEqual(1);
          expect(
            audit.minContrast,
            `${spec.name} ${theme} ${vp.width}x${vp.height} ${audit.lowestPair}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(audit.tokenCount).toBeGreaterThan(5);

          await page.screenshot({
            path: join(
              EVIDENCE_DIR,
              `m2-01-${spec.name}-${theme}-${vp.width}x${vp.height}.png`,
            ),
          });
        }
      }

      // Verify local KaTeX fonts loaded and ZERO external requests made.
      expect(externalRequests).toEqual([]);
      expect(katexFontRequests.length).toBeGreaterThan(0);

      // Capture Mermaid SVG + Shiki code block screenshot in both light & dark themes.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${server.baseUrl}a/kb-rich-showcase/`, {
        waitUntil: "networkidle",
      });
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const fig = document.querySelector(".grove-mermaid-figure")!;
        vp.scrollTop += fig.getBoundingClientRect().top - 260;
      });
      await page.waitForTimeout(40);
      await page.screenshot({
        path: join(EVIDENCE_DIR, `m2-01-${spec.name}-light-mermaid.png`),
      });
      await page.locator("#grove-theme-toggle").click();
      await page.waitForTimeout(40);
      await page.screenshot({
        path: join(EVIDENCE_DIR, `m2-01-${spec.name}-dark-mermaid.png`),
      });
      await page.locator("#grove-theme-toggle").click();

      // RT-06: mock clipboard write success -> exact raw code/math copied & "Copied" shown.
      await page.evaluate(() => {
        const w = window as unknown as { __copied: string[] };
        w.__copied = [];
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              w.__copied.push(text);
            },
          },
        });
      });

      const codeCopyBtn = page
        .locator('button[data-grove-copy-kind="code"]')
        .first();
      await codeCopyBtn.click();
      await page.waitForTimeout(30);
      expect(await codeCopyBtn.textContent()).toBe("Copied");

      const mathCopyBtn = page
        .locator('button[data-grove-copy-kind="display-math"]')
        .first();
      await mathCopyBtn.click();
      await page.waitForTimeout(30);
      expect(await mathCopyBtn.textContent()).toBe("Copied");

      const citationBtn = page.locator(
        'button[data-grove-copy-citation="article"]',
      );
      await citationBtn.click();
      await page.waitForTimeout(30);
      expect(await citationBtn.textContent()).toBe("Copied");

      const copied = await page.evaluate(
        () => (window as unknown as { __copied: string[] }).__copied,
      );
      expect(copied[0]).toBe(
        'function area(r: number): number {\n  // Compute aperture opening area\n  const unit = "mm^2";\n  return Math.PI * r * r;\n}',
      );
      expect(copied[1]).toBe("a \\sin\\theta = \\lambda");
      expect(copied[2]).toContain("/a/kb-rich-showcase/");

      // RT-06 negative control: denied clipboard NEVER claims "Copied" and shows exact selectable fallback.
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async () => {
              throw new DOMException("Permission denied", "NotAllowedError");
            },
          },
        });
      });
      const inlineMathBtn = page
        .locator('button[data-grove-copy-kind="inline-math"]')
        .first();
      await inlineMathBtn.click();
      await page.locator("#grove-copy-fallback").waitFor({ state: "visible" });
      expect(await inlineMathBtn.getAttribute("data-copy-state")).toBeNull();
      expect(
        await page.locator("#grove-copy-fallback textarea").inputValue(),
      ).toBe("f/2.8");
      await page.keyboard.press("Escape");
      await page.locator("#grove-copy-fallback").waitFor({ state: "hidden" });

      // RT-07: opening footnote preview from reference #2 near bottom edge flips cleanly above trigger,
      // shifts #viewport <= 1px, and returns focus strictly to #fnref-1-2 (NOT #fnref-1-1).
      const ref2 = page.locator("#fnref-1-2");
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const r2 = document.getElementById("fnref-1-2")!;
        const r2Rect = r2.getBoundingClientRect();
        vp.scrollTop += r2Rect.bottom - (window.innerHeight - 28);
      });
      await page.waitForTimeout(40);
      const scrollBefore = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      const ref2Box = await ref2.boundingBox();
      await ref2.click();
      const pop = page.locator("#grove-footnote-popover");
      await pop.waitFor({ state: "visible" });
      const scrollAfter = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(1);
      const popBox = await pop.boundingBox();
      expect(popBox).not.toBeNull();
      expect(popBox!.y + popBox!.height).toBeLessThanOrEqual(ref2Box!.y + 1);
      await page.screenshot({
        path: join(
          EVIDENCE_DIR,
          `m2-01-${spec.name}-light-footnote-popover.png`,
        ),
      });
      await page.keyboard.press("Escape");
      await pop.waitFor({ state: "hidden" });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "fnref-1-2",
      );

      // Verify near-top reference #1 opens below trigger without clipping.
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const r1 = document.getElementById("fnref-1-1")!;
        const r1Rect = r1.getBoundingClientRect();
        vp.scrollTop += r1Rect.top - 72;
      });
      await page.waitForTimeout(40);
      const ref1 = page.locator("#fnref-1-1");
      const ref1Box = await ref1.boundingBox();
      await ref1.click();
      await pop.waitFor({ state: "visible" });
      const popTopBox = await pop.boundingBox();
      expect(popTopBox!.y).toBeGreaterThanOrEqual(
        ref1Box!.y + ref1Box!.height - 1,
      );
      await page.keyboard.press("Escape");
      await pop.waitFor({ state: "hidden" });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "fnref-1-1",
      );

      // Narrow 390x844 bottom sheet check.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const r2 = document.getElementById("fnref-1-2")!;
        const r2Rect = r2.getBoundingClientRect();
        vp.scrollTop += r2Rect.top - 220;
      });
      await page.waitForTimeout(40);
      await ref2.click();
      await pop.waitFor({ state: "visible" });
      expect(
        await pop.evaluate((el) => el.classList.contains("is-sheet")),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await pop.waitFor({ state: "hidden" });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "fnref-1-2",
      );

      await page.close();
    }, 60_000);
  });
}
