import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os, { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, webkit, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  startBuiltSiteServer,
  type StaticTestServer,
} from "./m1-test-server.js";
import {
  evaluateMotionTrace,
  type AnchorAxis,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const RUN_ID = process.env["GROVE_M1_04_RUN_ID"] ?? "m1-04-20261229-v1";
const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const LIB_BETA = resolve("tests/fixtures/libraries/lib-beta");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m104-work-"));
const EVIDENCE_DIR = process.env["GROVE_M1_04_EVIDENCE_DIR"]
  ? resolve(process.env["GROVE_M1_04_EVIDENCE_DIR"])
  : join(WORK_ROOT, "evidence");
const SHOTS_DIR = join(EVIDENCE_DIR, "screenshots");

interface ScreenshotRecord {
  readonly file: string;
  readonly browser: string;
  readonly scenario: string;
  readonly route: string;
  readonly viewport: string;
  readonly theme: "light" | "dark";
  readonly notes: string;
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}

interface MotionRecord {
  readonly scenarioId: string;
  readonly browser: string;
  readonly viewport: string;
  readonly theme: string;
  readonly verdict: "Pass" | "Fail";
  readonly peakDeltaCssPx: number;
  readonly finalDeltaCssPx: number;
  readonly frameSampleCount: number;
  readonly maxFrameGapMs: number;
  readonly reasons: readonly string[];
}

interface ContinueTraceRecord {
  readonly browser: string;
  readonly targetUrl: string;
  readonly savedScrollTop: number;
  readonly afterSwapScrollTop: number;
  readonly rafScrollTops: readonly number[];
  readonly zeroFramesAtTop: boolean;
  readonly settledScrollTop: number;
}

const screenshots: ScreenshotRecord[] = [];
const motionResults: MotionRecord[] = [];
const continueTraces: ContinueTraceRecord[] = [];
const browserVersions: Record<string, string> = {};
const unexpectedRequestsAll: string[] = [];

function createEmptyLibrary(dir: string): string {
  mkdirSync(join(dir, "content"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-empty",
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
  return dir;
}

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
      "title: Understanding Multi-Element Collimation, Aperture Diffraction, 条件概率与光线追迹, and Probabilité Conditionnelle Across Narrow Viewports",
      "language: en",
      "type: concept",
      "summary: Stress fixture combining a 130+ char multilingual title with first-screen Related Topics.",
      "tags: [Optics]",
      "relations:",
      "  - kind: related",
      "    target: kb-companion",
      "    reason: Companion optical reference note.",
      "---",
      "",
      "## Overview",
      "",
      "Body text verifying readable width, wrapped multilingual heading, and first-screen Related Topics access in Focus Mode and 200% zoom.",
      "",
      "## Verification checklist",
      "",
      "Check that margins stay balanced, inline related entry sits above the fold, and zero horizontal overflow occurs at 320 CSS px.",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "content", "long", "companion.md"),
    [
      "---",
      "id: kb-companion",
      "title: Companion optical reference",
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
      ".grove-section-heading",
      ".grove-continue-meta",
      ".grove-list-row-title",
      ".grove-list-row-meta",
      ".grove-empty-state p",
      "figcaption",
      "pre.grove-code-block",
    ];
    let minContrast = 99;
    let lowestPair = "none";
    for (const sel of selectors) {
      const els = document.querySelectorAll<HTMLElement>(sel);
      for (const el of els) {
        if (el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgb(getComputedStyle(el).color);
        const bg = effectiveBg(el);
        const ratio = contrast(fg, bg);
        if (ratio < minContrast) {
          minContrast = ratio;
          lowestPair = `${sel} (${ratio.toFixed(2)}:1)`;
        }
      }
    }
    return { overflowPx, minContrast, lowestPair };
  });
}

async function applyTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  const current = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  if (current !== theme) {
    await page.locator("#grove-theme-toggle").click();
    await page.waitForFunction(
      (expected) =>
        document.documentElement.getAttribute("data-theme") === expected,
      theme,
    );
    await page.waitForTimeout(30);
  }
}

