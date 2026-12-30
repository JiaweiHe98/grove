import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  chromium,
  expect as pwExpect,
  webkit,
  type Browser,
  type Page,
} from "@playwright/test";
import { afterAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import { buildPersonalReaderAssets } from "../cli/personal-assets.js";
import {
  startGroveService,
  type StartedGroveService,
} from "../cli/personal-commands.js";
import { bindLibrary, getLibraryPreviewDir } from "../personal/index.js";
import {
  evaluateMotionTrace,
  type AnchorRect,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const LIB_BETA = resolve("tests/fixtures/libraries/lib-beta");
const PERS_ALPHA = resolve("tests/fixtures/personal/lib-alpha-personal");
const PERS_BETA = resolve("tests/fixtures/personal/lib-beta-personal");

const EVIDENCE_DIR =
  process.env["GROVE_M3_03_EVIDENCE_DIR"] ??
  join(tmpdir(), "grove-m3-03-20261230-v3");
mkdirSync(EVIDENCE_DIR, { recursive: true });

const tempRoots: string[] = [];

interface CaptureRecord {
  readonly candidateId: "m3-03-20261230-v3";
  readonly browser: "chromium" | "webkit";
  readonly state: string;
  readonly viewport: string;
  readonly theme: "light" | "dark";
  readonly file: string;
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}

const captures: CaptureRecord[] = [];
const motionResults: Record<string, unknown> = {};

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createNetServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as AddressInfo;
      const port = addr.port;
      srv.close((err) => (err ? rej(err) : res(port)));
    });
    srv.on("error", rej);
  });
}

function makeWordParagraph(seed: string, wordsCount: number): string {
  const words: string[] = [];
  for (let i = 0; i < wordsCount; i++) {
    words.push(i === 0 ? seed : `optics${String((i % 17) + 1)}`);
  }
  return `${words.join(" ")}.`;
}

const ANCHOR_LAB_MARKER =
  "甲😀乙 calibration note with repeated phrase alpha-token and alpha-token.";

function buildAnchorLabMarkdown(includeMarker: boolean): string {
  const introLine = includeMarker
    ? ANCHOR_LAB_MARKER
    : "Rewritten section without the original calibration passage.";
  return [
    "---",
    "id: kb-anchor-lab",
    "title: Anchor lab & overlapping highlights",
    "language: en",
    "type: deep-dive",
    "summary: Synthetic multi-block article exercising D30 anchoring, overlapping highlights, reflow, and Personal Mode reader tools.",
    "aliases: [AnchorLab, HighlightLab]",
    "tags: [Optics, Annotations]",
    "relations:",
    "  - kind: related",
    "    target: kb-aperture",
    "    reason: Aperture geometry governs diffraction fringe spacing.",
    "  - kind: related",
    "    target: kb-exposure-quick",
    "    reason: Exposure stops balance diffraction and shutter time.",
    "---",
    "",
    "# Anchor lab & overlapping highlights",
    "",
    "## Unicode & inline math",
    "",
    introLine,
    "",
    "Inline calibration ratio $f/2.8$ keeps exposure consistent across frames.[^1]",
    "",
    "Second paragraph for cross-block selection testing. See [Aperture guide](aperture.md#light-path) for reference.",
    "",
    "| Parameter | Nominal | Tolerance |",
    "| --- | --- | --- |",
    "| TableCellGauge | 2.8 | ±0.1 |",
    "",
    "```ts",
    "export function apertureArea(d: number): number {",
    "  return Math.PI * (d / 2) ** 2;",
    "}",
    "```",
    "",
    "$$",
    "a \\sin\\theta = \\lambda",
    "$$",
    "",
    "![Single slit diffraction reference](assets/slit.svg)",
    "",
    "*Figure 1. Far-field intensity envelope across a narrow slit.*",
    "",
    "```mermaid",
    "flowchart LR",
    "  Source --> Slit --> Screen",
    "```",
    "",
    "## Long reading reflow",
    "",
    makeWordParagraph(
      "ReflowAnchorOne calibrating optical rail micrometer spacing",
      110,
    ),
    "",
    makeWordParagraph(
      "ReflowAnchorTwo comparing coherent wavefront slit apertures",
      110,
    ),
    "",
    makeWordParagraph(
      "ReflowAnchorThree verifying dark fringe minima symmetry carefully",
      110,
    ),
    "",
    makeWordParagraph(
      "ReflowAnchorFour validating collimator beam stability over runs",
      110,
    ),
    "",
    makeWordParagraph(
      "ReflowAnchorFive recording far-field screen intensity profile",
      110,
    ),
    "",
    makeWordParagraph(
      "ReflowAnchorSix concluding optical alignment checklist cleanly",
      80,
    ),
    "",
    "[^1]: Synthetic footnote verifying Personal Mode focus return and preview.",
    "",
  ].join("\n");
}

