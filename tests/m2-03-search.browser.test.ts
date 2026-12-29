import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
import { chromium, webkit, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import {
  evaluateMotionTrace,
  type AnchorRect,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m203-browser-"));
const EVIDENCE_DIR =
  process.env["GROVE_M2_03_EVIDENCE_DIR"] ??
  mkdtempSync(join(tmpdir(), "grove-m2-03-20261229-v1-"));
mkdirSync(EVIDENCE_DIR, { recursive: true });

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
  ".pagefind": "application/octet-stream",
};

interface TestServer {
  readonly origin: string;
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
}

async function startStaticServerWithWasm(outDir: string): Promise<TestServer> {
  const root = resolve(outDir);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    let pathname = decodeURIComponent(parsed.pathname);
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
    throw new Error("Failed to bind static test server");
  }
  const origin = `http://127.0.0.1:${String(addr.port)}`;
  return {
    origin,
    baseUrl: `${origin}/`,
    close: () =>
      new Promise<void>((resClose, rejClose) =>
        server.close((err) => (err ? rejClose(err) : resClose())),
      ),
  };
}

function resolveBrowserExecutable(
  name: "chromium" | "webkit",
  defaultExe: string,
): string | undefined {
  if (existsSync(defaultExe)) return undefined;
  const browsersDir = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (!browsersDir || !existsSync(browsersDir)) return undefined;
  const prefix = name === "chromium" ? "chromium_headless_shell-" : "webkit-";
  const match = readdirSync(browsersDir)
    .filter((d) => d.startsWith(prefix))
    .sort()
    .at(-1);
  if (!match) return undefined;
  const candidate =
    name === "chromium"
      ? join(
          browsersDir,
          match,
          "chrome-headless-shell-linux64",
          "chrome-headless-shell",
        )
      : join(browsersDir, match, "pw_run.sh");
  return existsSync(candidate) ? candidate : undefined;
}

function createBrowserTestLibrary(destDir: string): void {
  cpSync(LIB_ALPHA, destDir, { recursive: true });
  // Add a deterministic Find-in-article target with 2 open hits + 1 collapsed <details> hit.
  writeFileSync(
    join(destDir, "content", "optics", "find-stops.md"),
    [
      "---",
      "id: kb-find-stops",
      "title: Prism alignment stops",
      "language: en",
      "type: concept",
      "summary: Deterministic fixture verifying offline Find-in-article wrapping and disclosure restore.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Prism alignment stops",
      "",
      "## Entry",
      "",
      "First prismstop reference sits near the top of the article.",
      "",
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `Spacer paragraph ${String(i + 1)} keeps the middle and collapsed hits separated across scroll positions.`,
      ),
      "",
      "<details>",
      "<summary>Collapsed calibration note</summary>",
      "",
      "Hidden prismstop measurement inside a collapsed disclosure block.",
      "",
      "</details>",
      "",
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `Lower spacer paragraph ${String(i + 1)} pushes the final visible match down the viewport.`,
      ),
      "",
      "Third prismstop reference closes the wrap-around loop near the bottom.",
      "",
    ].join("\n"),
  );
  // Add 35 French folded decoys to verify no top-N truncation in real browser UI.
  const stressDir = join(destDir, "content", "stress");
  mkdirSync(stressDir, { recursive: true });
  for (let i = 1; i <= 35; i++) {
    const num = String(i).padStart(2, "0");
    writeFileSync(
      join(stressDir, `decoy-${num}.md`),
      [
        "---",
        `id: kb-decoy-${num}`,
        `title: Notes sur ecole ${num}`,
        "language: fr",
        "type: concept",
        `summary: Decoy ${num} folded accent title and body.`,
        "tags: [Stress]",
        "relations: []",
        "---",
        "",
        `# Notes sur ecole ${num}`,
        "",
        "## Note",
        "",
        `Cette fiche ecole ${num} vérifie le classement sans troncature top-N.`,
        "",
      ].join("\n"),
    );
  }
  writeFileSync(
    join(stressDir, "accent-target.md"),
    [
      "---",
      "id: kb-accent-target",
      "title: Optics reference note",
      "language: fr",
      "type: concept",
      "summary: Exact accented French body hit.",
      "tags: [Stress]",
      "relations: []",
      "---",
      "",
      "# Optics reference note",
      "",
      "## Observation",
      "",
      "Observation précise faite dans cette école synthétique.",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(stressDir, "ou-plain.md"),
    [
      "---",
      "id: kb-ou-plain",
      "title: Choix ou alternative",
      "language: fr",
      "type: concept",
      "summary: Plain French ou control.",
      "tags: [Stress]",
      "relations: []",
      "---",
      "",
      "# Choix ou alternative",
      "",
      "## Comparaison",
      "",
      "Cette note utilise ou seul sans accent grave.",
      "",
    ].join("\n"),
  );
}