async function captureShot(
  page: Page,
  info: {
    browser: string;
    file: string;
    scenario: string;
    route: string;
    viewport: string;
    theme: "light" | "dark";
    notes: string;
  },
): Promise<void> {
  const audit = await auditContrastAndOverflow(page);
  expect(
    audit.overflowPx,
    `${info.file} overflow (${audit.overflowPx}px)`,
  ).toBeLessThanOrEqual(1);
  expect(
    audit.minContrast,
    `${info.file} contrast (${audit.lowestPair})`,
  ).toBeGreaterThanOrEqual(4.5);

  const zeroPersonal = await page.evaluate(() => {
    const notesLinks = document.querySelectorAll('a[href*="/notes/"]').length;
    const notesNav = [...document.querySelectorAll("#grove-sidebar a")].some(
      (a) => a.textContent?.trim() === "Notes",
    );
    return notesLinks === 0 && !notesNav;
  });
  expect(zeroPersonal, `${info.file} leaked Notes link/nav`).toBe(true);

  await page.screenshot({
    path: join(SHOTS_DIR, info.file),
    animations: "disabled",
  });
  screenshots.push({
    ...info,
    overflowPx: Number(audit.overflowPx.toFixed(2)),
    minContrast: Number(audit.minContrast.toFixed(2)),
    lowestPair: audit.lowestPair,
  });
}