function createTempLibrariesAndPersonal(root: string): {
  readonly groveHome: string;
  readonly libAlphaDir: string;
  readonly libBetaDir: string;
  readonly persAlphaDir: string;
  readonly persBetaDir: string;
} {
  const groveHome = join(root, "home");
  const libAlphaDir = join(root, "lib-alpha");
  const libBetaDir = join(root, "lib-beta");
  const persAlphaDir = join(root, "pers-alpha");
  const persBetaDir = join(root, "pers-beta");

  cpSync(LIB_ALPHA, libAlphaDir, { recursive: true });
  cpSync(LIB_BETA, libBetaDir, { recursive: true });
  cpSync(PERS_ALPHA, persAlphaDir, { recursive: true });
  cpSync(PERS_BETA, persBetaDir, { recursive: true });

  // Register kb-anchor-lab as a shared referrer of asset-slit inside the temp copy only.
  const idPath = join(libAlphaDir, "records", "identities.json");
  const identities = JSON.parse(readFileSync(idPath, "utf8")) as {
    assets: { assetId: string; referringArticleIds: string[] }[];
  };
  const slit = identities.assets.find((a) => a.assetId === "asset-slit");
  if (slit && !slit.referringArticleIds.includes("kb-anchor-lab")) {
    slit.referringArticleIds.push("kb-anchor-lab");
  }
  writeFileSync(idPath, JSON.stringify(identities, null, 2));

  writeFileSync(
    join(libAlphaDir, "content", "optics", "anchor-lab.md"),
    buildAnchorLabMarkdown(true),
  );

  // Seed extra synthetic notes for RT-12 & D14 inside the temp personal copy only.
  const digest = `sha256:${"9".repeat(64)}`;
  mkdirSync(join(persAlphaDir, "archive", "2026"), { recursive: true });
  mkdirSync(join(persAlphaDir, "active", "kb-aperture"), { recursive: true });

  // note-a-007: Archived feedback note targeting retired article kb-retired-01.
  writeFileSync(
    join(persAlphaDir, "archive", "2026", "note-a-007.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        noteId: "note-a-007",
        libraryId: "lib-alpha",
        articleId: "kb-retired-01",
        revision: 2,
        category: "Question",
        agentKeepOut: false,
        body: "Historical note on a retired article route.",
        initialAnchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        anchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        processingState: "Archived",
        attachmentState: "Attached",
        createdAt: "2026-12-27T10:00:00Z",
        updatedAt: "2026-12-28T11:00:00Z",
        archiveYear: "2026",
        resolution: {
          noteId: "note-a-007",
          batchId: "pbatch-001",
          processedAt: "2026-12-28T11:00:00Z",
          resultSummary: "Answered with link to former retired notice.",
        },
      },
      null,
      2,
    ),
  );

  // note-a-008: Open Active Discussion note (must NOT appear in My Updates).
  writeFileSync(
    join(persAlphaDir, "active", "kb-aperture", "note-a-008.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        noteId: "note-a-008",
        libraryId: "lib-alpha",
        articleId: "kb-aperture",
        revision: 1,
        category: "Discussion",
        agentKeepOut: false,
        body: "Open discussion pending review — must not appear in My Updates.",
        initialAnchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        anchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        processingState: "Active",
        attachmentState: "Attached",
        createdAt: "2026-12-28T12:05:00Z",
        updatedAt: "2026-12-28T12:05:00Z",
      },
      null,
      2,
    ),
  );

  // note-a-009: Protected Archived note for D14 follow-up inheritance verification.
  writeFileSync(
    join(persAlphaDir, "archive", "2026", "note-a-009.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        noteId: "note-a-009",
        libraryId: "lib-alpha",
        articleId: "kb-aperture",
        revision: 2,
        category: "Question",
        agentKeepOut: true,
        body: "Protected archived synthetic note for follow-up inheritance.",
        initialAnchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        anchor: {
          scope: "article",
          contentVersion: digest,
          textVersion: "1.0.0",
        },
        processingState: "Archived",
        attachmentState: "Attached",
        createdAt: "2026-12-26T09:00:00Z",
        updatedAt: "2026-12-28T10:00:00Z",
        archiveYear: "2026",
        resolution: {
          noteId: "note-a-009",
          batchId: "pbatch-001",
          processedAt: "2026-12-28T10:00:00Z",
          resultSummary: "Resolved privately without article edit.",
        },
      },
      null,
      2,
    ),
  );

  return { groveHome, libAlphaDir, libBetaDir, persAlphaDir, persBetaDir };
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  const cur = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  if (cur === theme) return;
  await page.click("#grove-theme-toggle");
  await pwExpect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme")),
    )
    .toBe(theme);
}

const DEFAULT_CONTRAST_SELECTORS = [
  "#grove-header button",
  "#grove-main h1",
  "#grove-article-body p",
  ".grove-note-card",
  ".grove-note-badge",
  ".grove-notes-tab",
  ".grove-note-pop-body",
  ".grove-note-overlap-count",
  ".grove-note-overlap-tab",
  ".grove-btn",
  ".grove-color-chip",
  ".grove-reattach-kind",
  ".grove-block-note-btn",
  ".grove-note-pin",
  ".grove-notes-filters button",
  "#grove-note-editor-modal label",
  "#grove-note-editor-modal h2",
  "#grove-selection-toolbar button",
  "#grove-reattach-modal h2",
  "#grove-reattach-modal p",
];

async function auditMetrics(
  page: Page,
  extraSelectors: readonly string[] = [],
): Promise<{
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}> {
  const selectors = [...DEFAULT_CONTRAST_SELECTORS, ...extraSelectors];
  return page.evaluate((selList) => {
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
    const overflowPx = Math.max(
      0,
      document.documentElement.scrollWidth - window.innerWidth,
      viewport ? viewport.scrollWidth - viewport.clientWidth : 0,
    );

    let minContrast = 99;
    let lowestPair = "none";
    for (const sel of selList) {
      const nodes = document.querySelectorAll<HTMLElement>(sel);
      for (const el of nodes) {
        if (el.hidden || el.closest("[hidden]")) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") {
          continue;
        }
        if (Number(style.opacity) < 0.5) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const text = (el.textContent ?? "").trim();
        if (!text) continue;
        const fg = parseRgb(style.color);
        const bg = effectiveBg(el);
        const ratio = contrast(fg, bg);
        if (ratio < minContrast) {
          minContrast = ratio;
          lowestPair = `${sel} (${ratio.toFixed(2)}:1)`;
        }
      }
    }
    return {
      overflowPx: Math.round(overflowPx * 100) / 100,
      minContrast: Number(minContrast.toFixed(2)),
      lowestPair,
    };
  }, selectors);
}

async function captureAndAudit(
  page: Page,
  browserName: "chromium" | "webkit",
  state: string,
  viewport: string,
  theme: "light" | "dark",
  extraSelectors: readonly string[] = [],
): Promise<void> {
  const file = `m3-03-${browserName}-${theme}-${viewport}-${state}.png`;
  const fullPath = join(EVIDENCE_DIR, file);
  const metrics = await auditMetrics(page, extraSelectors);
  await page.screenshot({ path: fullPath });
  captures.push({
    candidateId: "m3-03-20261230-v3",
    browser: browserName,
    state,
    viewport,
    theme,
    file,
    ...metrics,
  });
  expect(
    metrics.overflowPx,
    `Horizontal overflow in ${file}: ${String(metrics.overflowPx)}px`,
  ).toBeLessThanOrEqual(1);
  expect(
    metrics.minContrast,
    `Contrast below 4.5:1 in ${file}: ${metrics.lowestPair}`,
  ).toBeGreaterThanOrEqual(4.5);
}