interface CaptureRecord {
  readonly candidateId: "m2-03-20261229-v1";
  readonly browser: "chromium" | "webkit";
  readonly state: string;
  readonly viewport: string;
  readonly theme: "light" | "dark";
  readonly file: string;
  readonly overflowPx: number;
  readonly minContrast: number;
  readonly lowestPair: string;
}

const evidenceRecords: CaptureRecord[] = [];
const latencySummary: Record<
  string,
  {
    readonly samplesMs: readonly number[];
    readonly avgMs: number;
    readonly p95Ms: number;
    readonly maxMs: number;
  }
> = {};
const motionSummary: Record<string, unknown> = {};

async function auditUiMetrics(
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

      const panel = document.querySelector<HTMLElement>(
        "#grove-search-modal:not([hidden]) .grove-search-panel",
      );
      const viewport = document.getElementById("viewport");
      const overflowPx = panel
        ? Math.max(
            0,
            panel.scrollWidth - panel.clientWidth,
            document.documentElement.scrollWidth - window.innerWidth,
          )
        : viewport
          ? Math.max(
              0,
              viewport.scrollWidth - viewport.clientWidth,
              document.documentElement.scrollWidth - window.innerWidth,
            )
          : Math.max(
              0,
              document.documentElement.scrollWidth - window.innerWidth,
            );

      let minContrast = 99;
      let lowestPair = "none";
      for (const sel of selectors) {
        const nodes = document.querySelectorAll<HTMLElement>(sel);
        for (const el of nodes) {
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
      return {
        overflowPx: Math.round(overflowPx * 100) / 100,
        minContrast: Number(minContrast.toFixed(2)),
        lowestPair,
      };
    },
    [...extraSelectors],
  );
}

async function waitForSearchDone(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const s = document.getElementById("grove-search-status");
    const st = s?.getAttribute("data-search-state");
    return st === "results" || st === "empty" || st === "error";
  });
}

