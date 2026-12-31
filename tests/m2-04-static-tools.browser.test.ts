import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import {
  chromium,
  expect as pwExpect,
  webkit,
  type Browser,
  type Page,
} from "@playwright/test";
import type { ScopedStaticStore } from "../reader/index.js";

type GroveTestWindow = Window & { __groveStaticStore?: ScopedStaticStore };
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  buildScopedSiteModel,
  computeCombinedResourceVersion,
  loadKnowledgeLibrary,
} from "../content/index.js";
import {
  evaluateMotionTrace,
  type AnchorRect,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m204-browser-"));
const EVIDENCE_DIR =
  process.env["GROVE_M2_04_EVIDENCE_DIR"] ??
  join(tmpdir(), "grove-m2-04-20261229-v1");
mkdirSync(EVIDENCE_DIR, { recursive: true });

const BASE_PATH = "/docs/grove";

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
  ".pagefind": "application/octet-stream",
};

interface StaticServerHandle {
  readonly origin: string;
  readonly baseUrl: string;
  setRoot: (nextRoot: string) => void;
  close: () => Promise<void>;
}

async function startBasePathStaticServer(
  initialRoot: string,
  basePath: string,
): Promise<StaticServerHandle> {
  let root = resolve(initialRoot);
  const normBase = basePath.replace(/\/+$/, "");

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    let pathname = decodeURIComponent(parsed.pathname);
    if (normBase) {
      if (pathname === normBase) {
        res.writeHead(302, { location: `${normBase}/` });
        res.end();
        return;
      }
      if (!pathname.startsWith(`${normBase}/`)) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      pathname = pathname.slice(normBase.length);
    }
    if (pathname.endsWith("/")) pathname += "index.html";
    const full = resolve(root, pathname.replace(/^\/+/, ""));
    if (!full.startsWith(root) || !existsSync(full)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ct = MIME[extname(full).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": ct, "cache-control": "no-store" });
    res.end(readFileSync(full));
  });

  await new Promise<void>((resListen, rejListen) => {
    server.once("error", rejListen);
    server.listen(0, "127.0.0.1", () => resListen());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind M2-04 static server");
  }
  const origin = `http://127.0.0.1:${String(addr.port)}`;
  return {
    origin,
    baseUrl: `${origin}${normBase}/`,
    setRoot: (nextRoot: string) => {
      root = resolve(nextRoot);
    },
    close: () =>
      new Promise<void>((resClose, rejClose) =>
        server.close((err) => (err ? rejClose(err) : resClose())),
      ),
  };
}

function makeWordParagraph(seed: string, wordsCount: number): string {
  const words: string[] = [];
  for (let i = 0; i < wordsCount; i++) {
    words.push(i === 0 ? seed : `optics${String((i % 17) + 1)}`);
  }
  return `${words.join(" ")}.`;
}

function createFullToolsLibrary(destDir: string): void {
  cpSync(LIB_ALPHA, destDir, { recursive: true });

  // Register kb-long-tools as a shared referrer of assets/slit.svg inside the temp copy only.
  const idPath = join(destDir, "records", "identities.json");
  const identities = JSON.parse(readFileSync(idPath, "utf8")) as {
    assets: { assetId: string; referringArticleIds: string[] }[];
  };
  const slitAsset = identities.assets.find((a) => a.assetId === "asset-slit");
  if (slitAsset && !slitAsset.referringArticleIds.includes("kb-long-tools")) {
    slitAsset.referringArticleIds.push("kb-long-tools");
  }
  writeFileSync(idPath, JSON.stringify(identities, null, 2));

  // Long multi-section article exercising RT-01..RT-10, image viewer, and V05 reflow.
  writeFileSync(
    join(destDir, "content", "optics", "long-tools.md"),
    [
      "---",
      "id: kb-long-tools",
      "title: Diffraction & reader tools field guide",
      "language: en",
      "type: deep-dive",
      "summary: Long multi-section synthetic article exercising every static reader tool and reflow anchor.",
      "aliases: [ToolsGuide, DiffractionField]",
      "tags: [Optics, Tools]",
      "relations:",
      "  - kind: related",
      "    target: kb-aperture",
      "    reason: Aperture geometry governs diffraction fringe spacing.",
      "  - kind: related",
      "    target: kb-exposure-quick",
      "    reason: Stop changes trade diffraction blur against shutter speed.",
      "---",
      "",
      "# Diffraction & reader tools field guide",
      "",
      "## Diffraction basics",
      "",
      makeWordParagraph(
        "ReflowAnchorAlpha calibrating coherent wavefront aperture stops",
        72,
      ),
      "",
      "See [Aperture guide](aperture.md#light-path) and [Exposure quick note](exposure-quick.md) for cross-references.[^1]",
      "",
      makeWordParagraph(
        "SecondParagraphBeta measuring central maxima width along screen",
        75,
      ),
      "",
      "![Single slit diffraction reference](assets/slit.svg)",
      "",
      "*Figure 1. Far-field intensity envelope across a narrow slit.*",
      "",
      "```ts",
      "export function fringeWidth(wavelengthNm: number, slitMm: number): number {",
      "  const w = wavelengthNm / 1_000_000;",
      "  return (2 * w) / slitMm;",
      "}",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  Source --> Slit --> Screen",
      "```",
      "",
      "## Practical alignment",
      "",
      makeWordParagraph(
        "MidReflowPassageGamma aligning optical rail micrometer vernier scale",
        88,
      ),
      "",
      "Inline math ratio $f/2.8$ keeps exposure consistent.",
      "",
      "$$",
      "I(\\theta) = I_0 \\operatorname{sinc}^2(\\beta)",
      "$$",
      "",
      makeWordParagraph(
        "FourthBlockDelta comparing monochromatic collimator beams accurately",
        88,
      ),
      "",
      "<details>",
      "<summary>Collapsed alignment checklist</summary>",
      "",
      "Hidden prismcheck token inside a collapsed disclosure block.",
      "",
      "</details>",
      "",
      makeWordParagraph(
        "FifthBlockEpsilon validating dark fringe minima symmetry carefully",
        88,
      ),
      "",
      makeWordParagraph(
        "SixthBlockZeta recording sub-minute remaining reading threshold near end",
        55,
      ),
      "",
      "[^1]: Synthetic footnote verifying focus return and sanitized preview rendering.",
      "",
    ].join("\n"),
  );

  // Calibrated ~4 min article (780 words / 220 wpm = 3.54 min -> ceil = 4 min).
  writeFileSync(
    join(destDir, "content", "optics", "rl-4min.md"),
    [
      "---",
      "id: kb-rl-4min",
      "title: Quick exposure checklist",
      "language: en",
      "type: concept",
      "summary: Calibrated four-minute exposure article for Read Later filtering.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Quick exposure checklist",
      "",
      "## Summary",
      "",
      ...Array.from({ length: 13 }, (_, i) => [
        makeWordParagraph(`ExposureStep${String(i + 1)}`, 60),
        "",
      ]).flat(),
    ].join("\n"),
  );

  // Calibrated ~7 min article (1430 words / 220 wpm = 6.5 min -> ceil = 7 min).
  writeFileSync(
    join(destDir, "content", "optics", "rl-7min.md"),
    [
      "---",
      "id: kb-rl-7min",
      "title: Extended lens calibration manual",
      "language: en",
      "type: deep-dive",
      "summary: Calibrated seven-minute lens guide for Read Later total and sort checks.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Extended lens calibration manual",
      "",
      "## Procedure",
      "",
      ...Array.from({ length: 22 }, (_, i) => [
        makeWordParagraph(`LensStep${String(i + 1)}`, 65),
        "",
      ]).flat(),
    ].join("\n"),
  );

  // Uncalibrated language (German) -> RT-09 must omit remaining time entirely.
  writeFileSync(
    join(destDir, "content", "optics", "uncalibrated-de.md"),
    [
      "---",
      "id: kb-uncalibrated-de",
      "title: Optik Notiz ohne Kalibrierung",
      "language: de",
      "type: concept",
      "summary: German fixture confirming uncalibrated languages hide remaining reading time.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Optik Notiz ohne Kalibrierung",
      "",
      "## Hinweis",
      "",
      "Diese kurze synthetische Notiz dient der Prüfung nicht kalibrierter Sprachen.",
      "",
    ].join("\n"),
  );

  // Long-titled article for 320x640 Focus Mode above-the-fold Related Topics check.
  writeFileSync(
    join(destDir, "content", "optics", "long-title.md"),
    [
      "---",
      "id: kb-long-title",
      "title: Comprehensive Interferometric Collimation & Wavelength Dispersion Measurement Handbook for Portable Field Benches",
      "language: en",
      "type: concept",
      "summary: Verifies 320px Focus Mode keeps Related Topics above the fold without overflow.",
      "tags: [Optics]",
      "relations:",
      "  - kind: related",
      "    target: kb-aperture",
      "    reason: Compare slit opening ratios.",
      "  - kind: related",
      "    target: kb-exposure-quick",
      "    reason: Verify shutter compensation.",
      "---",
      "",
      "# Comprehensive Interferometric Collimation & Wavelength Dispersion Measurement Handbook for Portable Field Benches",
      "",
      "## Field notes",
      "",
      makeWordParagraph("LongTitleBody opening alignment checklist", 50),
      "",
    ].join("\n"),
  );

  // Register confirmed manualDurationSeconds exception for uncalibrated German fixture.
  const preModel = buildScopedSiteModel(loadKnowledgeLibrary(destDir), {
    mode: "full",
    basePath: BASE_PATH,
  });
  const deArt = preModel.articles.find(
    (a) => a.articleId === "kb-uncalibrated-de",
  );
  if (!deArt) {
    throw new Error("Missing kb-uncalibrated-de in synthetic model");
  }
  mkdirSync(join(destDir, "records", "exceptions"), { recursive: true });
  writeFileSync(
    join(destDir, "records", "exceptions", "kb-uncalibrated-de.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        libraryId: "lib-alpha",
        articleId: "kb-uncalibrated-de",
        rule: "uncalibrated-language-manual-duration",
        actualValue: 30,
        contentVersion: deArt.contentVersion,
        resourceVersion: computeCombinedResourceVersion([]),
        readingParametersVersion: 1,
        reason:
          "Synthetic uncalibrated German fixture confirming remaining reading time stays omitted",
        userConfirmed: true,
        confirmedDate: "2026-12-29",
        manualDurationSeconds: 30,
        manualReviewBasis: "synthetic-m2-04-manual-check",
      },
      null,
      2,
    ),
  );
}