async function sampleStationaryAction(
  page: Page,
  scenarioId: string,
  action: () => Promise<void>,
  settle?: () => Promise<void>,
): Promise<ReturnType<typeof evaluateMotionTrace>> {
  const sampleOnce = async (): Promise<Record<string, AnchorRect | null>> =>
    page.evaluate(() => {
      const pick = (sel: string): AnchorRect | null => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      return {
        header: pick("#grove-header"),
        viewport: pick("#viewport"),
        articleTitle: pick("article.grove-article h1"),
      };
    });

  const samples: MotionFrameSample[] = [];
  let frameIndex = 0;
  const t0 = Date.now();
  const push = (
    capturePoint: MotionFrameSample["capturePoint"],
    anchors: Record<string, AnchorRect | null>,
  ) => {
    samples.push({
      frameIndex: frameIndex++,
      timestampMs: Date.now() - t0,
      capturePoint,
      anchors,
    });
  };

  push("pre-click", await sampleOnce());
  await action();
  push("press", await sampleOnce());

  const frames = await page.evaluate(
    () =>
      new Promise<Array<Record<string, AnchorRect | null>>>((res) => {
        const out: Array<Record<string, AnchorRect | null>> = [];
        const pick = (sel: string): AnchorRect | null => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        const snap = () => ({
          header: pick("#grove-header"),
          viewport: pick("#viewport"),
          articleTitle: pick("article.grove-article h1"),
        });
        let count = 0;
        const step = () => {
          out.push(snap());
          count += 1;
          if (count < 4) requestAnimationFrame(step);
          else res(out);
        };
        requestAnimationFrame(step);
      }),
  );
  push("first-paint", frames[0]!);
  for (let i = 1; i < frames.length; i++) {
    push("per-rendered-frame", frames[i]!);
  }
  push("async-completion", await sampleOnce());
  if (settle) await settle();
  await page.waitForTimeout(30);
  push("settled", await sampleOnce());

  const result = evaluateMotionTrace(
    {
      scenarioId,
      samples,
      interrupted: false,
      timedOut: false,
    },
    {
      scenarioId,
      anchors: ["header", "viewport", "articleTitle"],
      maxPeakCssPx: 1,
      minFrameSamples: 3,
      maxFrameGapMs: 500,
    },
  );
  motionResults[scenarioId] = {
    verdict: result.verdict,
    globalPeakDeltaCssPx: result.globalPeakDeltaCssPx,
    globalFinalDeltaCssPx: result.globalFinalDeltaCssPx,
  };
  expect(
    result.verdict,
    `Motion shift failed for ${scenarioId}: ${JSON.stringify(result)}`,
  ).toBe("Pass");
  return result;
}

async function selectSubstringInBlock(
  page: Page,
  needle: string,
  substring: string,
): Promise<void> {
  const ok = await page.evaluate(
    ([blockNeedle, sub]) => {
      const blocks = [
        ...document.querySelectorAll<HTMLElement>(
          "#grove-article-body [data-block-id]",
        ),
      ];
      const target = blocks.find((b) =>
        (b.textContent ?? "").includes(blockNeedle),
      );
      if (!target) return false;
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          if (n.parentElement?.closest("[data-grove-ignore]")) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      const nodes: { node: Text; start: number; end: number }[] = [];
      let full = "";
      let cur = walker.nextNode();
      while (cur) {
        const t = cur as Text;
        const val = t.nodeValue ?? "";
        nodes.push({
          node: t,
          start: full.length,
          end: full.length + val.length,
        });
        full += val;
        cur = walker.nextNode();
      }
      const idx = full.indexOf(sub);
      if (idx === -1) return false;
      const endIdx = idx + sub.length;
      const sEntry = nodes.find((e) => idx >= e.start && idx < e.end);
      const eEntry = nodes.find((e) => endIdx > e.start && endIdx <= e.end);
      if (!sEntry || !eEntry) return false;
      const range = document.createRange();
      range.setStart(sEntry.node, idx - sEntry.start);
      range.setEnd(eEntry.node, endIdx - eEntry.start);
      const sel = window.getSelection();
      if (!sel) return false;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return true;
    },
    [needle, substring] as const,
  );
  expect(ok, `Could not select "${substring}" inside "${needle}"`).toBe(true);
}

async function waitForPersonalReady(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const w = window as unknown as { __grovePersonalBooted?: boolean };
    return Boolean(w.__grovePersonalBooted);
  });
}

async function waitForNotesLoaded(page: Page): Promise<void> {
  await pwExpect
    .poll(() =>
      page.evaluate(() => {
        const txt =
          document.getElementById("grove-notes-status")?.textContent ?? "";
        return txt.length > 0 && !txt.includes("Loading");
      }),
    )
    .toBe(true);
}

async function launchEngine(name: "chromium" | "webkit"): Promise<Browser> {
  const launcher = name === "chromium" ? chromium : webkit;
  const exe = resolveBrowserExecutable(name, launcher.executablePath());
  return launcher.launch(exe ? { executablePath: exe } : {});
}

async function getSessionHeaders(
  baseUrl: string,
  libraryId: string,
): Promise<Record<string, string>> {
  const res = await fetch(`${baseUrl}/api/libraries/${libraryId}/session`);
  const rawCookie = res.headers.get("set-cookie") ?? "";
  const cookiePair = rawCookie.split(";")[0] ?? "";
  const info = (await res.json()) as { bindingId: string; csrfToken: string };
  return {
    cookie: cookiePair,
    "x-grove-binding": info.bindingId,
    "x-grove-csrf": info.csrfToken,
    origin: new URL(baseUrl).origin,
    "content-type": "application/json",
  };
}