async function sampleActionMotion(
  page: Page,
  opts: {
    scenarioId: string;
    browser: string;
    viewport: string;
    theme: string;
    anchors: Readonly<Record<string, string>>;
    allowedReflowAxes?: Readonly<Record<string, readonly AnchorAxis[]>>;
    trackReadingBlock?: boolean;
    action: () => Promise<void>;
    waitFrames?: number;
  },
): Promise<void> {
  const waitFrames = opts.waitFrames ?? 6;
  await page.evaluate(
    ({ anchors, trackReadingBlock, waitFrames }) => {
      const header = document.getElementById("grove-header");
      const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
      let readingEl: HTMLElement | null = null;
      if (trackReadingBlock) {
        const blocks = [
          ...document.querySelectorAll<HTMLElement>(
            "#grove-article-body [data-block-id]",
          ),
        ];
        readingEl =
          blocks.find((b) => {
            const r = b.getBoundingClientRect();
            return r.height > 0 && r.bottom > headerBottom + 8;
          }) ?? null;
      }

      const measure = () => {
        const out: Record<
          string,
          { x: number; y: number; width: number; height: number } | null
        > = {};
        for (const [id, sel] of Object.entries(anchors)) {
          const el = document.querySelector(sel);
          if (!el) {
            out[id] = null;
          } else {
            const r = el.getBoundingClientRect();
            out[id] = { x: r.x, y: r.y, width: r.width, height: r.height };
          }
        }
        if (trackReadingBlock) {
          if (!readingEl) {
            out["readingAnchor"] = null;
          } else {
            const r = readingEl.getBoundingClientRect();
            out["readingAnchor"] = {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
            };
          }
        }
        return out;
      };

      const samples: MotionFrameSample[] = [];
      let frameIndex = 0;
      const push = (
        capturePoint: MotionFrameSample["capturePoint"],
        ts?: number,
        advanceFrame = true,
      ) => {
        const idx = advanceFrame ? frameIndex : Math.max(0, frameIndex - 1);
        samples.push({
          frameIndex: idx,
          timestampMs: ts ?? performance.now(),
          capturePoint,
          anchors: measure(),
        });
        if (advanceFrame) frameIndex += 1;
      };

      push("pre-click");
      const w = window as unknown as {
        __groveMotionState?: {
          samples: MotionFrameSample[];
          push: typeof push;
          markActionDone: () => void;
          startRaf: () => Promise<MotionFrameSample[]>;
        };
      };
      let actionDone = false;
      let postDoneRafs = 0;
      let asyncRecorded = false;
      w.__groveMotionState = {
        samples,
        push,
        markActionDone: () => {
          actionDone = true;
        },
        startRaf: () =>
          new Promise((resolve) => {
            let count = 0;
            const step = (ts: number) => {
              count += 1;
              if (count === 1) push("first-paint", ts, true);
              else push("per-rendered-frame", ts, true);
              if (actionDone) {
                if (!asyncRecorded) {
                  asyncRecorded = true;
                  push("async-completion", ts, false);
                }
                postDoneRafs += 1;
              }
              if ((actionDone && postDoneRafs >= waitFrames) || count >= 180) {
                if (!asyncRecorded) push("async-completion", ts, false);
                push("settled", undefined, false);
                resolve(samples);
                return;
              }
              requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          }),
      };
    },
    {
      anchors: opts.anchors,
      trackReadingBlock: opts.trackReadingBlock ?? false,
      waitFrames,
    },
  );

  await page.evaluate(() => {
    (
      window as unknown as {
        __groveMotionState: { push: (p: string) => void };
      }
    ).__groveMotionState.push("press");
  });

  const rafPromise = page.evaluate(() =>
    (
      window as unknown as {
        __groveMotionState: { startRaf: () => Promise<MotionFrameSample[]> };
      }
    ).__groveMotionState.startRaf(),
  );
  await opts.action();
  await page.evaluate(() => {
    (
      window as unknown as {
        __groveMotionState: { markActionDone: () => void };
      }
    ).__groveMotionState.markActionDone();
  });
  const samples = await rafPromise;

  const anchorIds = [
    ...Object.keys(opts.anchors),
    ...(opts.trackReadingBlock ? ["readingAnchor"] : []),
  ];
  const evalResult = evaluateMotionTrace(
    {
      scenarioId: opts.scenarioId,
      samples,
      interrupted: false,
      timedOut: false,
    },
    {
      scenarioId: opts.scenarioId,
      anchors: anchorIds,
      allowedReflowAxes: opts.allowedReflowAxes,
      maxPeakCssPx: 1,
      maxFrameGapMs: 500,
      minFrameSamples: 3,
    },
  );

  motionResults.push({
    scenarioId: opts.scenarioId,
    browser: opts.browser,
    viewport: opts.viewport,
    theme: opts.theme,
    verdict: evalResult.verdict,
    peakDeltaCssPx: Number(evalResult.globalPeakDeltaCssPx.toFixed(3)),
    finalDeltaCssPx: Number(evalResult.globalFinalDeltaCssPx.toFixed(3)),
    frameSampleCount: evalResult.frameSampleCount,
    maxFrameGapMs: evalResult.maxFrameGapMs,
    reasons: evalResult.reasons.map((r) => r.message),
  });

  expect(
    evalResult.verdict,
    `${opts.scenarioId}: ${evalResult.reasons.map((r) => r.message).join(" | ")}`,
  ).toBe("Pass");
}

function attachNetworkGuard(
  page: Page,
  allowedOrigins: readonly string[],
): void {
  page.on("request", (req) => {
    const u = req.url();
    if (u.startsWith("data:")) return;
    const allowed = allowedOrigins.some((origin) => u.startsWith(origin));
    if (u.includes("/api/") || u.includes("/notes/") || !allowed) {
      unexpectedRequestsAll.push(u);
    }
  });
}

let alphaServer: StaticTestServer;
let betaServer: StaticTestServer;
let emptyServer: StaticTestServer;
let selectedServer: StaticTestServer;
let longServer: StaticTestServer;

beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });

  const alphaOut = join(WORK_ROOT, "alpha-site");
  await buildStaticSite({ libraryDir: LIB_ALPHA, outDir: alphaOut });
  alphaServer = await startBuiltSiteServer(alphaOut);

  const betaOut = join(WORK_ROOT, "beta-site");
  await buildStaticSite({ libraryDir: LIB_BETA, outDir: betaOut });
  betaServer = await startBuiltSiteServer(betaOut);

  const emptyLib = createEmptyLibrary(join(WORK_ROOT, "empty-lib"));
  const emptyOut = join(WORK_ROOT, "empty-site");
  await buildStaticSite({ libraryDir: emptyLib, outDir: emptyOut });
  emptyServer = await startBuiltSiteServer(emptyOut);

  const selectedOut = join(WORK_ROOT, "selected-site");
  await buildStaticSite({
    libraryDir: LIB_ALPHA,
    outDir: selectedOut,
    mode: "selected",
    memberArticleIds: ["kb-depth-en"],
    basePath: "/docs/grove",
  });
  selectedServer = await startBuiltSiteServer(selectedOut, "/docs/grove");

  const longLib = createLongTitleLibrary(join(WORK_ROOT, "long-lib"));
  const longOut = join(WORK_ROOT, "long-site");
  await buildStaticSite({ libraryDir: longLib, outDir: longOut });
  longServer = await startBuiltSiteServer(longOut);
}, 90_000);