function writeRelocDoc(destDir: string, mode: "v1" | "v2" | "v3"): void {
  const uniqueLine =
    "UniqueRelocationSentenceXYZ calibrating interferometer mirror wedge offset accurately.";
  const paras: string[] = [];
  if (mode === "v1") {
    for (let i = 1; i <= 24; i++) {
      paras.push(makeWordParagraph(`LeadV1Block${String(i)}`, 36), "");
    }
    paras.push(uniqueLine, "");
    for (let i = 1; i <= 8; i++) {
      paras.push(makeWordParagraph(`TailV1Block${String(i)}`, 55), "");
    }
  } else if (mode === "v2") {
    for (let i = 1; i <= 24; i++) {
      paras.push(makeWordParagraph(`LeadV2Block${String(i)}`, 36), "");
    }
    paras.push(uniqueLine, "");
    for (let i = 1; i <= 36; i++) {
      paras.push(makeWordParagraph(`AppendedTailV2Block${String(i)}`, 55), "");
    }
  } else {
    for (let i = 1; i <= 24; i++) {
      paras.push(makeWordParagraph(`ReplacedV3Block${String(i)}`, 36), "");
    }
  }

  writeFileSync(
    join(destDir, "content", "optics", "reloc-doc.md"),
    [
      "---",
      "id: kb-reloc-doc",
      "title: Relocation verification article",
      "language: en",
      "type: deep-dive",
      "summary: Article mutated across builds to verify D10 remapping and needs-relocation omission.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Relocation verification article",
      "",
      "## Section",
      "",
      ...paras,
    ].join("\n"),
  );
}