function runSuiteForBrowser(browserName: "chromium" | "webkit"): void {
  describe(`M3-03 Personal Mode browser E2E, motion, and visual candidates (${browserName})`, () => {
    test("verifies shell parity, shared tools, D30 anchoring, overlaps, D12/D13/D14, Notes views, SSE, rebind, motion, and captures", async () => {
      const root = makeTempDir(`grove-m303-${browserName}-`);
      const dirs = createTempLibrariesAndPersonal(root);
      const port = await allocateFreePort();
      const service: StartedGroveService = await startGroveService({
        libraryDir: dirs.libAlphaDir,
        personalDir: dirs.persAlphaDir,
        port,
        groveHome: dirs.groveHome,
        noWatch: true,
      });

      const browser = await launchEngine(browserName);
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];

      try {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();
        page.on("pageerror", (err) => pageErrors.push(err.message));
        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text());
        });

        // --- 1. Shell parity (V01), Personal RT-01..RT-10, Search, zero API leakage on static tools ---
        await page.goto(`${service.url}/`, { waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        expect(
          await page.evaluate(() =>
            document.documentElement.getAttribute("data-grove-store-mode"),
          ),
        ).toBe("personal");
        await pwExpect(page.locator("#grove-nav-notes")).toBeVisible();
        await pwExpect(page.locator("#grove-add-note-btn")).toBeHidden();

        // Favorites D31 retired favorite renders & navigates without error.
        await page.click('#grove-sidebar a[href="/favorites/"]');
        await page.waitForURL("**/favorites/");
        await pwExpect(page.locator("#grove-main")).toContainText(
          "kb-retired-01",
        );

        // Navigate to /a/kb-anchor-lab/ via link or direct navigation.
        await page.goto(`${service.url}/a/kb-anchor-lab/`, {
          waitUntil: "networkidle",
        });
        await waitForPersonalReady(page);
        await pwExpect(page.locator("#grove-add-note-btn")).toBeVisible();

        // RT-10 mode-accurate shortcuts modal.
        await page.keyboard.press("?");
        await pwExpect(page.locator("#grove-shortcuts-modal")).toBeVisible();
        await pwExpect(page.locator("#grove-shortcuts-modal")).toContainText(
          "Personal reading mode · local annotation service active",
        );
        await pwExpect(page.locator("#grove-shortcuts-modal")).toContainText(
          "Alt+N",
        );
        await page.keyboard.press("Escape");
        await pwExpect(page.locator("#grove-shortcuts-modal")).toBeHidden();

        // Repeat static tools RT-01, RT-04, RT-09, and Search alias lookup with zero /api/libraries/ requests.
        const apiHitsDuringStaticTools: string[] = [];
        const trackApi = (req: { url: () => string }) => {
          if (req.url().includes("/api/libraries/")) {
            apiHitsDuringStaticTools.push(req.url());
          }
        };
        page.on("request", trackApi);

        // RT-01 hover preview on Aperture guide link.
        const refLink = page.locator(
          '#grove-article-body a[href*="kb-aperture"]',
        );
        if ((await refLink.count()) > 0) {
          await refLink.first().hover();
          await page.waitForTimeout(250);
          await page.keyboard.press("Escape");
        }

        // RT-04 Find in article.
        await page.click("#grove-find-trigger");
        await pwExpect(page.locator("#grove-find-bar")).toBeVisible();
        await page.fill("#grove-find-input", "calibration");
        await page.waitForTimeout(100);
        await page.keyboard.press("Escape");

        // RT-09 remaining reading time updates on scroll.
        await page.evaluate(() => {
          const vp = document.getElementById("viewport");
          if (vp) vp.scrollTop = 300;
        });
        await page.waitForTimeout(150);

        page.off("request", trackApi);
        expect(apiHitsDuringStaticTools).toHaveLength(0);

        // Search alias lookup in Personal Mode.
        await page.click("#grove-search-trigger");
        await pwExpect(page.locator("#grove-search-modal")).toBeVisible();
        await page.fill("#grove-search-input", "f-stop");
        await pwExpect(page.locator("#grove-search-results")).toContainText(
          "Aperture",
        );
        await page.keyboard.press("Escape");

        // D34: active wheel scroll triggers PUT /reading/kb-anchor-lab (eventKind: active-reading).
        const readingPuts: string[] = [];
        const trackReading = (req: {
          method: () => string;
          url: () => string;
          postData: () => string | null;
        }) => {
          if (
            req.method() === "PUT" &&
            req.url().endsWith("/api/libraries/lib-alpha/reading/kb-anchor-lab")
          ) {
            readingPuts.push(req.postData() ?? "");
          }
        };
        page.on("request", trackReading);
        const vpBox = await page.locator("#viewport").boundingBox();
        expect(vpBox).not.toBeNull();
        await page.mouse.move(
          vpBox!.x + vpBox!.width / 2,
          vpBox!.y + vpBox!.height / 2,
        );
        await page.mouse.wheel(0, 360);
        // Dispatch WheelEvent + small scroll bump only if headless WebKit drops synthetic mouse.wheel.
        await page.waitForTimeout(120);
        const scrolledAfterWheel = await page.evaluate(
          () => (document.getElementById("viewport")?.scrollTop ?? 0) > 300,
        );
        if (!scrolledAfterWheel) {
          await page.evaluate(() => {
            const vp = document.getElementById("viewport");
            if (!vp) return;
            vp.dispatchEvent(
              new WheelEvent("wheel", { bubbles: true, deltaY: 360 }),
            );
            vp.scrollTop = 660;
          });
        }
        await pwExpect
          .poll(
            () => readingPuts.some((body) => body.includes('"active-reading"')),
            { timeout: 3000 },
          )
          .toBe(true);
        page.off("request", trackReading);

        // Reset scroll to top for deterministic D30 tests.
        await page.evaluate(() => {
          const vp = document.getElementById("viewport");
          if (vp) vp.scrollTop = 0;
        });

        // --- 2. D30 live DOM Unicode anchor + RT-11 overlapping highlights + lost-ack retry ---
        const createdNotePayloads: Array<{
          operationId: string;
          anchor: {
            scope: string;
            startOffset?: number;
            endOffset?: number;
            selectedText?: string;
          };
        }> = [];
        page.on("request", (req) => {
          if (
            req.method() === "POST" &&
            req.url().endsWith("/api/libraries/lib-alpha/notes")
          ) {
            const post = req.postData();
            if (post) {
              createdNotePayloads.push(
                JSON.parse(post) as (typeof createdNotePayloads)[number],
              );
            }
          }
        });

        // Verify D30 selection toolbar captures non-collapsed anchors in table cell, code block, and prose beside inline KaTeX.
        for (const [blockNeedle, sub] of [
          ["TableCellGauge", "TableCellGauge"],
          ["apertureArea", "apertureArea"],
          ["keeps exposure consistent", "keeps exposure consistent"],
        ] as const) {
          await selectSubstringInBlock(page, blockNeedle, sub);
          await pwExpect(
            page.locator("#grove-selection-toolbar"),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await pwExpect(page.locator("#grove-selection-toolbar")).toBeHidden();
        }

        // Select "乙" inside "甲😀乙" -> exact code-point [2, 3).
        await selectSubstringInBlock(page, ANCHOR_LAB_MARKER, "乙");
        await pwExpect(page.locator("#grove-selection-toolbar")).toBeVisible();

        // Simulate lost-ack post-commit on the FIRST POST /notes.
        let abortedOnce = false;
        let firstOpId = "";
        await page.route("**/api/libraries/lib-alpha/notes", async (route) => {
          if (route.request().method() === "POST" && !abortedOnce) {
            abortedOnce = true;
            const body = JSON.parse(route.request().postData() ?? "{}") as {
              operationId?: string;
            };
            firstOpId = body.operationId ?? "";
            // Forward to server so it commits, then abort response to browser.
            const res = await route.fetch();
            expect(res.status()).toBe(201);
            await route.abort("failed");
            return;
          }
          await route.continue();
        });

        await page.click("#grove-sel-highlight-btn");
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Highlight failed",
        );
        await page.click("#grove-personal-toast button");
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Yellow highlight saved",
        );
        await page.unroute("**/api/libraries/lib-alpha/notes");

        // Verify lost-ack retry sent the exact same operationId and [2, 3) Unicode coords.
        const matchingOps = createdNotePayloads.filter(
          (p) => p.operationId === firstOpId,
        );
        expect(matchingOps.length).toBeGreaterThanOrEqual(2);
        expect(matchingOps[0]?.anchor.startOffset).toBe(2);
        expect(matchingOps[0]?.anchor.endOffset).toBe(3);
        expect(matchingOps[0]?.anchor.selectedText).toBe("乙");

        // Second overlapping highlight (Green) covering "甲😀乙 calibration".
        await selectSubstringInBlock(
          page,
          ANCHOR_LAB_MARKER,
          "甲😀乙 calibration",
        );
        await pwExpect(page.locator("#grove-selection-toolbar")).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "selection-toolbar",
          "1440x900",
          "light",
        );
        await page.click(
          '#grove-selection-toolbar button[data-grove-hl-color="Green"]',
        );
        await pwExpect
          .poll(() =>
            page.locator("#grove-article-body mark.is-overlap").count(),
          )
          .toBeGreaterThan(0);

        // Third overlapping highlight (Blue) -> crosshatch.
        await selectSubstringInBlock(page, ANCHOR_LAB_MARKER, "乙 calibration");
        await pwExpect(page.locator("#grove-selection-toolbar")).toBeVisible();
        await page.click(
          '#grove-selection-toolbar button[data-grove-hl-color="Blue"]',
        );
        await pwExpect
          .poll(() =>
            page
              .locator("#grove-article-body mark.grove-hl-pattern-crosshatch")
              .count(),
          )
          .toBeGreaterThan(0);

        // Display-math "+ Note" must sit side-by-side beside "Copy" without overlap.
        const mathCopyBtn = page.locator(
          '#grove-article-body [data-block-kind="display-math"] .grove-copy-btn',
        );
        const mathNoteBtn = page.locator(
          '#grove-article-body [data-block-kind="display-math"] .grove-block-note-btn',
        );
        await pwExpect(mathCopyBtn).toBeVisible();
        await pwExpect(mathNoteBtn).toBeVisible();
        const copyBox = await mathCopyBtn.boundingBox();
        const noteBox = await mathNoteBtn.boundingBox();
        expect(copyBox).not.toBeNull();
        expect(noteBox).not.toBeNull();
        const rectsOverlap = !(
          copyBox!.x + copyBox!.width <= noteBox!.x + 1 ||
          noteBox!.x + noteBox!.width <= copyBox!.x + 1 ||
          copyBox!.y + copyBox!.height <= noteBox!.y + 1 ||
          noteBox!.y + noteBox!.height <= copyBox!.y + 1
        );
        expect(rectsOverlap).toBe(false);

        // Whole-block indivisible anchor via display-math "+ Note" button (zero offsets).
        await mathNoteBtn.click();
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        await page.fill("#grove-editor-body", "Check diffraction angle sign.");
        await page.click("#grove-editor-save");
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeHidden();
        const blockPayload = createdNotePayloads.find(
          (p) => p.anchor.scope === "block",
        );
        expect(blockPayload).toBeDefined();
        expect(blockPayload?.anchor.startOffset).toBeUndefined();
        expect(blockPayload?.anchor.endOffset).toBeUndefined();

        // Reload -> highlights persist.
        await page.reload({ waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await pwExpect
          .poll(() =>
            page
              .locator("#grove-article-body mark.grove-hl-pattern-crosshatch")
              .count(),
          )
          .toBeGreaterThan(0);

        // Capture desktop light & dark overlapping highlights + popover + motion traces.
        const overlapMark = page
          .locator("#grove-article-body mark.grove-hl-pattern-crosshatch")
          .first();

        await sampleStationaryAction(
          page,
          `${browserName}-personal-favorite`,
          () => page.click("#grove-favorite-toggle"),
          () => page.waitForTimeout(80),
        );
        await sampleStationaryAction(
          page,
          `${browserName}-personal-theme`,
          () => page.click("#grove-theme-toggle"),
        );
        await setTheme(page, "light");

        await sampleStationaryAction(
          page,
          `${browserName}-personal-highlight-popover`,
          () => overlapMark.click(),
        );
        await pwExpect(page.locator("#grove-note-popover")).toBeVisible();
        await pwExpect(
          page.locator("#grove-note-popover .grove-note-overlap-count"),
        ).toHaveText("1 / 3");
        // Explicitly select the Blue swatch (independent of generated noteId sort order)
        // so the assertion and capture verify Blue active state is truly blue, never green.
        const blueTab = page.locator(
          "#grove-note-popover button.grove-note-overlap-tab.is-blue",
        );
        await blueTab.click();
        const blueActiveCheck = await page.evaluate(() => {
          const parse = (s: string) => {
            const m = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(s);
            return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
          };
          const tab = document.querySelector(
            "#grove-note-popover button.grove-note-overlap-tab.is-blue.is-active",
          );
          const quote = document.querySelector(
            "#grove-note-popover .grove-note-pop-quote.is-blue",
          );
          return {
            hasTab: Boolean(tab),
            hasQuote: Boolean(quote),
            tabBorder: tab ? parse(getComputedStyle(tab).borderTopColor) : null,
            quoteBorder: quote
              ? parse(getComputedStyle(quote).borderLeftColor)
              : null,
          };
        });
        expect(blueActiveCheck.hasTab).toBe(true);
        expect(blueActiveCheck.hasQuote).toBe(true);
        expect(blueActiveCheck.tabBorder![2]!).toBeGreaterThan(
          blueActiveCheck.tabBorder![1]!,
        );
        expect(blueActiveCheck.quoteBorder![2]!).toBeGreaterThan(
          blueActiveCheck.quoteBorder![1]!,
        );
        await captureAndAudit(
          page,
          browserName,
          "article-overlap-popover",
          "1440x900",
          "light",
        );

        // Overlap tab switch motion trace + color-matched Green quote update.
        const greenTab = page.locator(
          "#grove-note-popover button.grove-note-overlap-tab.is-green",
        );
        await sampleStationaryAction(
          page,
          `${browserName}-personal-overlap-switch`,
          () => greenTab.click(),
        );
        const greenQuoteBorder = await page.evaluate(() => {
          const q = document.querySelector(
            "#grove-note-popover .grove-note-pop-quote.is-green",
          );
          if (!q) return null;
          const m = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(
            getComputedStyle(q).borderLeftColor,
          );
          return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
        });
        expect(greenQuoteBorder).not.toBeNull();
        expect(greenQuoteBorder![1]!).toBeGreaterThan(greenQuoteBorder![2]!);
        await pwExpect(
          page.locator("#grove-note-popover .grove-note-overlap-count"),
        ).toHaveText(/^[1-3] \/ 3$/);

        // Popover must NOT push a browser history entry.
        const histLenBefore = await page.evaluate(() => window.history.length);
        await page.keyboard.press("Escape");
        await pwExpect(page.locator("#grove-note-popover")).toBeHidden();
        expect(await page.evaluate(() => window.history.length)).toBe(
          histLenBefore,
        );

        // Dark mode overlapping highlights + popover capture.
        await setTheme(page, "dark");
        await overlapMark.click();
        await pwExpect(page.locator("#grove-note-popover")).toBeVisible();
        await page
          .locator("#grove-note-popover button.grove-note-overlap-tab.is-blue")
          .click();
        await captureAndAudit(
          page,
          browserName,
          "article-overlap-popover",
          "1440x900",
          "dark",
        );
        await page.keyboard.press("Escape");
        await setTheme(page, "light");

        // Search modal motion trace in Personal Mode.
        await sampleStationaryAction(
          page,
          `${browserName}-personal-search`,
          () => page.click("#grove-search-trigger"),
        );
        await page.keyboard.press("Escape");

        // --- 3. V05 reflow with active highlights ---
        await page.evaluate(() => {
          const vp = document.getElementById("viewport");
          if (vp) vp.scrollTop = 900;
        });
        await page.waitForTimeout(100);
        await page.click("#grove-reading-settings-toggle");
        await pwExpect(
          page.locator("#grove-reading-settings-panel"),
        ).toBeVisible();
        await page.click(
          '#grove-reading-settings-panel button[data-grove-pref-size="22"]',
        );
        await page.waitForTimeout(120);
        await page.keyboard.press("Escape");
        expect(
          await page.locator("#grove-article-body mark.grove-hl-mark").count(),
        ).toBeGreaterThan(0);

        // --- 4. Withdraw & restore + D30 manual reattachment ---
        await page.evaluate(() => {
          const vp = document.getElementById("viewport");
          if (vp) vp.scrollTop = 0;
        });
        await overlapMark.click();
        await pwExpect(page.locator("#grove-note-popover")).toBeVisible();
        await page.click('#grove-note-popover button:has-text("Withdraw")');
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "withdrawn",
        );

        await page.click("#grove-nav-notes");
        await page.waitForURL("**/notes/");
        await waitForNotesLoaded(page);
        await captureAndAudit(
          page,
          browserName,
          "notes-active",
          "1440x900",
          "light",
        );

        // Withdrawn tab -> restore it.
        await page.click('a[data-grove-notes-tab="withdrawn"]');
        await page.waitForURL("**/notes/withdrawn/");
        await waitForNotesLoaded(page);
        await captureAndAudit(
          page,
          browserName,
          "notes-withdrawn",
          "1440x900",
          "light",
        );
        await page.click('.grove-note-card button:has-text("Restore")');
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "restored",
        );

        // Highlights view + filter + D35 history Back/Forward restore.
        await page.click('a[data-grove-notes-tab="highlights"]');
        await page.waitForURL("**/notes/highlights/");
        await waitForNotesLoaded(page);
        await page.selectOption("#grove-filter-color", "Green");
        await waitForNotesLoaded(page);
        await captureAndAudit(
          page,
          browserName,
          "notes-highlights",
          "1440x900",
          "light",
        );
        // Capture Notion-style highlight color picker chips inside the Note Editor.
        await page.click('.grove-note-card button:has-text("Edit")');
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        await pwExpect(
          page.locator("#grove-note-editor-modal .grove-color-chip").first(),
        ).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "editor-highlight-color",
          "1440x900",
          "light",
        );
        await page.click("#grove-editor-cancel");
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeHidden();
        await page.click("#grove-nav-notes");
        await page.waitForURL("**/notes/");
        await waitForNotesLoaded(page);
        await page.goBack();
        await page.waitForURL("**/notes/highlights/");
        await waitForNotesLoaded(page);
        expect(await page.locator("#grove-filter-color").inputValue()).toBe(
          "Green",
        );
        await page.click("#grove-notes-clear-filters");
        await waitForNotesLoaded(page);

        // My Updates (RT-12) checks: answer-only vs commit ref, excludes open Discussion & Withdrawn, retired link.
        await page.click('a[data-grove-notes-tab="updates"]');
        await page.waitForURL("**/notes/updates/");
        await waitForNotesLoaded(page);
        const updatesText = await page.locator("#grove-notes-list").innerText();
        expect(updatesText).toContain("Answer recorded (no article edit)");
        expect(updatesText).toContain("synthetic-commit-0001");
        expect(updatesText).toContain("kb-retired-01");
        expect(updatesText).not.toContain("Open discussion pending review");
        expect(updatesText).not.toContain("Add an extra numeric stop");
        await captureAndAudit(
          page,
          browserName,
          "notes-updates",
          "1440x900",
          "light",
        );
        await setTheme(page, "dark");
        await captureAndAudit(
          page,
          browserName,
          "notes-updates",
          "1440x900",
          "dark",
        );
        await setTheme(page, "light");

        // Deep-link #note-note-a-005 -> Archive view.
        await page.click('#note-note-a-005 a:has-text("View record")');
        await page.waitForURL("**/notes/archive/#note-note-a-005");
        await waitForNotesLoaded(page);
        await pwExpect(page.locator("#note-note-a-005")).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "notes-archive",
          "1440x900",
          "light",
        );

        // D14: Follow up from protected Archived note note-a-009 starts protected.
        await page.click('#note-note-a-009 button:has-text("Follow up")');
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        expect(await page.locator("#grove-editor-keep-out").isChecked()).toBe(
          true,
        );
        await captureAndAudit(
          page,
          browserName,
          "editor-protected-followup",
          "1440x900",
          "light",
        );
        await page.click("#grove-editor-cancel");
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeHidden();
        await setTheme(page, "dark");
        await page.click('#note-note-a-009 button:has-text("Follow up")');
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "editor-protected-followup",
          "1440x900",
          "dark",
        );
        await page.click("#grove-editor-cancel");
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeHidden();
        await setTheme(page, "light");

        // Pagination "Load more" + HTTP 500 Retry state on /notes/.
        await page.route("**/api/libraries/lib-alpha/notes*", async (route) => {
          if (route.request().method() === "GET") {
            const url = new URL(route.request().url());
            if (!url.searchParams.has("limit")) {
              url.searchParams.set("limit", "2");
              await route.continue({ url: url.toString() });
              return;
            }
          }
          await route.continue();
        });
        await page.click('a[data-grove-notes-tab="active"]');
        await page.waitForURL("**/notes/");
        await waitForNotesLoaded(page);
        if ((await page.locator("#grove-notes-load-more").count()) > 0) {
          await page.click("#grove-notes-load-more");
          await waitForNotesLoaded(page);
        }
        await page.unroute("**/api/libraries/lib-alpha/notes*");

        let failed500Once = false;
        await page.route("**/api/libraries/lib-alpha/notes*", async (route) => {
          if (!failed500Once && route.request().method() === "GET") {
            failed500Once = true;
            await route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({
                error: {
                  code: "PERSISTENCE_ERROR",
                  message: "Simulated outage",
                },
              }),
            });
            return;
          }
          await route.continue();
        });
        await page.reload({ waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await pwExpect(
          page.locator('#grove-notes-list button:has-text("Retry")'),
        ).toBeVisible();
        await page.click('#grove-notes-list button:has-text("Retry")');
        await waitForNotesLoaded(page);
        await page.unroute("**/api/libraries/lib-alpha/notes*");

        // --- 5. D12 drafts + outage + D13 independent protection + 409 conflict ---
        await page.goto(`${service.url}/a/kb-aperture/`, {
          waitUntil: "networkidle",
        });
        await waitForPersonalReady(page);
        await sampleStationaryAction(
          page,
          `${browserName}-personal-note-editor`,
          () => page.click("#grove-add-note-btn"),
        );
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        await page.fill("#grove-editor-body", "Autosaved draft body test");
        await pwExpect(page.locator("#grove-editor-status")).toContainText(
          "Draft saved on this device",
        );
        await page.click("#grove-editor-cancel");
        await page.reload({ waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Recovered device draft",
        );
        await page.click(
          '#grove-personal-toast button:has-text("Resume draft")',
        );
        await pwExpect(page.locator("#grove-editor-body")).toHaveValue(
          "Autosaved draft body test",
        );

        // Simulate PUT /note-drafts returning 503 -> kept in memory, no static localStorage fallback.
        await page.route(
          "**/api/libraries/lib-alpha/note-drafts/*",
          async (route) => {
            if (route.request().method() === "PUT") {
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({
                  error: { code: "PERSISTENCE_ERROR", message: "Disk busy" },
                }),
              });
              return;
            }
            await route.continue();
          },
        );
        await page.fill("#grove-editor-body", "Kept in memory during outage");
        await pwExpect(page.locator("#grove-editor-status")).toContainText(
          "Save failed — input kept in memory",
        );
        const staticKeys = await page.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("grove:static:"),
          ),
        );
        expect(staticKeys).toHaveLength(0);
        await page.unroute("**/api/libraries/lib-alpha/note-drafts/*");
        await page.click("#grove-editor-discard");
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeHidden();

        // D13 independent protection on note-a-001 + inline unprotect confirm + 409 conflict.
        await page.click("#grove-nav-notes");
        await page.waitForURL("**/notes/");
        await waitForNotesLoaded(page);
        await page.click('#note-note-a-001 button:has-text("Edit")');
        await pwExpect(page.locator("#grove-note-editor-modal")).toBeVisible();
        await page.fill(
          "#grove-editor-body",
          "Unsaved edit while toggling protection",
        );
        await page.check("#grove-editor-keep-out");
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Agent Keep Out enabled",
        );
        await page.click("#grove-editor-cancel");

        const apiHeaders = await getSessionHeaders(service.url, "lib-alpha");
        const afterProt = (await (
          await fetch(
            `${service.url}/api/libraries/lib-alpha/notes/note-a-001`,
            {
              headers: apiHeaders,
            },
          )
        ).json()) as { agentKeepOut: boolean; body: string; revision: number };
        expect(afterProt.agentKeepOut).toBe(true);
        expect(afterProt.body).toBe(
          "How does slit height affect the vertical diffraction envelope?",
        );

        // Re-open, request removal, do NOT confirm yet, then confirm removal.
        await page.click('#note-note-a-001 button:has-text("Edit")');
        await page.locator("#grove-editor-keep-out").click();
        await pwExpect(
          page.locator("#grove-editor-confirm-unprotect"),
        ).toBeVisible();
        await page.click("#grove-editor-confirm-unprotect");
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Agent Keep Out removed",
        );

        // Force external concurrent edit -> 409 REVISION_CONFLICT dual-version comparison.
        const currentA1 = (await (
          await fetch(
            `${service.url}/api/libraries/lib-alpha/notes/note-a-001`,
            {
              headers: apiHeaders,
            },
          )
        ).json()) as { revision: number };
        const conflictPatchRes = await fetch(
          `${service.url}/api/libraries/lib-alpha/notes/note-a-001`,
          {
            method: "PATCH",
            headers: apiHeaders,
            body: JSON.stringify({
              operationId: "op-ext-conflict-1",
              expectedRevision: currentA1.revision,
              body: "External concurrent revision body.",
            }),
          },
        );
        expect(conflictPatchRes.status).toBe(200);
        await page.fill("#grove-editor-body", "My local conflicting edit.");
        await page.click("#grove-editor-save");
        await pwExpect(
          page.locator("#grove-editor-conflict-box"),
        ).toBeVisible();
        const cancelBox = await page
          .locator("#grove-editor-cancel")
          .boundingBox();
        const saveBox = await page.locator("#grove-editor-save").boundingBox();
        expect(cancelBox).not.toBeNull();
        expect(saveBox).not.toBeNull();
        expect(
          Math.abs(cancelBox!.height - saveBox!.height),
        ).toBeLessThanOrEqual(1);
        await captureAndAudit(
          page,
          browserName,
          "editor-conflict",
          "1440x900",
          "light",
        );
        await page.click("#grove-editor-discard");

        // --- 6. Tablet, Mobile 390x844 bottom sheet, 320x640 header & Focus Mode, Breakpoint edges, 200% zoom ---
        await page.goto(`${service.url}/a/kb-anchor-lab/`, {
          waitUntil: "networkidle",
        });
        await waitForPersonalReady(page);
        await pwExpect
          .poll(() =>
            page.locator("#grove-article-body mark.grove-hl-mark").count(),
          )
          .toBeGreaterThan(0);

        await page.setViewportSize({ width: 900, height: 1024 });
        await page
          .locator("#grove-article-body mark.grove-hl-mark")
          .first()
          .click();
        await pwExpect(page.locator("#grove-note-popover")).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "article-popover",
          "900x1024",
          "light",
        );
        await page.keyboard.press("Escape");

        await page.setViewportSize({ width: 390, height: 844 });
        await page
          .locator("#grove-article-body mark.grove-hl-mark")
          .first()
          .click();
        await pwExpect(
          page.locator("#grove-note-popover.is-sheet"),
        ).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "mobile-sheet",
          "390x844",
          "light",
        );
        await setTheme(page, "dark");
        await page
          .locator("#grove-article-body mark.grove-hl-mark")
          .first()
          .click();
        await pwExpect(
          page.locator("#grove-note-popover.is-sheet"),
        ).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "mobile-sheet",
          "390x844",
          "dark",
        );
        await page.keyboard.press("Escape");
        await setTheme(page, "light");

        // 320x640 header (8 icon buttons) + Focus Mode keeping Related Topics above fold.
        await page.setViewportSize({ width: 320, height: 640 });
        await page.waitForTimeout(100);
        await captureAndAudit(
          page,
          browserName,
          "mobile-320-header",
          "320x640",
          "light",
        );
        await page.click("#grove-focus-toggle");
        await page.waitForTimeout(120);
        await pwExpect(page.locator("#grove-inline-related")).toBeVisible();
        const relBox = await page
          .locator("#grove-inline-related")
          .boundingBox();
        expect(relBox).not.toBeNull();
        expect(relBox!.y).toBeLessThan(640);
        await setTheme(page, "dark");
        await captureAndAudit(
          page,
          browserName,
          "focus-320",
          "320x640",
          "dark",
        );
        await setTheme(page, "light");
        await page.click("#grove-focus-toggle");

        // Breakpoint edges overflow check.
        for (const [w, h] of [
          [759, 844],
          [760, 844],
          [761, 844],
          [1099, 900],
          [1100, 900],
          [1101, 900],
        ] as const) {
          await page.setViewportSize({ width: w, height: h });
          await page.waitForTimeout(60);
          const m = await auditMetrics(page);
          expect(
            m.overflowPx,
            `Overflow at ${String(w)}x${String(h)}: ${String(m.overflowPx)}px`,
          ).toBeLessThanOrEqual(1);
        }

        // 200% zoom equivalent viewport (720x450).
        await page.setViewportSize({ width: 720, height: 450 });
        await page.waitForTimeout(60);
        expect((await auditMetrics(page)).overflowPx).toBeLessThanOrEqual(1);

        // --- 7. V06 SSE build-error / build-ready preserve draft + D30 Detach & Reattach ---
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.click("#grove-add-note-btn");
        await page.fill(
          "#grove-editor-body",
          "Draft preserved across SSE events",
        );
        service.server.reportBuildError("SYNTH_ERR", "Synthetic build failure");
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Build error",
        );
        await pwExpect(page.locator("#grove-editor-body")).toHaveValue(
          "Draft preserved across SSE events",
        );
        service.server.updateBuildMeta({
          buildId: "build-sse-next",
          scopeId: service.buildResult.scopeId,
          changedArticleIds: ["kb-anchor-lab"],
        });
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Library updated",
        );
        await page.click("#grove-editor-discard");

        // Rebuild kb-anchor-lab removing the anchored phrase -> Detached toast + Reattach modal.
        writeFileSync(
          join(dirs.libAlphaDir, "content", "optics", "anchor-lab.md"),
          buildAnchorLabMarkdown(false),
        );
        const previewAlpha = getLibraryPreviewDir(dirs.groveHome, "lib-alpha");
        const rebuilt = await buildStaticSite({
          libraryDir: dirs.libAlphaDir,
          outDir: previewAlpha,
          mode: "full",
        });
        service.server.updateBuildMeta({
          buildId: rebuilt.buildId,
          scopeId: rebuilt.scopeId,
          changedArticleIds: ["kb-anchor-lab"],
          staticDir: previewAlpha,
        });
        await page.reload({ waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "could not be relocated",
        );
        await page.click('#grove-personal-toast button:has-text("Reattach")');
        await pwExpect(page.locator("#grove-reattach-modal")).toBeVisible();
        await captureAndAudit(
          page,
          browserName,
          "reattach-modal",
          "1440x900",
          "light",
        );
        await page
          .locator("#grove-reattach-modal button.grove-reattach-option")
          .first()
          .click();
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "original evidence preserved",
        );

        // --- 8. A -> B -> A rebind revokes SSE & clears stale Alpha UI ---
        const betaPreview = getLibraryPreviewDir(dirs.groveHome, "lib-beta");
        const betaBuild = await buildStaticSite({
          libraryDir: dirs.libBetaDir,
          outDir: betaPreview,
          mode: "full",
        });
        const betaBinding = await bindLibrary({
          libraryDir: dirs.libBetaDir,
          personalDir: dirs.persBetaDir,
          port: service.port,
          groveHome: dirs.groveHome,
        });
        const personalAssets = await buildPersonalReaderAssets();
        service.server.rebind(betaBinding, {
          buildId: betaBuild.buildId,
          scopeId: betaBuild.scopeId,
          staticDir: betaPreview,
          personalAssets,
        });
        await pwExpect(page.locator("#grove-personal-toast")).toContainText(
          "Binding changed",
        );
        await page.goto(`${service.url}/notes/`, { waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await waitForNotesLoaded(page);
        const betaNotesText = await page
          .locator("#grove-notes-list")
          .innerText();
        expect(betaNotesText).toContain("Beta personal note");
        expect(betaNotesText).not.toContain("slit height");

        // Rebind back to Alpha -> Alpha notes return.
        const alphaBinding2 = await bindLibrary({
          libraryDir: dirs.libAlphaDir,
          personalDir: dirs.persAlphaDir,
          port: service.port,
          groveHome: dirs.groveHome,
        });
        service.server.rebind(alphaBinding2, {
          buildId: rebuilt.buildId,
          scopeId: rebuilt.scopeId,
          staticDir: previewAlpha,
          personalAssets,
        });
        await page.goto(`${service.url}/notes/`, { waitUntil: "networkidle" });
        await waitForPersonalReady(page);
        await waitForNotesLoaded(page);
        const alphaNotesText = await page
          .locator("#grove-notes-list")
          .innerText();
        expect(alphaNotesText).toContain("External concurrent revision body.");

        expect(pageErrors).toEqual([]);
        const unexpectedConsole = consoleErrors.filter(
          (e) =>
            !e.includes("Simulated outage") &&
            !e.includes("500") &&
            !e.includes("503") &&
            !e.includes("Failed to load resource") &&
            !e.includes("ERR_FAILED") &&
            !e.includes("409"),
        );
        expect(unexpectedConsole).toEqual([]);
      } finally {
        await browser.close();
        await service.close();
      }
    }, 180_000);
  });
}

runSuiteForBrowser("chromium");
runSuiteForBrowser("webkit");

afterAll(() => {
  writeFileSync(
    join(EVIDENCE_DIR, "summary.json"),
    JSON.stringify(
      {
        candidateId: "m3-03-20261230-v3",
        captures,
        motionResults,
        v03RealMobileKeyboard:
          "Blocked (desktop Playwright emulation only; real device or iOS/Android simulator session required)",
      },
      null,
      2,
    ),
  );
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});