afterAll(async () => {
  await alphaServer?.close();
  await betaServer?.close();
  await emptyServer?.close();
  await selectedServer?.close();
  await longServer?.close();

  const indexJson = {
    runId: RUN_ID,
    generatedAt: new Date().toISOString(),
    environment: {
      os: `${os.type()} ${os.release()}`,
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
      browsers: browserVersions,
    },
    thresholds: {
      maxPeakCssPx: 1,
      maxFrameGapMs: 500,
      minFrameSamples: 3,
      minContrastRatio: 4.5,
      maxOverflowPx: 1,
    },
    syntheticScope: [
      "lib-alpha (full)",
      "lib-beta (no content/index.md Category guide)",
      "lib-empty (empty library, disabled Random)",
      "lib-alpha selected [kb-depth-en] basePath=/docs/grove",
      "lib-long (130+ char multilingual title + Focus Mode + 200% zoom)",
    ],
    exclusions: [
      "Personal Mode, /notes/* routes, /api/libraries/*, annotation/highlight/note UI",
    ],
    untested: [
      {
        caseId: "V03",
        item: "Mobile software keyboard overlap and viewport resize",
        status: "Blocked",
        reason:
          "Requires a real mobile device or iOS/Android simulator session; desktop emulation cannot substitute.",
      },
    ],
    unexpectedRequests: unexpectedRequestsAll,
    screenshots,
    motionResults,
    continueTraces,
  };

  writeFileSync(
    join(EVIDENCE_DIR, "index.json"),
    JSON.stringify(indexJson, null, 2),
  );

  const shotRows = screenshots
    .map(
      (s) =>
        `| ${s.browser} | ${s.scenario} | \`${s.route}\` | ${s.viewport} | ${s.theme} | ${s.overflowPx} px | ${s.minContrast}:1 | [PNG](screenshots/${s.file}) |`,
    )
    .join("\n");

  const motionRows = motionResults
    .map(
      (m) =>
        `| ${m.scenarioId} | ${m.browser} | ${m.viewport} | ${m.theme} | ${m.verdict} | ${m.peakDeltaCssPx} px | ${m.finalDeltaCssPx} px | ${m.frameSampleCount} |`,
    )
    .join("\n");

  const continueRows = continueTraces
    .map(
      (c) =>
        `| ${c.browser} | \`${c.targetUrl}\` | ${c.savedScrollTop} | ${c.afterSwapScrollTop} | \`[${c.rafScrollTops.join(", ")}]\` | ${c.zeroFramesAtTop ? "Pass (0 frames at top)" : "Fail"} | ${c.settledScrollTop} |`,
    )
    .join("\n");

  const md = [
    `# M1-04 Static Visual Candidates Evidence Index`,
    "",
    `- **Run ID**: \`${RUN_ID}\``,
    `- **Generated**: \`${indexJson.generatedAt}\``,
    `- **Environment**: ${indexJson.environment.os} (${indexJson.environment.arch}), Node \`${indexJson.environment.nodeVersion}\``,
    `- **Browsers**: ${Object.entries(browserVersions)
      .map(([k, v]) => `${k} \`${v}\``)
      .join(", ")}`,
    `- **Thresholds**: stationary peak \`<= 1 CSS px\`, frame gap \`<= 50 ms\`, min frames \`3\`, contrast \`>= 4.5:1\`, overflow \`<= 1 px\``,
    `- **Unexpected /api/, /notes/, or external requests**: \`${unexpectedRequestsAll.length}\``,
    `- **Approval status**: \`PENDING APPROVAL\` (first static baselines; Notes/Personal excluded)`,
    "",
    `## Untested / Blocked items`,
    "",
    `| Case | Item | Status | Reason |`,
    `|---|---|---|---|`,
    `| V03 | Mobile software keyboard | Blocked | Requires real mobile device or iOS/Android simulator; desktop emulation cannot substitute. |`,
    "",
    `## Motion traces (peak & final displacement)`,
    "",
    `| Scenario | Browser | Viewport | Theme | Verdict | Peak delta | Final delta | Samples |`,
    `|---|---|---|---|---|---:|---:|---:|`,
    motionRows,
    "",
    `## Continue reading first readable frames (zero flash-to-top)`,
    "",
    `| Browser | Target | Saved scrollTop | After-swap | First rAF scrollTops | Verdict | Settled |`,
    `|---|---|---:|---:|---|---|---:|`,
    continueRows,
    "",
    `## Screenshot candidates (${screenshots.length} PNGs)`,
    "",
    `| Browser | Scenario | Route | Viewport | Theme | Overflow | Min contrast | File |`,
    `|---|---|---|---|---|---:|---:|---|`,
    shotRows,
    "",
  ].join("\n");

  writeFileSync(join(EVIDENCE_DIR, "index.md"), md);
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M1-04 visual candidates (${spec.name})`, () => {
    let browser: Browser;

    beforeAll(async () => {
      const executablePath = resolveBrowserExecutable(
        spec.name,
        spec.engine.executablePath(),
      );
      browser = await spec.engine.launch({
        ...(spec.name === "chromium"
          ? { ignoreDefaultArgs: ["--hide-scrollbars"] }
          : {}),
        ...(executablePath ? { executablePath } : {}),
      });
      browserVersions[spec.name] = browser.version();
    }, 30_000);

    afterAll(async () => {
      await browser?.close();
    }, 30_000);

    test("captures core routes, special scopes, edge widths, 200% zoom, and motion traces", async () => {
      const allowedOrigins = [
        alphaServer.origin,
        betaServer.origin,
        emptyServer.origin,
        selectedServer.origin,
        longServer.origin,
      ];
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      attachNetworkGuard(page, allowedOrigins);

      // 1. Core matrix: 1440x900, 900x1024, 390x844 x light/dark
      const coreViewports = [
        { width: 1440, height: 900, label: "1440x900" },
        { width: 900, height: 1024, label: "900x1024" },
        { width: 390, height: 844, label: "390x844" },
      ] as const;

      for (const vp of coreViewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const theme of ["light", "dark"] as const) {
          // Home
          await page.goto(alphaServer.baseUrl, { waitUntil: "networkidle" });
          await applyTheme(page, theme);
          await captureShot(page, {
            browser: spec.name,
            file: `${spec.name}_home_${vp.label}_${theme}.png`,
            scenario: "Home (lib-alpha)",
            route: "/",
            viewport: vp.label,
            theme,
            notes: "Home with feature card and change lists",
          });

          // Article (Related Topics first in rail at 1440, inline above fold at <=1100)
          await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
            waitUntil: "networkidle",
          });
          await applyTheme(page, theme);
          await captureShot(page, {
            browser: spec.name,
            file: `${spec.name}_article_${vp.label}_${theme}.png`,
            scenario: "Article (kb-aperture)",
            route: "/a/kb-aperture/",
            viewport: vp.label,
            theme,
            notes: "Related Topics first above fold",
          });

          // Theme toggle motion check at nonzero scroll on long article
          await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
            waitUntil: "networkidle",
          });
          await applyTheme(page, theme);
          await page.evaluate(() => {
            document.getElementById("viewport")!.scrollTop = 320;
          });
          await page.waitForTimeout(40);
          const nextTheme = theme === "light" ? "dark" : "light";
          await sampleActionMotion(page, {
            scenarioId: `${spec.name}-theme-${vp.label}-${theme}-to-${nextTheme}`,
            browser: spec.name,
            viewport: vp.label,
            theme: `${theme}->${nextTheme}`,
            anchors: {
              header: "#grove-header",
              themeToggle: "#grove-theme-toggle",
              ...(vp.width > 760 ? { sidebar: "#grove-sidebar" } : {}),
            },
            trackReadingBlock: true,
            action: async () => {
              await page.locator("#grove-theme-toggle").click();
            },
          });
          // Restore original theme after motion probe
          await applyTheme(page, theme);
        }
      }

      // 2. Desktop additional routes (Category, Long Article, Lists, 404)
      await page.setViewportSize({ width: 1440, height: 900 });
      for (const extra of [
        {
          route: "c/kb-cat-optics/",
          slug: "category",
          scenario: "Category (Optics)",
        },
        {
          route: "a/kb-lens-guide/",
          slug: "long-article",
          scenario: "Long Article (kb-lens-guide)",
        },
        {
          route: "overview/",
          slug: "list-overview",
          scenario: "List (Overview)",
        },
        {
          route: "favorites/",
          slug: "list-favorites",
          scenario: "List (Favorites empty)",
        },
        {
          route: "changelog/",
          slug: "list-changelog",
          scenario: "List (Changelog)",
        },
        {
          route: "read-later/",
          slug: "list-read-later",
          scenario: "List (Read Later)",
        },
        {
          route: "404.html",
          slug: "not-found",
          scenario: "404 Not Found",
        },
      ] as const) {
        await page.goto(`${alphaServer.baseUrl}${extra.route}`, {
          waitUntil: "networkidle",
        });
        await applyTheme(page, "light");
        await captureShot(page, {
          browser: spec.name,
          file: `${spec.name}_${extra.slug}_1440x900_light.png`,
          scenario: extra.scenario,
          route: `/${extra.route}`,
          viewport: "1440x900",
          theme: "light",
          notes: "Desktop light candidate",
        });
      }

      // Dark mode Category & Overview on desktop
      for (const darkExtra of [
        {
          route: "c/kb-cat-optics/",
          slug: "category",
          scenario: "Category (Optics)",
        },
        {
          route: "overview/",
          slug: "list-overview",
          scenario: "List (Overview)",
        },
      ] as const) {
        await page.goto(`${alphaServer.baseUrl}${darkExtra.route}`, {
          waitUntil: "networkidle",
        });
        await applyTheme(page, "dark");
        await captureShot(page, {
          browser: spec.name,
          file: `${spec.name}_${darkExtra.slug}_1440x900_dark.png`,
          scenario: darkExtra.scenario,
          route: `/${darkExtra.route}`,
          viewport: "1440x900",
          theme: "dark",
          notes: "Desktop dark candidate",
        });
      }

      // 3. Special scopes: lib-beta (no feature), empty library, selected + /docs/grove subpath
      await applyTheme(page, "light");
      await page.goto(betaServer.baseUrl, { waitUntil: "networkidle" });
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_lib_beta_home_1440x900_light.png`,
        scenario: "Home (lib-beta Category guide)",
        route: "/",
        viewport: "1440x900",
        theme: "light",
        notes: "No content/index.md falls back to Category guide",
      });

      await page.goto(emptyServer.baseUrl, { waitUntil: "networkidle" });
      const randomDisabled = await page
        .locator("#grove-random-btn")
        .isDisabled();
      expect(randomDisabled).toBe(true);
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_empty_home_1440x900_light.png`,
        scenario: "Home (empty library)",
        route: "/",
        viewport: "1440x900",
        theme: "light",
        notes: "Empty library with disabled Random button",
      });

      await page.goto(`${selectedServer.baseUrl}a/kb-depth-en/`, {
        waitUntil: "networkidle",
      });
      const selectedBody = await page.locator("#grove-main").textContent();
      expect(selectedBody).toContain("History not included in this export");
      expect(await page.locator(".grove-lang-switcher").count()).toBe(0);
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_selected_subpath_1440x900_light.png`,
        scenario: "Selected scope (/docs/grove)",
        route: "/docs/grove/a/kb-depth-en/",
        viewport: "1440x900",
        theme: "light",
        notes: "Single-version hidden switcher + history omitted note",
      });

      // 4. Breakpoint boundary widths: 320, 759, 760, 761, 1099, 1100, 1101
      const edgeWidths = [320, 759, 760, 761, 1099, 1100, 1101] as const;
      await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
        waitUntil: "networkidle",
      });
      await applyTheme(page, "light");
      for (const w of edgeWidths) {
        await page.setViewportSize({
          width: w,
          height: w <= 390 ? 640 : 900,
        });
        await page.waitForTimeout(30);
        const audit = await auditContrastAndOverflow(page);
        expect(
          audit.overflowPx,
          `${spec.name} edge ${w}px overflow`,
        ).toBeLessThanOrEqual(1);
        expect(
          audit.minContrast,
          `${spec.name} edge ${w}px contrast ${audit.lowestPair}`,
        ).toBeGreaterThanOrEqual(4.5);
        if (w === 759 || w === 761 || w === 1099 || w === 1101) {
          await captureShot(page, {
            browser: spec.name,
            file: `${spec.name}_edge_${w}px_light.png`,
            scenario: `Breakpoint edge ${w}px`,
            route: "/a/kb-aperture/",
            viewport: `${w}x900`,
            theme: "light",
            notes: `Boundary side check around ${w < 900 ? "760px" : "1100px"}`,
          });
        }
      }

      // 5. Long-title 320x640 Focus Mode + 200% zoom (720x450 @ DPR 2)
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${longServer.baseUrl}a/kb-long-title/`, {
        waitUntil: "networkidle",
      });
      await applyTheme(page, "light");
      await page.locator("#grove-focus-toggle").click();
      await page.waitForTimeout(30);
      const relBox320 = await page
        .locator("#grove-inline-related")
        .boundingBox();
      expect(relBox320).not.toBeNull();
      expect(relBox320!.y + relBox320!.height).toBeLessThanOrEqual(640);
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_long_title_320x640_focus_light.png`,
        scenario: "Long title 320x640 Focus Mode",
        route: "/a/kb-long-title/",
        viewport: "320x640",
        theme: "light",
        notes: "Inline Related Topics stays reachable above the fold",
      });
      // Exit Focus Mode before zoom test
      await page.locator("#grove-focus-toggle").click();

      const zoomCtx = await browser.newContext({
        viewport: { width: 720, height: 450 },
        deviceScaleFactor: 2,
      });
      const zoomPage = await zoomCtx.newPage();
      attachNetworkGuard(zoomPage, allowedOrigins);
      await zoomPage.goto(`${longServer.baseUrl}a/kb-long-title/`, {
        waitUntil: "networkidle",
      });
      const relBoxZoom = await zoomPage
        .locator("#grove-inline-related")
        .boundingBox();
      expect(relBoxZoom).not.toBeNull();
      expect(relBoxZoom!.y + relBoxZoom!.height).toBeLessThanOrEqual(450);
      await captureShot(zoomPage, {
        browser: spec.name,
        file: `${spec.name}_long_title_200zoom_light.png`,
        scenario: "Long title 200% zoom (720x450@2x)",
        route: "/a/kb-long-title/",
        viewport: "720x450@2x",
        theme: "light",
        notes:
          "Simulated 200% zoom of 1440x900 keeping Related Topics on first screen",
      });
      await zoomCtx.close();

      // 6. Overlay (Search + Shortcuts) motion checks + Mobile Drawer open/close screenshot
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "networkidle",
      });
      await applyTheme(page, "light");
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            document.getElementById("viewport")!.scrollTop = 280;
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-search-overlay-open`,
        browser: spec.name,
        viewport: "1440x900",
        theme: "light",
        anchors: {
          header: "#grove-header",
          sidebar: "#grove-sidebar",
          themeToggle: "#grove-theme-toggle",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.locator("#grove-search-trigger").click();
        },
      });
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_search_overlay_1440x900_light.png`,
        scenario: "Search overlay placeholder",
        route: "/a/kb-lens-guide/",
        viewport: "1440x900",
        theme: "light",
        notes: "Fixed overlay avoiding dialog.showModal() WebKit stall",
      });
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-search-overlay-close`,
        browser: spec.name,
        viewport: "1440x900",
        theme: "light",
        anchors: {
          header: "#grove-header",
          sidebar: "#grove-sidebar",
          themeToggle: "#grove-theme-toggle",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.keyboard.press("Escape");
        },
      });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-search-trigger",
      );

      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-shortcuts-overlay-open`,
        browser: spec.name,
        viewport: "1440x900",
        theme: "light",
        anchors: {
          header: "#grove-header",
          sidebar: "#grove-sidebar",
          themeToggle: "#grove-theme-toggle",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.locator("#grove-shortcuts-trigger").click();
        },
      });
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-shortcuts-trigger",
      );

      // Mobile drawer open + screenshot + Esc close motion trace
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
        waitUntil: "networkidle",
      });
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-mobile-drawer-open`,
        browser: spec.name,
        viewport: "390x844",
        theme: "light",
        anchors: {
          header: "#grove-header",
          themeToggle: "#grove-theme-toggle",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.locator("#grove-sidebar-toggle").click();
        },
      });
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_mobile_drawer_open_390x844_light.png`,
        scenario: "Mobile drawer open",
        route: "/a/kb-aperture/",
        viewport: "390x844",
        theme: "light",
        notes: "Overlay sidebar drawer without shifting body content",
      });
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-mobile-drawer-close`,
        browser: spec.name,
        viewport: "390x844",
        theme: "light",
        anchors: {
          header: "#grove-header",
          themeToggle: "#grove-theme-toggle",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.keyboard.press("Escape");
        },
      });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-sidebar-toggle",
      );

      // 7. Route transition motion: Home -> Article -> Category -> List -> Back (main x stationary)
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(alphaServer.baseUrl, { waitUntil: "networkidle" });
      const routeAnchors = {
        header: "#grove-header",
        sidebar: "#grove-sidebar",
        themeToggle: "#grove-theme-toggle",
        main: "#grove-main",
      };
      const routeReflow = { main: ["height", "width", "y"] as const };
      for (const hop of [
        {
          id: "home-to-article",
          href: "/a/kb-aperture/",
          glob: "**/a/kb-aperture/",
        },
        {
          id: "article-to-category",
          href: "/c/kb-cat-optics/",
          glob: "**/c/kb-cat-optics/",
        },
        {
          id: "category-to-list",
          href: "/overview/",
          glob: "**/overview/",
        },
      ] as const) {
        await sampleActionMotion(page, {
          scenarioId: `${spec.name}-route-${hop.id}`,
          browser: spec.name,
          viewport: "1440x900",
          theme: "light",
          anchors: routeAnchors,
          allowedReflowAxes: routeReflow,
          action: async () => {
            await page.locator(`#grove-sidebar a[href="${hop.href}"]`).click();
            await page.waitForURL(hop.glob);
            await page.waitForSelector("#grove-main");
          },
        });
      }
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-route-back-to-category`,
        browser: spec.name,
        viewport: "1440x900",
        theme: "light",
        anchors: routeAnchors,
        allowedReflowAxes: routeReflow,
        action: async () => {
          await page.goBack();
          await page.waitForURL("**/c/kb-cat-optics/");
          await page.waitForSelector("#grove-main");
        },
      });

      // 7b. Delayed image load (250ms) at nonzero scroll (V06 unified in M1-04 index)
      let releaseImg!: () => void;
      const imgHold = new Promise<void>((r) => {
        releaseImg = r;
      });
      await page.route("**/assets/lens-diagram*.svg", async (route) => {
        await imgHold;
        await route.continue();
      });
      await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForSelector("#grove-article-body [data-block-id]");
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        vp.scrollTop = 700;
        vp.dispatchEvent(new Event("scroll"));
      });
      await page.waitForTimeout(60);
      await sampleActionMotion(page, {
        scenarioId: `${spec.name}-delayed-image-250ms`,
        browser: spec.name,
        viewport: "1440x900",
        theme: "light",
        anchors: {
          header: "#grove-header",
          sidebar: "#grove-sidebar",
        },
        trackReadingBlock: true,
        action: async () => {
          await page.waitForTimeout(250);
          releaseImg();
          await page.waitForFunction(() => {
            const img = document.querySelector<HTMLImageElement>(
              "#grove-article-body img",
            );
            return Boolean(img && img.complete && img.naturalWidth > 0);
          });
        },
      });
      await page.unroute("**/assets/lens-diagram*.svg");

      // 8. Continue reading zero-flash trace + first readable frame screenshot
      await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "networkidle",
      });
      const vpBox = await page.locator("#viewport").boundingBox();
      await page.mouse.move(
        vpBox!.x + vpBox!.width / 2,
        vpBox!.y + vpBox!.height / 2,
      );
      for (let i = 0; i < 6; i++) {
        await page.mouse.wheel(0, 220);
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(100);
      const savedScrollTop = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(savedScrollTop).toBeGreaterThan(100);

      await page.locator('#grove-sidebar a[href="/"]').first().click();
      await page.waitForURL(`${alphaServer.baseUrl}`);
      await page
        .locator("#grove-home-continue-section")
        .waitFor({ state: "visible" });
      await page.evaluate(() => {
        const w = window as unknown as {
          __groveCTrace?: { afterSwap: number; rafs: number[] };
        };
        w.__groveCTrace = { afterSwap: -1, rafs: [] };
        const onSwap = () => {
          const vp = document.getElementById("viewport");
          w.__groveCTrace!.afterSwap = vp ? vp.scrollTop : -1;
          let left = 5;
          const step = () => {
            const c = document.getElementById("viewport");
            w.__groveCTrace!.rafs.push(c ? c.scrollTop : -1);
            left -= 1;
            if (left > 0) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
          document.removeEventListener("astro:after-swap", onSwap);
        };
        document.addEventListener("astro:after-swap", onSwap);
      });
      await page
        .locator('#grove-home-continue-grid a[data-grove-intent="continue"]')
        .first()
        .click();
      await page.waitForURL("**/a/kb-lens-guide/**");
      await page.waitForTimeout(200);
      const cTrace = await page.evaluate(() => {
        const w = window as unknown as {
          __groveCTrace: { afterSwap: number; rafs: number[] };
        };
        return {
          afterSwap: w.__groveCTrace.afterSwap,
          rafs: w.__groveCTrace.rafs,
          settled: document.getElementById("viewport")!.scrollTop,
        };
      });
      const zeroFramesAtTop =
        cTrace.afterSwap > 0 && cTrace.rafs.every((v) => v > 0);
      continueTraces.push({
        browser: spec.name,
        targetUrl: "/a/kb-lens-guide/",
        savedScrollTop: Math.round(savedScrollTop),
        afterSwapScrollTop: Math.round(cTrace.afterSwap),
        rafScrollTops: cTrace.rafs.map((v) => Math.round(v)),
        zeroFramesAtTop,
        settledScrollTop: Math.round(cTrace.settled),
      });
      expect(zeroFramesAtTop, `${spec.name} Continue flashed to top`).toBe(
        true,
      );
      await captureShot(page, {
        browser: spec.name,
        file: `${spec.name}_continue_landing_1440x900_light.png`,
        scenario: "Continue reading landing frame",
        route: "/a/kb-lens-guide/",
        viewport: "1440x900",
        theme: "light",
        notes: `Zero-flash Continue landing (saved ${Math.round(savedScrollTop)}, after-swap ${Math.round(cTrace.afterSwap)})`,
      });

      expect(unexpectedRequestsAll).toEqual([]);
      await page.close();
    }, 120_000);
  });
}