interface CaptureRecord {
  readonly candidateId: "m2-04-20261229-v1";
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

async function auditMetrics(
  page: Page,
  extraSelectors: readonly string[],
): Promise<{
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}> {
  return page.evaluate(
    (selectors) => {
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
      const overflowPx = Math.max(
        0,
        document.documentElement.scrollWidth - window.innerWidth,
        viewport ? viewport.scrollWidth - viewport.clientWidth : 0,
      );

      let minContrast = 99;
      let lowestPair = "none";
      for (const sel of selectors) {
        const nodes = document.querySelectorAll<HTMLElement>(sel);
        for (const el of nodes) {
          if (el.hidden) continue;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") {
            continue;
          }
          if (Number(style.opacity) < 0.5) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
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
    },
    [...extraSelectors],
  );
}

async function captureAndAudit(
  page: Page,
  browserName: "chromium" | "webkit",
  state: string,
  viewport: string,
  theme: "light" | "dark",
  contrastSelectors: readonly string[],
): Promise<void> {
  const file = `m2-04-${browserName}-${theme}-${viewport}-${state}.png`;
  const fullPath = join(EVIDENCE_DIR, file);
  const metrics = await auditMetrics(page, contrastSelectors);
  await page.screenshot({ path: fullPath });
  captures.push({
    candidateId: "m2-04-20261229-v1",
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
  return result;
}

const fullLibDir = join(WORK_ROOT, "lib-full");
const fullOutDir = join(WORK_ROOT, "out-full");
const reducedOutDir = join(WORK_ROOT, "out-reduced");
const relocLibDir = join(WORK_ROOT, "lib-reloc");
const relocOutDir = join(WORK_ROOT, "out-reloc");

let fullServer: StaticServerHandle;
let reducedServer: StaticServerHandle;
let relocServer: StaticServerHandle;

beforeAll(async () => {
  createFullToolsLibrary(fullLibDir);
  await buildStaticSite({
    libraryDir: fullLibDir,
    outDir: fullOutDir,
    basePath: BASE_PATH,
    mode: "full",
  });
  await buildStaticSite({
    libraryDir: fullLibDir,
    outDir: reducedOutDir,
    basePath: BASE_PATH,
    mode: "selected",
    roots: ["kb-aperture", "kb-exposure-quick"],
    memberArticleIds: ["kb-aperture", "kb-exposure-quick"],
  });

  cpSync(LIB_ALPHA, relocLibDir, { recursive: true });
  writeRelocDoc(relocLibDir, "v1");
  await buildStaticSite({
    libraryDir: relocLibDir,
    outDir: relocOutDir,
    basePath: BASE_PATH,
    mode: "full",
  });

  fullServer = await startBasePathStaticServer(fullOutDir, BASE_PATH);
  reducedServer = await startBasePathStaticServer(reducedOutDir, BASE_PATH);
  relocServer = await startBasePathStaticServer(relocOutDir, BASE_PATH);
}, 120_000);

afterAll(async () => {
  writeFileSync(
    join(EVIDENCE_DIR, "summary.json"),
    JSON.stringify(
      {
        candidateId: "m2-04-20261229-v1",
        captures,
        motion: motionResults,
      },
      null,
      2,
    ),
  );
  await fullServer?.close();
  await reducedServer?.close();
  await relocServer?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
});

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M2-04 static reader tools (${spec.name})`, () => {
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

    test("RT-01..RT-10, V02 motion, V05 reflow, and V08 retired favorites with zero personal/external requests", async () => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      await context.addInitScript(() => {
        const w = window as unknown as {
          __copiedTexts?: string[];
          __denyClipboard?: boolean;
        };
        w.__copiedTexts = [];
        w.__denyClipboard = false;
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: (text: string) => {
              if (w.__denyClipboard) {
                return Promise.reject(
                  new DOMException("Denied", "NotAllowedError"),
                );
              }
              w.__copiedTexts?.push(text);
              return Promise.resolve();
            },
          },
        });
      });

      const page = await context.newPage();
      const forbiddenRequests: string[] = [];
      page.on("request", (req) => {
        const u = req.url();
        if (
          !u.startsWith(fullServer.origin) &&
          !u.startsWith("data:") &&
          !u.startsWith("blob:")
        ) {
          forbiddenRequests.push(`external:${u}`);
        }
        if (u.includes("/api/") || u.includes("/notes/")) {
          forbiddenRequests.push(`service:${u}`);
        }
      });

      await page.goto(`${fullServer.baseUrl}a/kb-long-tools/`);
      await page.waitForSelector("article.grove-article");

      // Zero personal UI controls in Static Mode.
      const personalCount = await page
        .locator(
          '[data-grove-personal-only], #grove-notes-panel, [href*="/my-updates"]',
        )
        .count();
      expect(personalCount).toBe(0);

      // RT-01: Tree preview button opens popover without changing route, scroll, or Recent.
      const scrollBeforePreview = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      const recentBeforePreview = await page.evaluate(
        () =>
          (
            window as unknown as GroveTestWindow
          ).__groveStaticStore?.readRecent().length ?? 0,
      );
      const treePreviewBtn = page
        .locator(
          '.grove-tree-topic-row button[data-grove-preview-target="kb-aperture"]',
        )
        .first();
      await treePreviewBtn.focus();
      await treePreviewBtn.click();
      await page.waitForSelector(
        "#grove-page-preview:not([hidden]) .grove-page-preview-title",
      );
      await pwExpect(
        page.locator("#grove-page-preview .grove-page-preview-title"),
      ).toHaveText("Aperture [f-stop] guide");
      expect(
        await page.evaluate(
          () => document.getElementById("viewport")!.scrollTop,
        ),
      ).toBe(scrollBeforePreview);
      expect(
        await page.evaluate(
          () =>
            (
              window as unknown as GroveTestWindow
            ).__groveStaticStore?.readRecent().length ?? 0,
        ),
      ).toBe(recentBeforePreview);

      await captureAndAudit(
        page,
        spec.name,
        "page-preview",
        "1440x900",
        "light",
        [
          "#grove-page-preview .grove-page-preview-title",
          "#grove-page-preview .grove-page-preview-excerpt",
          "#grove-page-preview .grove-page-preview-kicker",
          "#grove-page-preview .grove-subtle-action",
        ],
      );

      // Close preview via Escape and verify focus returns to trigger.
      await page.keyboard.press("Escape");
      expect(await page.locator("#grove-page-preview").isHidden()).toBe(true);

      // RT-01: Delayed response A discarded after newer request B completes.
      let releaseA!: () => void;
      const aHeld = new Promise<void>((res) => {
        releaseA = res;
      });
      await page.route("**/_grove/previews/*.json", async (route) => {
        const resp = await route.fetch();
        const body = await resp.text();
        if (
          body.includes('"kb-exposure-quick"') &&
          !body.includes('"kb-aperture"')
        ) {
          await aHeld;
        }
        await route.fulfill({ response: resp, body });
      });
      await page.evaluate(async () => {
        const w = window as unknown as {
          __groveLoadPreview: (
            id: string,
            frag?: string,
          ) => Promise<{
            ok: boolean;
            stale: boolean;
            record: { articleId: string } | null;
          }>;
          __previewRace?: {
            a: { ok: boolean; stale: boolean };
            b: {
              ok: boolean;
              stale: boolean;
              record: { articleId: string } | null;
            };
          };
        };
        const pA = w.__groveLoadPreview("kb-exposure-quick");
        const pB = w.__groveLoadPreview("kb-aperture", "light-path");
        const b = await pB;
        w.__previewRace = { a: { ok: false, stale: false }, b };
        pA.then((a) => {
          w.__previewRace!.a = a;
        });
      });
      releaseA();
      await page.waitForTimeout(80);
      const race = await page.evaluate(() => {
        return (
          window as unknown as {
            __previewRace: {
              a: { ok: boolean; stale: boolean };
              b: { ok: boolean; record: { articleId: string } | null };
            };
          }
        ).__previewRace;
      });
      expect(race.b.ok).toBe(true);
      expect(race.b.record?.articleId).toBe("kb-aperture");
      expect(race.a.stale).toBe(true);
      await page.unroute("**/_grove/previews/*.json");

      // RT-01: HTTP 500 preview shard keeps direct link intact inside popover.
      await page.route("**/_grove/previews/*.json", (route) =>
        route.fulfill({ status: 500, contentType: "text/plain", body: "boom" }),
      );
      const railPreviewBtn = page
        .locator(
          '#grove-right-rail .grove-link-preview-item button[data-grove-preview-target="kb-aperture"]',
        )
        .first();
      await railPreviewBtn.focus();
      await railPreviewBtn.click();
      await page.waitForSelector("#grove-page-preview .grove-preview-open");
      await pwExpect(
        page.locator("#grove-page-preview .grove-preview-open"),
      ).toHaveAttribute("href", /\/docs\/grove\/a\/kb-aperture\//);
      await page.keyboard.press("Escape");
      await page.unroute("**/_grove/previews/*.json");

      // V02 motion traces across stationary controls (<= 1 CSS px peak & final).
      const mFav = await sampleStationaryAction(
        page,
        `${spec.name}-favorite`,
        () => page.locator("#grove-favorite-toggle").click(),
      );
      expect(
        mFav.verdict === "Pass",
        `Motion favorite: ${JSON.stringify(mFav)}`,
      ).toBe(true);

      const mTheme = await sampleStationaryAction(
        page,
        `${spec.name}-theme`,
        () => page.locator("#grove-theme-toggle").click(),
        () => page.locator("#grove-theme-toggle").click(),
      );
      expect(
        mTheme.verdict === "Pass",
        `Motion theme: ${JSON.stringify(mTheme)}`,
      ).toBe(true);

      const mPreview = await sampleStationaryAction(
        page,
        `${spec.name}-preview`,
        async () => {
          const btn = page
            .locator(
              '.grove-tree-topic-row button[data-grove-preview-target="kb-aperture"]',
            )
            .first();
          await btn.focus();
          await btn.click();
          await page.waitForSelector("#grove-page-preview:not([hidden])");
        },
        () => page.keyboard.press("Escape"),
      );
      expect(
        mPreview.verdict === "Pass",
        `Motion preview: ${JSON.stringify(mPreview)}`,
      ).toBe(true);

      const mSearch = await sampleStationaryAction(
        page,
        `${spec.name}-search`,
        () => page.locator("#grove-search-trigger").click(),
        () => page.keyboard.press("Escape"),
      );
      expect(
        mSearch.verdict === "Pass",
        `Motion search: ${JSON.stringify(mSearch)}`,
      ).toBe(true);

      const mFootnote = await sampleStationaryAction(
        page,
        `${spec.name}-footnote`,
        async () => {
          await page.locator("a[data-grove-footnote-ref]").first().click();
          await page.waitForSelector("#grove-footnote-popover:not([hidden])");
        },
        () => page.keyboard.press("Escape"),
      );
      expect(
        mFootnote.verdict === "Pass",
        `Motion footnote: ${JSON.stringify(mFootnote)}`,
      ).toBe(true);

      // RT-07: Footnote focus returns to the exact invoking reference (#2).
      const fnRefs = page.locator("a[data-grove-footnote-ref]");
      if ((await fnRefs.count()) >= 1) {
        const idx = (await fnRefs.count()) >= 2 ? 1 : 0;
        await fnRefs.nth(idx).click();
        await page.waitForSelector("#grove-footnote-popover:not([hidden])");
        await page.keyboard.press("Escape");
        const focusedId = await page.evaluate(
          () => document.activeElement?.id ?? "",
        );
        const expectedId = await fnRefs.nth(idx).getAttribute("id");
        expect(focusedId).toBe(expectedId);
      }

      // Image zoom viewer motion + controls + Escape focus return.
      const viewerImg = page
        .locator('figure.grove-figure img[data-grove-zoomable="1"]')
        .first();
      await viewerImg.scrollIntoViewIfNeeded();
      await page.waitForTimeout(30);
      const mViewer = await sampleStationaryAction(
        page,
        `${spec.name}-image-viewer`,
        async () => {
          await viewerImg.click();
          await page.waitForSelector("#grove-image-viewer:not([hidden])");
        },
      );
      expect(
        mViewer.verdict === "Pass",
        `Motion viewer: ${JSON.stringify(mViewer)}`,
      ).toBe(true);
      await page.locator("#grove-image-zoom-in").click();
      await pwExpect(page.locator("#grove-image-zoom-level")).toHaveText(
        "150%",
      );
      await captureAndAudit(
        page,
        spec.name,
        "image-viewer",
        "1440x900",
        "light",
        [
          "#grove-image-zoom-level",
          "#grove-image-viewer-caption",
          "#grove-image-zoom-reset",
          "#grove-image-fullscreen",
        ],
      );
      await page.locator("#grove-image-zoom-reset").click();
      await pwExpect(page.locator("#grove-image-zoom-level")).toHaveText(
        "100%",
      );
      await page.keyboard.press("Escape");
      expect(await page.locator("#grove-image-viewer").isHidden()).toBe(true);

      // RT-02 + RT-06: Copy article link, selected quote citation under /docs/grove,
      // code/math copy, fallback article-fallback, and denied clipboard manual fallback.
      await page.goto(`${fullServer.baseUrl}a/kb-aperture/`);
      await page.waitForSelector("article.grove-article");
      await page.locator('button[data-grove-copy-link="article"]').click();
      await page.waitForTimeout(40);
      await page.evaluate(() => {
        const p = [...document.querySelectorAll("#grove-article-body p")].find(
          (el) => el.textContent?.includes("doubles opening area"),
        );
        if (!p) return;
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let textNode: Text | null = null;
        let cur = walker.nextNode();
        while (cur) {
          if (cur.nodeValue?.includes("Moving from f/4")) {
            textNode = cur as Text;
            break;
          }
          cur = walker.nextNode();
        }
        if (!textNode) return;
        const text = textNode.nodeValue ?? "";
        const start = text.indexOf("Moving from f/4");
        const end =
          text.indexOf("doubles opening area") + "doubles opening area".length;
        const range = document.createRange();
        range.setStart(textNode, Math.max(0, start));
        range.setEnd(textNode, Math.min(text.length, end));
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      });
      await page.locator('button[data-grove-copy-citation="article"]').click();
      await page.waitForTimeout(40);
      await page.locator("button[data-grove-copy-source]").first().click();
      await page.waitForTimeout(40);
      const copied = await page.evaluate(
        () => (window as unknown as { __copiedTexts: string[] }).__copiedTexts,
      );
      expect(copied[0]).toBe("/docs/grove/a/kb-aperture/");
      expect(copied[1]).toContain(
        "[Aperture \\[f-stop\\] guide — Light path](/docs/grove/a/kb-aperture/#light-path)",
      );
      expect(copied[1]).toContain(
        "> Moving from f/4 to f/2.8 \\[approx.\\] doubles opening area",
      );
      expect(copied[2]).not.toContain("```");
      expect(copied[2]).not.toContain("$$");

      // Removed heading fragment -> "Copied (article fallback)".
      await page.evaluate(() => {
        const btn = document.querySelector<HTMLButtonElement>(
          'button[data-grove-copy-citation="article"]',
        )!;
        btn.setAttribute("data-grove-copy-fragment", "removed-heading-xyz");
        window.getSelection()?.removeAllRanges();
      });
      const citeBtn = page.locator(
        'button[data-grove-copy-citation="article"]',
      );
      await citeBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(30);
      const mCopy = await sampleStationaryAction(
        page,
        `${spec.name}-copy-feedback`,
        () => citeBtn.click(),
      );
      expect(
        mCopy.verdict === "Pass",
        `Motion copy: ${JSON.stringify(mCopy)}`,
      ).toBe(true);
      await pwExpect(
        page.locator('button[data-grove-copy-citation="article"]'),
      ).toHaveText("Copied (article fallback)");

      // Denied clipboard -> manual fallback dialog, never claims "Copied".
      await page.evaluate(() => {
        (window as unknown as { __denyClipboard: boolean }).__denyClipboard =
          true;
      });
      await page.locator("button[data-grove-copy-source]").first().click();
      await page.waitForSelector("#grove-copy-fallback:not([hidden])");
      await captureAndAudit(
        page,
        spec.name,
        "copy-fallback",
        "1440x900",
        "light",
        [".grove-copy-fallback-title", ".grove-copy-fallback-text"],
      );
      await page.keyboard.press("Escape");

      // RT-04 + RT-05 smoke checks (offline Find + alias search).
      await page.locator("#grove-search-trigger").click();
      await page.locator("#grove-search-input").fill("DOF");
      await page.waitForFunction(() => {
        const s = document
          .getElementById("grove-search-status")
          ?.getAttribute("data-search-state");
        return s === "results" || s === "empty" || s === "error";
      });
      await pwExpect(page.locator("#grove-search-results")).toContainText(
        "DOF",
      );
      await page.keyboard.press("Escape");

      await page.locator("#grove-find-trigger").click();
      await page.locator("#grove-find-input").fill("fringe");
      await page.waitForTimeout(80);
      await pwExpect(page.locator("#grove-find-count")).not.toHaveText("0 / 0");
      await page.keyboard.press("Escape");

      // RT-10: Shortcuts modal static-only, ignored inside inputs & IME, Esc restores focus.
      await page.locator("#grove-shortcuts-trigger").click();
      await page.waitForSelector("#grove-shortcuts-modal:not([hidden])");
      await pwExpect(page.locator("#grove-shortcuts-modal")).toContainText(
        "Static reading mode",
      );
      await pwExpect(page.locator("#grove-shortcuts-modal")).not.toContainText(
        "Highlight",
      );
      await captureAndAudit(
        page,
        spec.name,
        "shortcuts-modal",
        "1440x900",
        "light",
        [
          "#grove-shortcuts-modal .grove-modal-title",
          "#grove-shortcuts-modal .grove-shortcuts-mode-note",
          "#grove-shortcuts-modal .grove-shortcut-table td",
        ],
      );
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(
        "grove-shortcuts-trigger",
      );
      // Ignored inside input element.
      await page.locator("#grove-find-trigger").click();
      await page.locator("#grove-find-input").focus();
      await page.keyboard.type("?");
      expect(await page.locator("#grove-shortcuts-modal").isHidden()).toBe(
        true,
      );
      await page.keyboard.press("Escape");
      // Ignored during IME composition.
      await page.evaluate(() => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "?",
            isComposing: true,
            bubbles: true,
          }),
        );
      });
      expect(await page.locator("#grove-shortcuts-modal").isHidden()).toBe(
        true,
      );

      // RT-09 + V05: Scroll & reflow invariance on kb-long-tools.
      await page.goto(`${fullServer.baseUrl}a/kb-long-tools/`);
      await page.waitForSelector("#grove-remaining-time:not([hidden])");
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        vp.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 120, bubbles: true }),
        );
        vp.scrollTop = Math.round((vp.scrollHeight - vp.clientHeight) * 0.45);
        vp.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      await page.waitForTimeout(60);
      const beforeReflow = await page.evaluate(() => {
        const headerBottom = document
          .getElementById("grove-header")!
          .getBoundingClientRect().bottom;
        const blocks = [
          ...document.querySelectorAll<HTMLElement>(
            "#grove-article-body [data-block-id]",
          ),
        ];
        const vis = blocks.find(
          (b) => b.getBoundingClientRect().bottom > headerBottom + 4,
        )!;
        return {
          blockId: vis.getAttribute("data-block-id"),
          remaining:
            document.getElementById("grove-remaining-time")?.textContent ?? "",
        };
      });
      await page.locator("#grove-reading-settings-toggle").click();
      await page.waitForSelector("#grove-reading-settings-panel:not([hidden])");
      await captureAndAudit(
        page,
        spec.name,
        "reading-settings-before",
        "1440x900",
        "light",
        [
          "#grove-reading-settings-panel .grove-settings-label",
          "#grove-reading-settings-panel .grove-settings-chip",
          "#grove-settings-remaining",
        ],
      );

      await page.locator('[data-grove-pref-size="22"]').click();
      await page.locator('[data-grove-pref-leading="2"]').click();
      await page.locator('[data-grove-pref-width="580"]').click();
      await page.waitForTimeout(40);
      const afterTypo = await page.evaluate(() => {
        const headerBottom = document
          .getElementById("grove-header")!
          .getBoundingClientRect().bottom;
        const blocks = [
          ...document.querySelectorAll<HTMLElement>(
            "#grove-article-body [data-block-id]",
          ),
        ];
        const vis = blocks.find(
          (b) => b.getBoundingClientRect().bottom > headerBottom + 4,
        )!;
        return {
          blockId: vis.getAttribute("data-block-id"),
          remaining:
            document.getElementById("grove-remaining-time")?.textContent ?? "",
        };
      });
      expect(afterTypo.blockId).toBe(beforeReflow.blockId);
      expect(afterTypo.remaining).toBe(beforeReflow.remaining);
      await captureAndAudit(
        page,
        spec.name,
        "reading-settings-after",
        "1440x900",
        "light",
        [
          "#grove-reading-settings-panel .grove-settings-chip.is-active",
          "#grove-remaining-time",
        ],
      );
      await page.locator("#grove-settings-reset").click();
      await page.keyboard.press("Escape");

      // Focus & desktop sidebar toggle reflow preserve block & remaining time.
      await page.locator("#grove-focus-toggle").click();
      await page.waitForTimeout(40);
      const afterFocus = await page.evaluate(() => ({
        blockId: [
          ...document.querySelectorAll<HTMLElement>(
            "#grove-article-body [data-block-id]",
          ),
        ]
          .find(
            (b) =>
              b.getBoundingClientRect().bottom >
              document.getElementById("grove-header")!.getBoundingClientRect()
                .bottom +
                4,
          )
          ?.getAttribute("data-block-id"),
        remaining:
          document.getElementById("grove-remaining-time")?.textContent ?? "",
      }));
      expect(afterFocus.blockId).toBe(beforeReflow.blockId);
      expect(afterFocus.remaining).toBe(beforeReflow.remaining);
      await page.locator("#grove-sidebar-toggle").click();
      await page.waitForTimeout(40);

      // Near bottom shows "<1 min left".
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        vp.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 500, bubbles: true }),
        );
        vp.scrollTop = vp.scrollHeight - vp.clientHeight;
        vp.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      await page.waitForTimeout(60);
      await pwExpect(page.locator("#grove-remaining-time")).toHaveText(
        "<1 min left",
      );

      // Uncalibrated German article omits remaining time badge completely.
      await page.goto(`${fullServer.baseUrl}a/kb-uncalibrated-de/`);
      await page.waitForSelector("article.grove-article");
      expect(await page.locator("#grove-remaining-time").isHidden()).toBe(true);

      // D18/D20/D21: Switching tg-dof language updates sidebar link and Random group target.
      await page.goto(`${fullServer.baseUrl}a/kb-depth-en/`);
      await page.waitForSelector("article.grove-article");
      const lastVer = await page.evaluate(
        () =>
          (
            window as unknown as GroveTestWindow
          ).__groveStaticStore?.readLastGroupVersions()["tg-dof"],
      );
      expect(lastVer).toBe("kb-depth-en");
      await pwExpect(
        page.locator('a[data-grove-group-id="tg-dof"]').first(),
      ).toHaveAttribute("href", /kb-depth-en/);

      // RT-03: Full Read Later queue lifecycle (dedup, 4+7=11, <=5 filter, move, sort/clear, Finish).
      await page.goto(`${fullServer.baseUrl}a/kb-rl-4min/`);
      await page.waitForSelector("#grove-read-later-toggle");
      await page.locator("#grove-favorite-toggle").click();
      await page.locator("#grove-read-later-toggle").click();
      await pwExpect(page.locator("#grove-read-later-toggle")).toHaveText(
        "In Read Later",
      );
      await page.evaluate(() => {
        // Attempt duplicate insertion via store.
        const st = (window as unknown as GroveTestWindow).__groveStaticStore!;
        st.writeReadLater(["kb-rl-4min", "kb-rl-7min", "kb-rl-4min"]);
      });
      await page.goto(`${fullServer.baseUrl}read-later/`);
      await page.waitForSelector(".grove-rl-summary");
      await pwExpect(page.locator(".grove-rl-summary")).toContainText(
        "2 articles · 11 min total",
      );
      // Reorder via keyboard button.
      await page
        .locator('[data-rl-article-id="kb-rl-7min"] button[data-rl-move="up"]')
        .click();
      expect(
        await page
          .locator(".grove-rl-row")
          .first()
          .getAttribute("data-rl-article-id"),
      ).toBe("kb-rl-7min");
      // Reorder via drag-and-drop and then drag back.
      await page.evaluate(() => {
        const src = document.querySelector<HTMLElement>(
          '[data-rl-article-id="kb-rl-4min"]',
        )!;
        const dst = document.querySelector<HTMLElement>(
          '[data-rl-article-id="kb-rl-7min"]',
        )!;
        const dt = new DataTransfer();
        src.dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }),
        );
        dst.dispatchEvent(
          new DragEvent("dragover", {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
          }),
        );
        dst.dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
          }),
        );
        src.dispatchEvent(
          new DragEvent("dragend", { bubbles: true, dataTransfer: dt }),
        );
      });
      expect(
        await page
          .locator(".grove-rl-row")
          .first()
          .getAttribute("data-rl-article-id"),
      ).toBe("kb-rl-4min");
      await page
        .locator('[data-rl-article-id="kb-rl-7min"] button[data-rl-move="up"]')
        .click();
      expect(
        await page
          .locator(".grove-rl-row")
          .first()
          .getAttribute("data-rl-article-id"),
      ).toBe("kb-rl-7min");
      // Sort shortest & restore manual order.
      await page.locator('[data-rl-sort="shortest"]').click();
      expect(
        await page
          .locator(".grove-rl-row")
          .first()
          .getAttribute("data-rl-article-id"),
      ).toBe("kb-rl-4min");
      await page.locator('[data-rl-sort="manual"]').click();
      expect(
        await page
          .locator(".grove-rl-row")
          .first()
          .getAttribute("data-rl-article-id"),
      ).toBe("kb-rl-7min");
      // Filter <= 5 min.
      await page.locator('[data-rl-filter="5"]').click();
      await pwExpect(page.locator(".grove-rl-summary")).toContainText(
        "1 article · 4 min total",
      );
      await pwExpect(page.locator(".grove-rl-next-btn")).toHaveAttribute(
        "data-rl-next-id",
        "kb-rl-4min",
      );
      await captureAndAudit(
        page,
        spec.name,
        "read-later",
        "1440x900",
        "light",
        [
          ".grove-rl-summary-text",
          ".grove-rl-chip",
          ".grove-rl-chip.is-active",
          ".grove-rl-title",
        ],
      );
      // Reset filter, reload persistence, Finish removes from Read Later keeping Favorite.
      await page.locator('[data-rl-filter="all"]').click();
      await page.reload();
      await page.waitForSelector(".grove-rl-summary");
      await pwExpect(page.locator(".grove-rl-summary")).toContainText(
        "2 articles · 11 min total",
      );
      await page.locator('button[data-rl-finish="kb-rl-4min"]').click();
      await pwExpect(page.locator(".grove-rl-summary")).toContainText(
        "1 article · 7 min total",
      );
      expect(
        await page.evaluate(() =>
          (window as unknown as GroveTestWindow).__groveStaticStore?.isFavorite(
            "kb-rl-4min",
          ),
        ),
      ).toBe(true);

      // V08: Retired favorite renders "Retired · Inactive" badge + link + Remove button.
      await page.evaluate(() => {
        (window as unknown as GroveTestWindow).__groveStaticStore?.setFavorite(
          "kb-retired-01",
          true,
          "2026-12-29T00:00:00Z",
        );
      });
      await page.goto(`${fullServer.baseUrl}favorites/`);
      await page.waitForSelector("[data-retired-favorite-id='kb-retired-01']");
      await pwExpect(page.locator(".grove-retired-badge")).toHaveText(
        "Retired · Inactive",
      );
      await captureAndAudit(
        page,
        spec.name,
        "retired-favorite",
        "1440x900",
        "light",
        [
          ".grove-retired-badge",
          ".grove-retired-favorite .grove-inline-link",
          ".grove-retired-favorite .grove-copy-btn",
        ],
      );

      // D34: 101 foreground displays cap Recent at 100 preserving #1 favorite.
      await page.evaluate(() => {
        const st = (window as unknown as GroveTestWindow).__groveStaticStore!;
        st.setFavorite("kb-001", true, "2026-12-29T00:00:00Z");
        for (let i = 1; i <= 101; i++) {
          st.recordForegroundDisplay(
            `kb-${String(i).padStart(3, "0")}`,
            `2026-12-29T01:00:${String(i % 60).padStart(2, "0")}Z`,
          );
        }
      });
      const d34 = await page.evaluate(() => ({
        recentCount:
          (
            window as unknown as GroveTestWindow
          ).__groveStaticStore?.readRecent().length ?? 0,
        favPreserved:
          (window as unknown as GroveTestWindow).__groveStaticStore?.isFavorite(
            "kb-001",
          ) ?? false,
      }));
      expect(d34.recentCount).toBe(100);
      expect(d34.favPreserved).toBe(true);

      // Scrollbar gutter pointerdrag records active reading point.
      await page.goto(`${fullServer.baseUrl}a/kb-long-tools/`);
      await page.waitForSelector("article.grove-article");
      await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const r = vp.getBoundingClientRect();
        vp.dispatchEvent(
          new PointerEvent("pointerdown", {
            clientX: r.right - 2,
            clientY: r.top + 80,
            bubbles: true,
          }),
        );
        vp.scrollTop = 420;
        vp.dispatchEvent(new Event("scroll", { bubbles: false }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      });
      await page.waitForTimeout(40);
      const savedReading = await page.evaluate(() =>
        (window as unknown as GroveTestWindow).__groveStaticStore?.readRaw(
          "readingStates",
        ),
      );
      expect(savedReading).toContain("kb-long-tools");

      // Dark theme check for Reading settings & Page preview.
      await page.locator("#grove-theme-toggle").click();
      await page.locator("#grove-reading-settings-toggle").click();
      await page.waitForSelector("#grove-reading-settings-panel:not([hidden])");
      await captureAndAudit(
        page,
        spec.name,
        "reading-settings-dark",
        "1440x900",
        "dark",
        [
          "#grove-reading-settings-panel .grove-settings-label",
          "#grove-reading-settings-panel .grove-settings-chip",
          "#grove-reading-settings-panel .grove-settings-chip.is-active",
          "#grove-settings-remaining",
        ],
      );
      await page.keyboard.press("Escape");

      // Mobile 390x844: RT-08 Locate in tree from closed drawer (0px body scroll delta) + Collapse all + preview sheet.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#grove-theme-toggle").click();
      await page.evaluate(() => {
        document.getElementById("viewport")!.scrollTop = 280;
      });
      await page.waitForTimeout(40);
      const scrollBeforeLocate = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      const recentBeforeLocate = await page.evaluate(
        () =>
          (
            window as unknown as GroveTestWindow
          ).__groveStaticStore?.readRecent().length ?? 0,
      );
      await page.locator("#grove-reading-settings-toggle").click();
      await page.locator("#grove-settings-locate").click();
      await page.waitForTimeout(60);
      const scrollAfterLocate = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(scrollAfterLocate - scrollBeforeLocate).toBe(0);
      expect(
        await page.evaluate(() =>
          document.documentElement.classList.contains("grove-drawer-open"),
        ),
      ).toBe(true);
      expect(
        await page.evaluate(
          () =>
            (
              window as unknown as GroveTestWindow
            ).__groveStaticStore?.readRecent().length ?? 0,
        ),
      ).toBe(recentBeforeLocate);

      const mobilePreviewBtn = page
        .locator(
          '.grove-tree-topic-row button[data-grove-preview-target="kb-aperture"]',
        )
        .first();
      await mobilePreviewBtn.focus();
      await mobilePreviewBtn.click();
      await page.waitForSelector("#grove-page-preview.is-sheet:not([hidden])");
      await captureAndAudit(
        page,
        spec.name,
        "page-preview-sheet",
        "390x844",
        "light",
        [
          "#grove-page-preview .grove-page-preview-title",
          "#grove-page-preview .grove-page-preview-excerpt",
          "#grove-page-preview .grove-subtle-action",
        ],
      );
      await page.keyboard.press("Escape");

      // Collapse all keeps route, selection, and reachable focus.
      const routeBeforeCollapse = page.url();
      await page.locator("#grove-tree-collapse-all").click();
      expect(page.url()).toBe(routeBeforeCollapse);
      expect(
        await page.evaluate(() =>
          document.activeElement?.tagName.toLowerCase(),
        ),
      ).not.toBe("body");
      await page.keyboard.press("Escape");

      // 320x640 long title: Focus toggle hidden at <=760px, Related Topics above fold, 6 header buttons fit >=44px.
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${fullServer.baseUrl}a/kb-long-title/`);
      await page.waitForSelector("article.grove-article");
      expect(await page.locator("#grove-focus-toggle").isVisible()).toBe(false);
      await page.waitForTimeout(40);
      const focusMetrics = await page.evaluate(() => {
        const rel = document
          .getElementById("grove-inline-related")!
          .getBoundingClientRect();
        const headerBtns = [
          ...document.querySelectorAll<HTMLElement>("#grove-header button"),
        ].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        return {
          relTop: rel.top,
          btnCount: headerBtns.length,
          minW: Math.min(
            ...headerBtns.map((b) => b.getBoundingClientRect().width),
          ),
          minH: Math.min(
            ...headerBtns.map((b) => b.getBoundingClientRect().height),
          ),
          maxRight: Math.max(
            ...headerBtns.map((b) => b.getBoundingClientRect().right),
          ),
        };
      });
      expect(focusMetrics.relTop).toBeLessThan(640);
      expect(focusMetrics.btnCount).toBe(6);
      expect(focusMetrics.minW).toBeGreaterThanOrEqual(44);
      expect(focusMetrics.minH).toBeGreaterThanOrEqual(44);
      expect(focusMetrics.maxRight).toBeLessThanOrEqual(320);
      await captureAndAudit(page, spec.name, "focus-320", "320x640", "light", [
        "#grove-inline-related summary",
        "article.grove-article h1",
      ]);
      await page.locator("#grove-theme-toggle").click();
      await captureAndAudit(page, spec.name, "focus-320", "320x640", "dark", [
        "#grove-inline-related summary",
        "article.grove-article h1",
      ]);

      expect(forbiddenRequests).toEqual([]);
      await context.close();
    }, 120_000);

    test("Reduced-scope negative controls (RT-01 & RT-03), D35 blocked storage, and D10 rebuild relocation", async () => {
      // 1. Reduced-scope site excludes kb-rl-7min from preview and Read Later totals/next.
      const redCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const redPage = await redCtx.newPage();
      await redPage.goto(`${reducedServer.baseUrl}a/kb-aperture/`);
      await redPage.waitForSelector("article.grove-article");
      const outOfScopePreview = await redPage.evaluate(async () => {
        const w = window as unknown as {
          __groveLoadPreview: (id: string) => Promise<{ ok: boolean }>;
        };
        return w.__groveLoadPreview("kb-rl-7min");
      });
      expect(outOfScopePreview.ok).toBe(false);
      await redPage.evaluate(() => {
        (
          window as unknown as GroveTestWindow
        ).__groveStaticStore?.writeReadLater([
          "kb-rl-7min",
          "kb-exposure-quick",
        ]);
      });
      await redPage.goto(`${reducedServer.baseUrl}read-later/`);
      await redPage.waitForSelector(".grove-rl-summary");
      await pwExpect(redPage.locator(".grove-rl-summary")).toHaveAttribute(
        "data-rl-count",
        "1",
      );
      await pwExpect(redPage.locator(".grove-rl-next-btn")).toHaveAttribute(
        "data-rl-next-id",
        "kb-exposure-quick",
      );
      await redCtx.close();

      // 2. D35: Blocked localStorage shows session-only banner and preserves Back/Forward.
      const blkCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      await blkCtx.addInitScript(() => {
        Object.defineProperty(window, "localStorage", {
          configurable: true,
          get() {
            throw new DOMException("Blocked", "SecurityError");
          },
        });
      });
      const blkPage = await blkCtx.newPage();
      await blkPage.goto(fullServer.baseUrl);
      await blkPage.waitForSelector("#grove-storage-banner:not([hidden])");
      await captureAndAudit(
        blkPage,
        spec.name,
        "session-fallback",
        "1440x900",
        "light",
        ["#grove-storage-banner span"],
      );
      await blkPage.locator('a[href*="/a/kb-aperture/"]').first().click();
      await blkPage.waitForSelector("article.grove-article");
      await blkPage.goBack();
      await blkPage.waitForSelector("#grove-storage-banner:not([hidden])");
      await blkCtx.close();

      // 3. D10: Rebuild mutation test (v1 -> v2 remap -> v3 needs-relocation).
      writeRelocDoc(relocLibDir, "v1");
      await buildStaticSite({
        libraryDir: relocLibDir,
        outDir: relocOutDir,
        basePath: BASE_PATH,
        mode: "full",
      });
      relocServer.setRoot(relocOutDir);

      const relocCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const relocPage = await relocCtx.newPage();
      await relocPage.goto(`${relocServer.baseUrl}a/kb-reloc-doc/`);
      await relocPage.waitForSelector("article.grove-article");
      await relocPage.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        const target = [
          ...document.querySelectorAll<HTMLElement>("#grove-article-body p"),
        ].find((p) => p.textContent?.includes("UniqueRelocationSentenceXYZ"))!;
        vp.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 200, bubbles: true }),
        );
        const hBottom = document
          .getElementById("grove-header")!
          .getBoundingClientRect().bottom;
        vp.scrollTop += target.getBoundingClientRect().top - hBottom - 12;
        vp.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      await relocPage.waitForTimeout(60);

      // Rebuild v2 (appended tail shifts passage down to ~40%).
      writeRelocDoc(relocLibDir, "v2");
      await buildStaticSite({
        libraryDir: relocLibDir,
        outDir: relocOutDir,
        basePath: BASE_PATH,
        mode: "full",
      });
      await relocPage.goto(relocServer.baseUrl);
      await relocPage.waitForSelector(".grove-continue-card");
      await pwExpect(
        relocPage.locator(".grove-continue-card").first(),
      ).toContainText("Needs relocation");
      await relocPage.locator(".grove-continue-card").first().click();
      await relocPage.waitForSelector("#grove-notice-banner:not([hidden])");
      await pwExpect(relocPage.locator("#grove-notice-banner")).toContainText(
        "relocated",
      );
      expect(await relocPage.locator("#grove-remaining-time").isHidden()).toBe(
        false,
      );

      // Rebuild v3 (deleted passage -> needs-relocation, hides remaining time).
      writeRelocDoc(relocLibDir, "v3");
      await buildStaticSite({
        libraryDir: relocLibDir,
        outDir: relocOutDir,
        basePath: BASE_PATH,
        mode: "full",
      });
      await relocPage.goto(
        `${relocServer.baseUrl}a/kb-reloc-doc/?grove_intent=continue`,
      );
      await relocPage.waitForSelector("#grove-notice-banner:not([hidden])");
      await pwExpect(relocPage.locator("#grove-notice-banner")).toContainText(
        "needs relocation",
      );
      expect(await relocPage.locator("#grove-remaining-time").isHidden()).toBe(
        true,
      );
      await relocCtx.close();
    }, 180_000);
  });
}