async function sampleStationaryOverlayToggle(
  page: Page,
  scenarioId: string,
  triggerSelector: string,
  closeAction: "escape" | "button",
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
  await page.locator(triggerSelector).click();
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
          if (count >= 4) res(out);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
  push("first-paint", frames[0]!);
  for (let i = 1; i < frames.length; i++) {
    push("per-rendered-frame", frames[i]!);
  }
  push("async-completion", await sampleOnce());
  if (closeAction === "escape") {
    await page.keyboard.press("Escape");
  } else {
    await page.locator("#grove-find-close").click();
  }
  await page.waitForTimeout(30);
  push("settled", await sampleOnce());

  return evaluateMotionTrace(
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
}

let server: TestServer;

beforeAll(async () => {
  const libDir = join(WORK_ROOT, "lib");
  createBrowserTestLibrary(libDir);
  const outDir = join(WORK_ROOT, "site");
  await buildStaticSite({ libraryDir: libDir, outDir });
  server = await startStaticServerWithWasm(outDir);
  console.log(`M2-03 screenshot evidence directory: ${EVIDENCE_DIR}`);
}, 90_000);

afterAll(async () => {
  writeFileSync(
    join(EVIDENCE_DIR, "index.json"),
    JSON.stringify(
      {
        candidateId: "m2-03-20261229-v1",
        generatedAt: new Date().toISOString(),
        captures: evidenceRecords,
        latency: latencySummary,
        motion: motionSummary,
      },
      null,
      2,
    ) + "\n",
  );
  await server?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M2-03 Search UI, Find in article, resilience, and visual candidates (${spec.name})`, () => {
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
    }, 30_000);

    afterAll(async () => {
      await browser?.close();
    }, 30_000);

    test("executes full multilingual Search E2E, D23 filters, IME guard, D08 non-progress jump, and Back restore", async () => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();

      await page.goto(server.baseUrl, { waitUntil: "networkidle" });

      // 1. Open Search from English home page and run core queries.
      await page.locator("#grove-search-trigger").click();
      await page.locator("#grove-search-modal").waitFor({ state: "visible" });
      expect(await page.locator("#grove-search-modal").isVisible()).toBe(true);
      const input = page.locator("#grove-search-input");

      const runUiQuery = async (
        q: string,
      ): Promise<{
        readonly ids: readonly string[];
        readonly elapsedMs: number;
      }> => {
        const t0 = Date.now();
        await input.fill(q);
        await waitForSearchDone(page);
        const elapsedMs = Date.now() - t0;
        const ids = await page
          .locator("#grove-search-results a.grove-search-result")
          .evaluateAll((els) =>
            els.map((e) => e.getAttribute("data-article-id") ?? ""),
          );
        return { ids, elapsedMs };
      };

      const warmLatencies: number[] = [];

      // Warm first query (loads WASM + manifest + aliases)
      const zhRes = await runUiQuery("条件概率");
      expect(zhRes.ids.slice(0, 3)).toEqual([
        "kb-bayes-zh",
        "kb-bayes-mixed",
        "kb-bayes-zh",
      ]);

      // Subsequent warm queries for latency measurement + functional verification
      for (const [q, check] of [
        [
          "Bayes",
          (ids: readonly string[]) => expect(ids).toContain("kb-bayes-en"),
        ],
        [
          "probabilité conditionnelle",
          (ids: readonly string[]) => expect(ids[0]).toBe("kb-bayes-fr"),
        ],
        [
          "ISO",
          (ids: readonly string[]) =>
            expect(ids).toContain("kb-exposure-quick"),
        ],
        [
          "光圈",
          (ids: readonly string[]) => {
            expect(ids).toContain("kb-exposure-quick");
            expect(ids).toContain("kb-aperture");
          },
        ],
        [
          "école",
          (ids: readonly string[]) => {
            expect(ids[0]).not.toMatch(/^kb-decoy-/);
            expect(ids).toContain("kb-accent-target");
          },
        ],
        [
          "e\u0301cole",
          (ids: readonly string[]) => {
            expect(ids[0]).not.toMatch(/^kb-decoy-/);
            expect(ids).toContain("kb-accent-target");
          },
        ],
        [
          "ecole",
          (ids: readonly string[]) =>
            expect(ids[0]).toMatch(/^kb-decoy-|^kb-bayes-fr|^kb-depth-fr/),
        ],
        [
          "où",
          (ids: readonly string[]) => expect(ids).toContain("kb-bayes-fr"),
        ],
        [
          "DOF",
          (ids: readonly string[]) => {
            expect(ids).toContain("kb-depth-en");
            expect(ids).toContain("kb-depth-zh");
          },
        ],
        [
          "monochromatic",
          (ids: readonly string[]) =>
            expect(ids.length).toBeGreaterThanOrEqual(1),
        ],
        [
          "collimated",
          (ids: readonly string[]) =>
            expect(
              ids.filter((id) => id === "kb-lens-guide").length,
            ).toBeGreaterThanOrEqual(2),
        ],
        [
          "wavelength",
          (ids: readonly string[]) => expect(ids).toContain("kb-aperture"),
        ],
      ] as const) {
        const res = await runUiQuery(q);
        check(res.ids);
        warmLatencies.push(res.elapsedMs);
      }

      const sortedLat = [...warmLatencies].sort((a, b) => a - b);
      const p95Idx = Math.min(
        sortedLat.length - 1,
        Math.floor(sortedLat.length * 0.95),
      );
      latencySummary[spec.name] = {
        samplesMs: warmLatencies,
        avgMs: Number(
          (
            warmLatencies.reduce((s, x) => s + x, 0) / warmLatencies.length
          ).toFixed(2),
        ),
        p95Ms: sortedLat[p95Idx] ?? 0,
        maxMs: sortedLat.at(-1) ?? 0,
      };

      // Check Title-only vs Full-text on monochromatic and DOF.
      await input.fill("monochromatic");
      await waitForSearchDone(page);
      expect(
        await page.locator("#grove-search-results a").count(),
      ).toBeGreaterThanOrEqual(1);
      await page.locator("#grove-search-mode-title").click();
      await waitForSearchDone(page);
      expect(await page.locator("#grove-search-results a").count()).toBe(0);
      await page.locator("#grove-search-mode-default").click();
      await waitForSearchDone(page);

      // Verify alias badge visible for DOF and hidden in Title-only mode.
      await input.fill("DOF");
      await waitForSearchDone(page);
      const aliasBadges = await page
        .locator(".grove-search-badge.is-alias")
        .allTextContents();
      expect(aliasBadges.length).toBeGreaterThanOrEqual(2);
      expect(aliasBadges.every((b) => b.includes("DOF"))).toBe(true);
      await page.locator("#grove-search-mode-title").click();
      await waitForSearchDone(page);
      expect(await page.locator("#grove-search-results a").count()).toBe(0);
      await page.locator("#grove-search-mode-default").click();

      // Verify IME composition Enter never navigates!
      const urlBeforeIme = page.url();
      await input.dispatchEvent("compositionstart");
      await input.fill("Bayes");
      await input.evaluate((el) => {
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
            isComposing: true,
          }),
        );
      });
      await page.waitForTimeout(80);
      expect(page.url()).toBe(urlBeforeIme);
      await page.locator("#grove-search-modal").waitFor({ state: "visible" });
      expect(await page.locator("#grove-search-modal").isVisible()).toBe(true);
      await input.dispatchEvent("compositionend");
      await waitForSearchDone(page);

      // Verify Sampling notes D23 intersection + zero-results Clear filters button (never auto-widen!).
      await page.locator("#grove-search-mode-title").click();
      await input.fill("Sampling notes");
      await waitForSearchDone(page);
      const bothSampling = await page
        .locator("#grove-search-results a.grove-search-result")
        .evaluateAll((els) =>
          els.map((e) => e.getAttribute("data-article-id") ?? ""),
        );
      expect(bothSampling.sort()).toEqual([
        "kb-shared-title-field",
        "kb-shared-title-prob",
      ]);

      await page.locator("#grove-search-filters-toggle").click();
      await page
        .locator(
          'button[data-facet-kind="tag"][data-facet-value="Probability"]',
        )
        .click();
      await page
        .locator('button[data-facet-kind="tag"][data-facet-value="Optics"]')
        .click();
      await page
        .locator(
          'button[data-facet-kind="dir"][data-facet-value="probability"]',
        )
        .click();
      await page
        .locator(
          'button[data-facet-kind="dir"][data-facet-value="field-notes"]',
        )
        .click();
      await page
        .locator('button[data-facet-kind="lang"][data-facet-value="en"]')
        .click();
      await page
        .locator('button[data-facet-kind="lang"][data-facet-value="fr"]')
        .click();
      await waitForSearchDone(page);
      const filteredSampling = await page
        .locator("#grove-search-results a.grove-search-result")
        .evaluateAll((els) =>
          els.map((e) => e.getAttribute("data-article-id") ?? ""),
        );
      expect(filteredSampling).toEqual(["kb-shared-title-prob"]);

      // Zero results under conflicting filter -> offer Clear filters, never auto-widen!
      await page
        .locator(
          'button[data-facet-kind="dir"][data-facet-value="probability"]',
        )
        .click(); // leaves only field-notes, which lacks tag Probability
      await waitForSearchDone(page);
      expect(
        await page
          .locator("#grove-search-status")
          .getAttribute("data-search-state"),
      ).toBe("empty");
      await page
        .locator("#grove-search-zero-clear")
        .waitFor({ state: "visible" });
      expect(await page.locator("#grove-search-zero-clear").isVisible()).toBe(
        true,
      );
      await page.locator("#grove-search-zero-clear").click();
      await waitForSearchDone(page);
      expect(await page.locator("#grove-search-results a").count()).toBe(2);
      await page.locator("#grove-search-mode-default").click();

      // Verify collapsed <details> search hit expands before scrolling & clears 56px top bar!
      await input.fill("wavelength");
      await waitForSearchDone(page);
      await page
        .locator('#grove-search-results a[data-article-id="kb-aperture"]')
        .first()
        .click();
      await page.waitForURL(/\/a\/kb-aperture\/#blk-/);
      await page.waitForTimeout(80);
      const detailsCheck = await page.evaluate(() => {
        const d = document.querySelector<HTMLDetailsElement>(
          "#grove-article-body details",
        );
        const hash = location.hash.slice(1);
        const el = document.querySelector<HTMLElement>(
          `#grove-article-body [data-block-id="${hash}"]`,
        );
        const headerBottom =
          document.getElementById("grove-header")?.getBoundingClientRect()
            .bottom ?? 56;
        return {
          open: d?.open ?? false,
          top: el ? el.getBoundingClientRect().top : -1,
          headerBottom,
        };
      });
      expect(detailsCheck.open).toBe(true);
      expect(detailsCheck.top).toBeGreaterThanOrEqual(
        detailsCheck.headerBottom - 1,
      );

      // Verify D08: active reading to ~70%, tree open, search jump to ~95%, continue stays ~70%, Back restores search!
      await page.goto(`${server.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "networkidle",
      });
      const vpBox = await page.locator("#viewport").boundingBox();
      await page.mouse.move(
        vpBox!.x + vpBox!.width / 2,
        vpBox!.y + vpBox!.height / 2,
      );
      const maxScroll = await page.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        return Math.max(0, vp.scrollHeight - vp.clientHeight);
      });
      const target70 = Math.round(maxScroll * 0.7);
      for (let i = 0; i < 6; i++) {
        await page.mouse.wheel(0, target70 / 6);
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(120);
      const readBefore = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) =>
          k.includes(":reading"),
        );
        return key ? localStorage.getItem(key) : null;
      });
      expect(readBefore).not.toBeNull();
      const parsedBefore = JSON.parse(readBefore!) as Record<
        string,
        {
          readonly lastActivePoint: {
            readonly blockId: string;
            readonly blockOrder: number;
          };
        }
      >;
      const continueBlockBefore =
        parsedBefore["kb-lens-guide"]?.lastActivePoint.blockId;
      expect(continueBlockBefore).toBeTruthy();

      // Open Search, apply Optics filter, query collimated, click the LAST distant paragraph hit.
      await page.locator("#grove-search-trigger").click();
      await page.locator("#grove-search-filters-toggle").click();
      await page
        .locator('button[data-facet-kind="tag"][data-facet-value="Optics"]')
        .click();
      await page.locator("#grove-search-input").fill("collimated");
      await waitForSearchDone(page);
      const collimatedLinks = page.locator(
        '#grove-search-results a[data-article-id="kb-lens-guide"]',
      );
      expect(await collimatedLinks.count()).toBeGreaterThanOrEqual(2);
      await collimatedLinks.last().click();
      await page.waitForURL(/\/a\/kb-lens-guide\/#blk-/);
      await page.waitForTimeout(80);

      const readAfterJump = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) =>
          k.includes(":reading"),
        );
        return key ? localStorage.getItem(key) : null;
      });
      const parsedAfter = JSON.parse(readAfterJump!) as Record<
        string,
        {
          readonly lastActivePoint: {
            readonly blockId: string;
            readonly blockOrder: number;
          };
        }
      >;
      expect(parsedAfter["kb-lens-guide"]?.lastActivePoint.blockId).toBe(
        continueBlockBefore,
      );

      // Browser Back restores search keywords, active filter, and results!
      await page.goBack();
      await page.waitForTimeout(150);
      await page.locator("#grove-search-modal").waitFor({ state: "visible" });
      expect(await page.locator("#grove-search-modal").isVisible()).toBe(true);
      expect(await page.locator("#grove-search-input").inputValue()).toBe(
        "collimated",
      );
      expect(
        await page
          .locator('button[data-facet-kind="tag"][data-facet-value="Optics"]')
          .getAttribute("aria-pressed"),
      ).toBe("true");
      await waitForSearchDone(page);
      expect(
        await page.locator("#grove-search-results a").count(),
      ).toBeGreaterThanOrEqual(2);

      // Stale #blk-9999 explains fallback to top.
      await page.goto(`${server.baseUrl}a/kb-aperture/#blk-9999`, {
        waitUntil: "networkidle",
      });
      await page.locator("#grove-notice-banner").waitFor({ state: "visible" });
      expect(await page.locator("#grove-notice-banner").isVisible()).toBe(true);
      expect(await page.locator("#grove-notice-text").textContent()).toContain(
        "unavailable",
      );

      await context.close();
    }, 60_000);

    test("discards late response A arriving after B, discards buildId mismatch, and keeps offline Find working on HTTP 500", async () => {
      // 1. Late response A -> B via page.route delaying block-map shard for Bayes.
      const ctxStale = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const pageStale = await ctxStale.newPage();
      await pageStale.goto(server.baseUrl, { waitUntil: "networkidle" });

      // Warm manifest/pagefind/aliases first using a harmless query that doesn't touch kb-bayes-en's shard
      await pageStale.locator("#grove-search-trigger").click();
      await pageStale.locator("#grove-search-input").fill("zzzznomatch");
      await waitForSearchDone(pageStale);

      let releaseShardA!: () => void;
      const holdA = new Promise<void>((res) => {
        releaseShardA = res;
      });
      let sawFirstShard = false;
      await pageStale.route("**/block-map/*.json", async (route) => {
        if (!sawFirstShard) {
          sawFirstShard = true;
          await holdA;
        }
        await route.continue();
      });

      await pageStale.locator("#grove-search-input").fill("Bayes");
      await pageStale.waitForTimeout(40);
      await pageStale.locator("#grove-search-input").fill("ISO");
      await pageStale.waitForFunction(() => {
        const links = [...document.querySelectorAll("#grove-search-results a")];
        return links.some(
          (a) => a.getAttribute("data-article-id") === "kb-exposure-quick",
        );
      });
      releaseShardA();
      await pageStale.waitForTimeout(120);
      const displayedIds = await pageStale
        .locator("#grove-search-results a.grove-search-result")
        .evaluateAll((els) =>
          els.map((e) => e.getAttribute("data-article-id") ?? ""),
        );
      expect(displayedIds).toContain("kb-exposure-quick");
      expect(displayedIds.some((id) => id.startsWith("kb-bayes"))).toBe(false);
      await ctxStale.close();

      // 2. BuildId mismatch discard
      const ctxMismatch = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const pageMismatch = await ctxMismatch.newPage();
      await pageMismatch.route("**/_grove/manifest.json", async (route) => {
        const res = await route.fetch();
        const json = (await res.json()) as Record<string, unknown>;
        json["buildId"] = "mismatched-stale-build";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(json),
        });
      });
      await pageMismatch.goto(server.baseUrl, { waitUntil: "networkidle" });
      await pageMismatch.locator("#grove-search-trigger").click();
      await pageMismatch.locator("#grove-search-input").fill("Bayes");
      await pageMismatch.waitForTimeout(150);
      expect(
        await pageMismatch.locator("#grove-search-results a").count(),
      ).toBe(0);
      await ctxMismatch.close();

      // 3. HTTP 500 on /_grove/pagefind/* -> error state, tree usable, Find in article 3 stops + wrap + 0/0 + exact restore
      const ctxErr = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const pageErr = await ctxErr.newPage();
      await pageErr.route("**/_grove/pagefind/**", async (route) => {
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "Simulated index outage",
        });
      });
      await pageErr.goto(`${server.baseUrl}a/kb-find-stops/`, {
        waitUntil: "networkidle",
      });
      await pageErr.locator("#grove-search-trigger").click();
      await pageErr.locator("#grove-search-input").fill("prismstop");
      await waitForSearchDone(pageErr);
      expect(
        await pageErr
          .locator("#grove-search-status")
          .getAttribute("data-search-state"),
      ).toBe("error");
      expect(
        await pageErr.locator("#grove-search-status").textContent(),
      ).toContain("Search index unavailable");

      // Dismiss search with Esc -> tree remains usable
      await pageErr.keyboard.press("Escape");
      await pageErr.locator("#grove-search-modal").waitFor({ state: "hidden" });
      expect(await pageErr.locator("#grove-search-modal").isVisible()).toBe(
        false,
      );

      // Record initial reading storage + scroll + details state before Find
      await pageErr.evaluate(() => {
        const vp = document.getElementById("viewport")!;
        vp.scrollTop = 120;
      });
      const beforeFind = await pageErr.evaluate(() => {
        const key = Object.keys(localStorage).find((k) =>
          k.includes(":reading"),
        );
        return {
          scrollTop: document.getElementById("viewport")!.scrollTop,
          detailsOpen:
            document.querySelector<HTMLDetailsElement>(
              "#grove-article-body details",
            )?.open ?? false,
          reading: key ? localStorage.getItem(key) : null,
        };
      });
      expect(beforeFind.detailsOpen).toBe(false);

      await pageErr.locator("#grove-find-trigger").click();
      await pageErr.locator("#grove-find-bar").waitFor({ state: "visible" });
      expect(await pageErr.locator("#grove-find-bar").isVisible()).toBe(true);
      const findInput = pageErr.locator("#grove-find-input");
      await findInput.fill("prismstop");
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "1 / 3",
      );
      await pageErr.locator("#grove-find-next").click();
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "2 / 3",
      );
      expect(
        await pageErr.evaluate(
          () =>
            document.querySelector<HTMLDetailsElement>(
              "#grove-article-body details",
            )?.open ?? false,
        ),
      ).toBe(true);
      await pageErr.locator("#grove-find-next").click();
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "3 / 3",
      );
      await pageErr.locator("#grove-find-next").click();
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "1 / 3",
      );
      await pageErr.locator("#grove-find-prev").click();
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "3 / 3",
      );

      // Zero-match query shows 0 / 0
      await findInput.fill("zzzznohit");
      expect(await pageErr.locator("#grove-find-count").textContent()).toBe(
        "0 / 0",
      );

      // Esc restores exact disclosure state, scrollTop, and trigger focus with 0 progress writes!
      await pageErr.keyboard.press("Escape");
      await pageErr.locator("#grove-find-bar").waitFor({ state: "hidden" });
      expect(await pageErr.locator("#grove-find-bar").isVisible()).toBe(false);
      const afterFind = await pageErr.evaluate(() => {
        const key = Object.keys(localStorage).find((k) =>
          k.includes(":reading"),
        );
        return {
          scrollTop: document.getElementById("viewport")!.scrollTop,
          detailsOpen:
            document.querySelector<HTMLDetailsElement>(
              "#grove-article-body details",
            )?.open ?? false,
          activeId: document.activeElement?.id ?? "",
          reading: key ? localStorage.getItem(key) : null,
        };
      });
      expect(afterFind.detailsOpen).toBe(false);
      expect(
        Math.abs(afterFind.scrollTop - beforeFind.scrollTop),
      ).toBeLessThanOrEqual(1);
      expect(afterFind.activeId).toBe("grove-find-trigger");
      expect(afterFind.reading).toBe(beforeFind.reading);
      await ctxErr.close();
    }, 60_000);

    test("measures <= 1 CSS px motion displacement and captures m2-03-20261229-v1 visual candidates", async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const page = await ctx.newPage();

      // 1. Motion sampling for Search overlay & Find bar
      await page.goto(`${server.baseUrl}a/kb-aperture/`, {
        waitUntil: "networkidle",
      });
      const searchMotion = await sampleStationaryOverlayToggle(
        page,
        `${spec.name}-search-overlay`,
        "#grove-search-trigger",
        "escape",
      );
      const findMotion = await sampleStationaryOverlayToggle(
        page,
        `${spec.name}-find-bar`,
        "#grove-find-trigger",
        "button",
      );
      motionSummary[`${spec.name}-search`] = {
        verdict: searchMotion.verdict,
        globalPeakDeltaCssPx: searchMotion.globalPeakDeltaCssPx,
        globalFinalDeltaCssPx: searchMotion.globalFinalDeltaCssPx,
        reasons: searchMotion.reasons,
      };
      motionSummary[`${spec.name}-find`] = {
        verdict: findMotion.verdict,
        globalPeakDeltaCssPx: findMotion.globalPeakDeltaCssPx,
        globalFinalDeltaCssPx: findMotion.globalFinalDeltaCssPx,
        reasons: findMotion.reasons,
      };
      expect(searchMotion.verdict, JSON.stringify(searchMotion.reasons)).toBe(
        "Pass",
      );
      expect(findMotion.verdict, JSON.stringify(findMotion.reasons)).toBe(
        "Pass",
      );

      // 2. Capture visual candidates across viewports & themes
      const viewports = [
        { width: 1440, height: 900, label: "1440x900" },
        { width: 900, height: 1024, label: "900x1024" },
        { width: 390, height: 844, label: "390x844" },
        { width: 320, height: 700, label: "320x700" },
      ] as const;

      const saveCapture = async (
        state: string,
        vpLabel: string,
        theme: "light" | "dark",
        selectors: readonly string[],
      ) => {
        await page.waitForTimeout(40);
        const metrics = await auditUiMetrics(page, selectors);
        const file = `m2-03-${spec.name}-${theme}-${vpLabel}-${state}.png`;
        await page.screenshot({ path: join(EVIDENCE_DIR, file) });
        evidenceRecords.push({
          candidateId: "m2-03-20261229-v1",
          browser: spec.name,
          state,
          viewport: vpLabel,
          theme,
          file,
          overflowPx: metrics.overflowPx,
          minContrast: metrics.minContrast,
          lowestPair: metrics.lowestPair,
        });
        expect(metrics.overflowPx, `${file} overflow`).toBeLessThanOrEqual(1);
        expect(
          metrics.minContrast,
          `${file} contrast ${metrics.lowestPair}`,
        ).toBeGreaterThanOrEqual(4.5);
      };

      const searchSelectors = [
        ".grove-modal-title",
        ".grove-search-input",
        ".grove-search-mode-btn",
        ".grove-search-filter-toggle",
        ".grove-search-status",
        ".grove-search-result-title",
        ".grove-search-result-meta",
        ".grove-search-result-preview",
        ".grove-search-badge",
        ".grove-search-chip",
      ];
      const findSelectors = [
        ".grove-find-input",
        ".grove-find-count",
        ".grove-find-hit",
      ];

      for (const theme of ["light", "dark"] as const) {
        // Set theme explicitly via localStorage before navigating so screenshots always match theme name.
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(server.baseUrl, { waitUntil: "networkidle" });
        const curTheme = await page.evaluate(
          () => document.documentElement.getAttribute("data-theme") ?? "light",
        );
        if (curTheme !== theme) {
          await page.locator("#grove-theme-toggle").click();
        }

        // Multilingual search hits across viewports
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto(server.baseUrl, { waitUntil: "networkidle" });
          if (vp.width <= 760) {
            await page.locator("#grove-sidebar-toggle").click();
          }
          await page.locator("#grove-search-trigger").click();
          await page.locator("#grove-search-input").fill("光圈");
          await waitForSearchDone(page);
          await saveCapture("hits-alias", vp.label, theme, searchSelectors);
          await page.keyboard.press("Escape");
        }

        // Shared alias lookup showing visible Alias badges above the fold
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(server.baseUrl, { waitUntil: "networkidle" });
        await page.locator("#grove-search-trigger").click();
        await page.locator("#grove-search-input").fill("DOF");
        await waitForSearchDone(page);
        await saveCapture("alias-dof", "1440x900", theme, searchSelectors);
        await page.keyboard.press("Escape");

        // Active D23 filters & zero-results on 1440x900
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.locator("#grove-search-trigger").click();
        await page.locator("#grove-search-filters-toggle").click();
        await page
          .locator('button[data-facet-kind="tag"][data-facet-value="Optics"]')
          .click();
        await page
          .locator('button[data-facet-kind="lang"][data-facet-value="en"]')
          .click();
        await page.locator("#grove-search-input").fill("Bayes");
        await waitForSearchDone(page);
        await saveCapture("filters-zero", "1440x900", theme, searchSelectors);
        await page.locator("#grove-search-zero-clear").click();
        await page.keyboard.press("Escape");

        // Find-in-article bar open inside expanded <details>
        await page.goto(`${server.baseUrl}a/kb-find-stops/`, {
          waitUntil: "networkidle",
        });
        await page.locator("#grove-find-trigger").click();
        await page.locator("#grove-find-input").fill("prismstop");
        await page.locator("#grove-find-next").click();
        await saveCapture("find-bar", "1440x900", theme, findSelectors);
        await page.keyboard.press("Escape");
      }

      // Index-error state capture (1440x900 light + dark)
      await page.route("**/_grove/pagefind/**", async (route) => {
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "Simulated outage",
        });
      });
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(server.baseUrl, { waitUntil: "networkidle" });
        const curTheme = await page.evaluate(
          () => document.documentElement.getAttribute("data-theme") ?? "light",
        );
        if (curTheme !== theme) {
          await page.locator("#grove-theme-toggle").click();
        }
        await page.locator("#grove-search-trigger").click();
        await page.locator("#grove-search-input").fill("aperture");
        await waitForSearchDone(page);
        await saveCapture("index-error", "1440x900", theme, searchSelectors);
        await page.keyboard.press("Escape");
      }

      await ctx.close();
    }, 90_000);
  });
}
