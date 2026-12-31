import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, webkit, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  startBuiltSiteServer,
  type StaticTestServer,
} from "./m1-test-server.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m102-browser-"));

function createLongTitleLibrary(dir: string): string {
  mkdirSync(join(dir, "content", "long"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-long",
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
    join(dir, "content", "long", "long-title.md"),
    [
      "---",
      "id: kb-long-title",
      "title: Understanding Multi-Element Collimation, Aperture Diffraction, and 条件概率 Across Narrow Viewports with Long Headings",
      "language: en",
      "type: concept",
      "summary: Stress fixture combining a very long multilingual title with Related Topics.",
      "tags: [Optics]",
      "relations:",
      "  - kind: related",
      "    target: kb-companion",
      "    reason: Companion optical check.",
      "---",
      "",
      "## Overview",
      "",
      "Body text verifying readable width, wrapped title, and first-screen Related Topics access.",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "content", "long", "companion.md"),
    [
      "---",
      "id: kb-companion",
      "title: Companion note",
      "language: en",
      "type: quick-note",
      "summary: Companion article.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "Companion body paragraph.",
      "",
    ].join("\n"),
  );
  return dir;
}

async function auditContrastAndOverflow(page: Page): Promise<{
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}> {
  return page.evaluate(() => {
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
    function relLum([r, g, b]: [number, number, number, number]): number {
      const lin = [r, g, b].map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
    }
    function effectiveBg(el: Element | null): [number, number, number, number] {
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
      : Math.max(0, document.documentElement.scrollWidth - window.innerWidth);

    const selectors = [
      "h1",
      ".grove-article-body p",
      ".grove-article-meta",
      ".grove-nav-item",
      ".grove-rail-heading",
      ".grove-rail-list a",
      ".grove-inline-related summary",
      ".grove-section-label",
      "figcaption",
      "pre.grove-code-block",
    ];
    let minContrast = 99;
    let lowestPair = "none";
    for (const sel of selectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el || el.offsetParent === null) continue;
      const fg = parseRgb(getComputedStyle(el).color);
      const bg = effectiveBg(el);
      const ratio = contrast(fg, bg);
      if (ratio < minContrast) {
        minContrast = ratio;
        lowestPair = `${sel} (${ratio.toFixed(2)}:1)`;
      }
    }
    return { overflowPx, minContrast, lowestPair };
  });
}

let alphaServer: StaticTestServer;
let longServer: StaticTestServer;

beforeAll(async () => {
  const alphaOut = join(WORK_ROOT, "alpha-site");
  await buildStaticSite({ libraryDir: LIB_ALPHA, outDir: alphaOut });
  alphaServer = await startBuiltSiteServer(alphaOut);

  const longLib = createLongTitleLibrary(join(WORK_ROOT, "long-lib"));
  const longOut = join(WORK_ROOT, "long-site");
  await buildStaticSite({ libraryDir: longLib, outDir: longOut });
  longServer = await startBuiltSiteServer(longOut);
}, 60_000);

afterAll(async () => {
  await alphaServer?.close();
  await longServer?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M1-02 static shell (${spec.name})`, () => {
    let browser: Browser;

    beforeAll(async () => {
      const exe = resolveBrowserExecutable(
        spec.name,
        spec.engine.executablePath(),
      );
      browser = await spec.engine.launch({
        ...(spec.name === "chromium"
          ? { ignoreDefaultArgs: ["--hide-scrollbars"] }
          : {}),
        ...(exe ? { executablePath: exe } : {}),
      });
    }, 30_000);

    afterAll(async () => {
      await browser?.close();
    }, 30_000);

    test("V01 route walk keeps shared shell coordinates fixed and makes zero personal/external requests", async () => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      const unexpectedRequests: string[] = [];
      page.on("request", (req) => {
        const u = req.url();
        if (
          u.includes("/api/") ||
          u.includes("/notes/") ||
          !u.startsWith(alphaServer.origin)
        ) {
          if (!u.startsWith("data:")) unexpectedRequests.push(u);
        }
      });

      const readShellCoords = () =>
        page.evaluate(() => {
          const header = document
            .getElementById("grove-header")!
            .getBoundingClientRect();
          const theme = document
            .getElementById("grove-theme-toggle")!
            .getBoundingClientRect();
          const sidebar = document
            .getElementById("grove-sidebar")!
            .getBoundingClientRect();
          const main = document
            .getElementById("grove-main")!
            .getBoundingClientRect();
          return {
            headerH: header.height,
            themeX: theme.x,
            themeY: theme.y,
            sidebarW: sidebar.width,
            mainX: main.x,
          };
        });

      await page.goto(alphaServer.baseUrl, { waitUntil: "networkidle" });
      // No Notes nav item or /notes/ link in static mode (ignore synthetic article/category titles containing "notes").
      expect(
        await page.locator('#grove-sidebar a[href*="/notes/"]').count(),
      ).toBe(0);
      expect(
        await page
          .locator("#grove-sidebar")
          .getByRole("link", { name: "Notes", exact: true })
          .count(),
      ).toBe(0);
      const homeCoords = await readShellCoords();

      // Home -> Article (via tree link)
      await page.locator('#grove-sidebar a[href="/a/kb-aperture/"]').click();
      await page.waitForURL("**/a/kb-aperture/");
      await page.waitForSelector(".grove-article h1");
      const articleCoords = await readShellCoords();
      // Right rail shows Related Topics FIRST above the fold.
      const firstRailHeading = await page
        .locator("#grove-right-rail .grove-rail-heading")
        .first()
        .textContent();
      expect(firstRailHeading?.trim()).toBe("Related Topics");

      // Article -> Category
      await page.locator('#grove-sidebar a[href="/c/kb-cat-optics/"]').click();
      await page.waitForURL("**/c/kb-cat-optics/");
      await page.waitForSelector("h1.grove-page-title");
      const categoryCoords = await readShellCoords();

      // Category -> List (Favorites)
      await page.locator('#grove-sidebar a[href="/favorites/"]').click();
      await page.waitForURL("**/favorites/");
      await page.waitForSelector("#grove-dynamic-list");
      const listCoords = await readShellCoords();

      // Verify <= 1 CSS px shell coordinate stability across all 4 routes.
      for (const coords of [articleCoords, categoryCoords, listCoords]) {
        expect(
          Math.abs(coords.headerH - homeCoords.headerH),
        ).toBeLessThanOrEqual(1);
        expect(Math.abs(coords.themeX - homeCoords.themeX)).toBeLessThanOrEqual(
          1,
        );
        expect(Math.abs(coords.themeY - homeCoords.themeY)).toBeLessThanOrEqual(
          1,
        );
        expect(
          Math.abs(coords.sidebarW - homeCoords.sidebarW),
        ).toBeLessThanOrEqual(1);
        expect(Math.abs(coords.mainX - homeCoords.mainX)).toBeLessThanOrEqual(
          1,
        );
      }

      // Keyboard shortcut help (?) opens and Esc restores focus to trigger.
      await page.locator("#grove-shortcuts-trigger").click();
      await page
        .locator("#grove-shortcuts-modal")
        .waitFor({ state: "visible" });
      expect(await page.locator("#grove-shortcuts-modal").isVisible()).toBe(
        true,
      );
      await page.keyboard.press("Escape");
      await page.locator("#grove-shortcuts-modal").waitFor({ state: "hidden" });
      expect(await page.locator("#grove-shortcuts-modal").isVisible()).toBe(
        false,
      );
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-shortcuts-trigger",
      );

      // Tree collapse-all and locate keep #viewport untouched.
      await page.locator('#grove-sidebar a[href="/a/kb-lens-guide/"]').click();
      await page.waitForURL("**/a/kb-lens-guide/");
      await page.evaluate(() => {
        document.getElementById("viewport")!.scrollTop = 240;
      });
      await page.locator("#grove-tree-collapse-all").click();
      await page.locator("#grove-tree-locate").click();
      const vpScroll = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(vpScroll - 240)).toBeLessThanOrEqual(1);

      expect(unexpectedRequests).toEqual([]);
      await page.close();
    }, 30_000);

    test("V07 responsive edges, themes, contrast, drawer, and long-title narrow Focus Mode", async () => {
      const page = await browser.newPage();
      const widths = [320, 390, 759, 760, 761, 900, 1099, 1100, 1101, 1440];

      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
          waitUntil: "networkidle",
        });
        if (theme === "dark") {
          await page.locator("#grove-theme-toggle").click();
        }
        for (const width of widths) {
          await page.setViewportSize({
            width,
            height: width === 900 ? 1024 : width <= 390 ? 844 : 900,
          });
          await page.waitForTimeout(30);
          const audit = await auditContrastAndOverflow(page);
          expect(
            audit.overflowPx,
            `${spec.name} ${theme} ${width}px overflow`,
          ).toBeLessThanOrEqual(1);
          expect(
            audit.minContrast,
            `${spec.name} ${theme} ${width}px ${audit.lowestPair}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }

      // Narrow drawer open + Escape dismiss restores focus.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
        waitUntil: "networkidle",
      });
      await page.locator("#grove-sidebar-toggle").click();
      await page.locator("#grove-sidebar").waitFor({ state: "visible" });
      expect(await page.locator("#grove-sidebar").isVisible()).toBe(true);
      await page.keyboard.press("Escape");
      await page.locator("#grove-sidebar").waitFor({ state: "hidden" });
      expect(await page.locator("#grove-sidebar").isVisible()).toBe(false);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-sidebar-toggle",
      );

      // Long title at 320px hides redundant Focus toggle and keeps Related Topics visible on first screen.
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${longServer.baseUrl}a/kb-long-title/`, {
        waitUntil: "networkidle",
      });
      expect(await page.locator("#grove-focus-toggle").isVisible()).toBe(false);
      const relatedRect = await page
        .locator("#grove-inline-related")
        .boundingBox();
      expect(relatedRect).not.toBeNull();
      expect(relatedRect!.y + relatedRect!.height).toBeLessThanOrEqual(640);
      const longAudit = await auditContrastAndOverflow(page);
      expect(longAudit.overflowPx).toBeLessThanOrEqual(1);

      await page.close();
    }, 45_000);
  });
}
