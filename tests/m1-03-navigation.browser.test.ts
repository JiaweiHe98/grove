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
import {
  evaluateMotionTrace,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m103-browser-"));

function createDelayedMediaLibrary(dir: string): string {
  mkdirSync(join(dir, "content", "media", "assets"), { recursive: true });
  writeFileSync(
    join(dir, "knowledge.config.json"),
    JSON.stringify({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-delayed-media",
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
  // SVG without explicit width/height attributes to simulate unknown-size delayed media.
  writeFileSync(
    join(dir, "content", "media", "assets", "late-banner.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 280"><rect width="640" height="280" fill="#e6efe8"/><text x="24" y="145" font-size="24" fill="#1f2a23">Synthetic delayed banner</text></svg>',
  );
  const paragraphs = Array.from(
    { length: 28 },
    (_, i) =>
      `Delayed paragraph ${i + 1}: Verifying that visible reading text remains locked within one CSS pixel when media positioned above the viewport finishes loading asynchronously.`,
  ).join("\n\n");
  writeFileSync(
    join(dir, "content", "media", "late-media.md"),
    [
      "---",
      "id: kb-late-media",
      "title: Delayed media retention check",
      "language: en",
      "type: concept",
      "summary: Article with delayed un-sized SVG above long reading prose.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "![Synthetic delayed banner](assets/late-banner.svg)",
      "",
      "*Figure 1. Un-sized delayed SVG used to exercise ResizeObserver anchor pinning.*",
      "",
      "## Body",
      "",
      paragraphs,
      "",
    ].join("\n"),
  );
  return dir;
}

async function wheelScrollViewportToFraction(
  page: Page,
  fraction: number,
): Promise<number> {
  const box = await page.locator("#viewport").boundingBox();
  if (!box) throw new Error("#viewport boundingBox missing");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  const info = await page.evaluate(() => {
    const vp = document.getElementById("viewport")!;
    return {
      top: vp.scrollTop,
      max: Math.max(0, vp.scrollHeight - vp.clientHeight),
    };
  });
  const target = Math.round(info.max * fraction);
  const delta = target - info.top;
  const stepCount = 6;
  const stepDelta = delta / stepCount;
  for (let i = 0; i < stepCount; i++) {
    await page.mouse.wheel(0, stepDelta);
    await page.waitForTimeout(35);
  }
  let prevTop = await page.evaluate(
    () => document.getElementById("viewport")!.scrollTop,
  );
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(60);
    const curTop = await page.evaluate(
      () => document.getElementById("viewport")!.scrollTop,
    );
    if (Math.abs(curTop - prevTop) <= 0.5) {
      return curTop;
    }
    prevTop = curTop;
  }
  return prevTop;
}

async function runDelayedImageMotionCheck(
  page: Page,
  url: string,
  imagePattern: string,
  scenarioId: string,
) {
  let releaseImage!: () => void;
  const imageHold = new Promise<void>((res) => {
    releaseImage = res;
  });
  let imageRequested!: () => void;
  const imageRequestedPromise = new Promise<void>((res) => {
    imageRequested = res;
  });

  await page.route(imagePattern, async (route) => {
    imageRequested();
    await imageHold;
    await route.continue();
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#grove-article-body [data-block-id]");

  // Scroll to nonzero position below the figure before letting the image finish.
  await page.evaluate(() => {
    const vp = document.getElementById("viewport")!;
    vp.scrollTop = 700;
  });
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    // Ensure a reading gesture event triggers pinned anchor registration for this scrolled view.
    document.getElementById("viewport")!.dispatchEvent(new Event("scroll"));
  });

  // Wait up to 1s if browser hasn't requested the lazy image yet; nudge scroll if needed.
  const gotReq = await Promise.race([
    imageRequestedPromise.then(() => true),
    page.waitForTimeout(200).then(() => false),
  ]);
  if (!gotReq) {
    await page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>(
        "#grove-article-body img",
      );
      if (img) img.loading = "eager";
    });
    await Promise.race([imageRequestedPromise, page.waitForTimeout(500)]);
  }

  const probe = await page.evaluate(() => {
    const header = document.getElementById("grove-header")!;
    const headerBottom = header.getBoundingClientRect().bottom;
    const blocks = [
      ...document.querySelectorAll<HTMLElement>(
        "#grove-article-body [data-block-id]",
      ),
    ];
    const anchorEl =
      blocks.find((b) => {
        const r = b.getBoundingClientRect();
        return r.height > 0 && r.bottom > headerBottom + 10;
      }) ?? blocks[0]!;
    const anchorId = anchorEl.getAttribute("data-block-id")!;
    const img = document.querySelector<HTMLImageElement>(
      "#grove-article-body img",
    );

    const measure = () => {
      const h = header.getBoundingClientRect();
      const s = document
        .getElementById("grove-sidebar")!
        .getBoundingClientRect();
      const a = anchorEl.getBoundingClientRect();
      return {
        header: { x: h.x, y: h.y, width: h.width, height: h.height },
        sidebar: { x: s.x, y: s.y, width: s.width, height: s.height },
        readingAnchor: { x: a.x, y: a.y, width: a.width, height: a.height },
      };
    };

    const samples: MotionFrameSample[] = [];
    let frameIndex = 0;
    let done = false;
    let asyncRecorded = false;

    const push = (
      capturePoint: MotionFrameSample["capturePoint"],
      ts?: number,
      advanceFrame = true,
    ) => {
      const recordedFrameIndex = advanceFrame
        ? frameIndex
        : Math.max(0, frameIndex - 1);
      samples.push({
        frameIndex: recordedFrameIndex,
        timestampMs: ts ?? performance.now(),
        capturePoint,
        anchors: measure(),
      });
      if (advanceFrame) frameIndex += 1;
    };

    push("pre-click");
    push("press");

    const w = window as unknown as {
      __groveFinishProbe?: () => Promise<{
        samples: MotionFrameSample[];
        scrollBefore: number;
        scrollAfter: number;
        anchorId: string;
        imgComplete: boolean;
      }>;
    };
    const scrollBefore = document.getElementById("viewport")!.scrollTop;
    let resolveFinish!: (val: {
      samples: MotionFrameSample[];
      scrollBefore: number;
      scrollAfter: number;
      anchorId: string;
      imgComplete: boolean;
    }) => void;
    const finishPromise = new Promise<{
      samples: MotionFrameSample[];
      scrollBefore: number;
      scrollAfter: number;
      anchorId: string;
      imgComplete: boolean;
    }>((res) => {
      resolveFinish = res;
    });

    let rafCount = 0;
    const loop = (ts: number) => {
      if (done) return;
      rafCount += 1;
      if (rafCount === 1) {
        push("first-paint", ts, true);
      } else {
        push("per-rendered-frame", ts, true);
      }
      if (!asyncRecorded && img && img.complete && img.naturalWidth > 0) {
        asyncRecorded = true;
        push("async-completion", ts, false);
        setTimeout(() => {
          done = true;
          push("settled", undefined, false);
          resolveFinish({
            samples,
            scrollBefore,
            scrollAfter: document.getElementById("viewport")!.scrollTop,
            anchorId,
            imgComplete: img.complete,
          });
        }, 80);
      }
      if (!done && rafCount < 180) {
        requestAnimationFrame(loop);
      } else if (!done) {
        done = true;
        if (!asyncRecorded) push("async-completion", ts, false);
        push("settled", undefined, false);
        resolveFinish({
          samples,
          scrollBefore,
          scrollAfter: document.getElementById("viewport")!.scrollTop,
          anchorId,
          imgComplete: img ? img.complete : false,
        });
      }
    };
    requestAnimationFrame(loop);
    w.__groveFinishProbe = () => finishPromise;
    return { started: true, anchorId };
  });

  expect(probe.started).toBe(true);
  await page.waitForTimeout(120);
  releaseImage();

  const result = await page.evaluate(() =>
    (
      window as unknown as {
        __groveFinishProbe: () => Promise<{
          samples: MotionFrameSample[];
          scrollBefore: number;
          scrollAfter: number;
          anchorId: string;
          imgComplete: boolean;
        }>;
      }
    ).__groveFinishProbe(),
  );
  await page.unroute(imagePattern);

  expect(result.imgComplete).toBe(true);
  const evaluation = evaluateMotionTrace(
    {
      scenarioId,
      samples: result.samples,
      interrupted: false,
      timedOut: false,
    },
    {
      scenarioId,
      anchors: ["header", "sidebar", "readingAnchor"],
      maxPeakCssPx: 1,
      maxFrameGapMs: 50,
      minFrameSamples: 3,
    },
  );
  expect(
    evaluation.verdict,
    `${scenarioId} failed: ${evaluation.reasons.map((r) => r.message).join(" | ")}`,
  ).toBe("Pass");
  expect(evaluation.globalPeakDeltaCssPx).toBeLessThanOrEqual(1);
}

let alphaServer: StaticTestServer;
let mediaServer: StaticTestServer;

beforeAll(async () => {
  const alphaOut = join(WORK_ROOT, "alpha-site");
  await buildStaticSite({ libraryDir: LIB_ALPHA, outDir: alphaOut });
  alphaServer = await startBuiltSiteServer(alphaOut);

  const mediaLib = createDelayedMediaLibrary(join(WORK_ROOT, "media-lib"));
  const mediaOut = join(WORK_ROOT, "media-site");
  await buildStaticSite({ libraryDir: mediaLib, outDir: mediaOut });
  mediaServer = await startBuiltSiteServer(mediaOut);
}, 60_000);

afterAll(async () => {
  await alphaServer?.close();
  await mediaServer?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

for (const spec of [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
]) {
  describe(`M1-03 navigation & retention (${spec.name})`, () => {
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

    test("V04: separates ordinary, zero-flash continue, explicit fragment, D08/D09 persistence, and per-visit history snapshots", async () => {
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

      // 1. Open kb-lens-guide, scroll actively to ~80%, then backtrack to ~30% (D09).
      await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "networkidle",
      });
      await page.waitForSelector("#grove-article-body [data-block-id]");
      await wheelScrollViewportToFraction(page, 0.8);
      const after80 = await page.evaluate(() => {
        const store = (
          window as unknown as {
            __groveStaticStore: { readRaw(k: string): string | null };
          }
        ).__groveStaticStore;
        const map = JSON.parse(
          store.readRaw("readingStates") ?? "{}",
        ) as Record<
          string,
          {
            lastActivePoint: { blockOrder: number; totalBlocks: number };
            farthestActivePoint: { blockOrder: number; totalBlocks: number };
          }
        >;
        return map["kb-lens-guide"] ?? null;
      });
      expect(after80).not.toBeNull();
      const farthestAt80 = after80!.farthestActivePoint.blockOrder;
      expect(farthestAt80).toBeGreaterThan(2);

      const continueScrollTarget = await wheelScrollViewportToFraction(
        page,
        0.3,
      );
      expect(continueScrollTarget).toBeGreaterThan(50);

      // Reload and confirm D09 persistence (continue < farthest).
      await page.reload({ waitUntil: "networkidle" });
      const persisted = await page.evaluate(() => {
        const store = (
          window as unknown as {
            __groveStaticStore: { readRaw(k: string): string | null };
          }
        ).__groveStaticStore;
        const map = JSON.parse(
          store.readRaw("readingStates") ?? "{}",
        ) as Record<
          string,
          {
            lastActivePoint: {
              blockOrder: number;
              totalBlocks: number;
              blockId: string;
              viewportOffsetPx: number;
            };
            farthestActivePoint: { blockOrder: number; totalBlocks: number };
          }
        >;
        return map["kb-lens-guide"] ?? null;
      });
      expect(persisted).not.toBeNull();
      expect(persisted!.farthestActivePoint.blockOrder).toBeGreaterThanOrEqual(
        farthestAt80,
      );
      expect(persisted!.lastActivePoint.blockOrder).toBeLessThan(
        persisted!.farthestActivePoint.blockOrder,
      );

      // 2. Ordinary click via sidebar tree opens at top preserving sidebar state (D08).
      await page.evaluate(() => {
        const sb = document.getElementById("grove-sidebar")!;
        sb.scrollTop = 42;
      });
      const sbScrollBefore = await page.evaluate(
        () => document.getElementById("grove-sidebar")!.scrollTop,
      );
      await page.locator('#grove-sidebar a[href="/a/kb-aperture/"]').click();
      await page.waitForURL("**/a/kb-aperture/");
      await page.waitForSelector(".grove-article h1");
      const ordinaryState = await page.evaluate(() => ({
        vpTop: document.getElementById("viewport")!.scrollTop,
        sbTop: document.getElementById("grove-sidebar")!.scrollTop,
        intent: (window as unknown as { __groveLastIntent?: string })
          .__groveLastIntent,
      }));
      expect(ordinaryState.vpTop).toBe(0);
      expect(ordinaryState.intent).toBe("ordinary");
      expect(
        Math.abs(ordinaryState.sbTop - sbScrollBefore),
      ).toBeLessThanOrEqual(1);

      // 3. Navigate to Home and verify Continue reading card + Overview farthest hydration.
      await page.locator('#grove-sidebar a[href="/"]').first().click();
      await page.waitForURL(`${alphaServer.baseUrl}`);
      await page
        .locator("#grove-home-continue-section")
        .waitFor({ state: "visible" });
      const continueCard = page
        .locator('#grove-home-continue-grid a[data-grove-intent="continue"]')
        .first();
      expect(await continueCard.textContent()).toContain(
        "Multi-element lens alignment guide",
      );

      // Attach rAF & after-swap monitor BEFORE clicking Continue reading -> assert ZERO frames at top!
      await page.evaluate(() => {
        const w = window as unknown as {
          __groveContinueFrames: {
            phase: string;
            scrollTop: number;
            path: string;
          }[];
        };
        w.__groveContinueFrames = [];
        const onSwap = () => {
          const vp = document.getElementById("viewport");
          w.__groveContinueFrames.push({
            phase: "after-swap",
            scrollTop: vp ? vp.scrollTop : -1,
            path: window.location.pathname,
          });
          let left = 6;
          const step = () => {
            const curVp = document.getElementById("viewport");
            w.__groveContinueFrames.push({
              phase: "raf",
              scrollTop: curVp ? curVp.scrollTop : -1,
              path: window.location.pathname,
            });
            left -= 1;
            if (left > 0) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
          document.removeEventListener("astro:after-swap", onSwap);
        };
        document.addEventListener("astro:after-swap", onSwap);
      });

      await continueCard.click();
      await page.waitForURL("**/a/kb-lens-guide/**");
      await page.waitForTimeout(220);

      const continueFrames = await page.evaluate(() => {
        const w = window as unknown as {
          __groveContinueFrames: {
            phase: string;
            scrollTop: number;
            path: string;
          }[];
        };
        return {
          frames: w.__groveContinueFrames,
          settledTop: document.getElementById("viewport")!.scrollTop,
          intent: (window as unknown as { __groveLastIntent?: string })
            .__groveLastIntent,
          urlSearch: window.location.search,
        };
      });
      expect(continueFrames.intent).toBe("continue");
      expect(continueFrames.urlSearch).toBe("");
      expect(continueFrames.frames.length).toBeGreaterThanOrEqual(4);
      const lensFrames = continueFrames.frames.filter((f) =>
        f.path.includes("/a/kb-lens-guide/"),
      );
      expect(lensFrames.length).toBeGreaterThanOrEqual(4);
      for (const f of lensFrames) {
        expect(
          f.scrollTop,
          `Continue reading flashed to top during ${f.phase}`,
        ).toBeGreaterThan(0);
      }
      expect(
        Math.abs(continueFrames.settledTop - continueScrollTarget),
      ).toBeLessThanOrEqual(24);

      // 4. Explicit fragment jump via Outline clears 56px header without advancing farthest (D08).
      const beforeExplicit = await page.evaluate(() => {
        const store = (
          window as unknown as {
            __groveStaticStore: { readRaw(k: string): string | null };
          }
        ).__groveStaticStore;
        const map = JSON.parse(
          store.readRaw("readingStates") ?? "{}",
        ) as Record<string, { farthestActivePoint: { blockOrder: number } }>;
        return {
          scrollTop: document.getElementById("viewport")!.scrollTop,
          farthest: map["kb-lens-guide"]!.farthestActivePoint.blockOrder,
        };
      });

      await page.locator('#grove-right-rail a[href="#field-check"]').click();
      await page.waitForTimeout(100);
      const afterExplicit = await page.evaluate(() => {
        const h = document.getElementById("field-check")!;
        const hdr = document.getElementById("grove-header")!;
        const store = (
          window as unknown as {
            __groveStaticStore: { readRaw(k: string): string | null };
          }
        ).__groveStaticStore;
        const map = JSON.parse(
          store.readRaw("readingStates") ?? "{}",
        ) as Record<string, { farthestActivePoint: { blockOrder: number } }>;
        return {
          headingTop: h.getBoundingClientRect().top,
          headerBottom: hdr.getBoundingClientRect().bottom,
          farthest: map["kb-lens-guide"]!.farthestActivePoint.blockOrder,
          intent: (window as unknown as { __groveLastIntent?: string })
            .__groveLastIntent,
        };
      });
      expect(afterExplicit.intent).toBe("explicit");
      expect(afterExplicit.headingTop).toBeGreaterThanOrEqual(
        afterExplicit.headerBottom - 1,
      );
      expect(afterExplicit.farthest).toBe(beforeExplicit.farthest);

      // Back from same-page #field-check returns to exact pre-jump scroll position.
      await page.goBack();
      await page.waitForTimeout(100);
      const backFromHash = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(
        Math.abs(backFromHash - beforeExplicit.scrollTop),
      ).toBeLessThanOrEqual(2);

      // 5. Overview hydrates Farthest progress section.
      await page.locator('#grove-sidebar a[href="/overview/"]').click();
      await page.waitForURL("**/overview/");
      await page.waitForSelector("#grove-overview-farthest .grove-list-row");
      expect(
        await page.locator("#grove-overview-farthest").textContent(),
      ).toContain("Multi-element lens alignment guide");

      // 6. Two independent visits to kb-lens-guide restore independent scroll snapshots via Back/Forward.
      await page.goto(`${alphaServer.baseUrl}a/kb-lens-guide/`, {
        waitUntil: "networkidle",
      });
      await page.evaluate(() => {
        document.getElementById("viewport")!.scrollTop = 250;
      });
      await page.waitForTimeout(40);
      const visit1Scroll = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );

      await page.locator('#grove-sidebar a[href="/a/kb-aperture/"]').click();
      await page.waitForURL("**/a/kb-aperture/");
      await page.waitForTimeout(60);

      await page
        .locator('#grove-sidebar a[href="/a/kb-lens-guide/"]')
        .first()
        .click();
      await page.waitForURL("**/a/kb-lens-guide/");
      await page.evaluate(() => {
        document.getElementById("viewport")!.scrollTop = 900;
      });
      await page.waitForTimeout(40);
      const visit2Scroll = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(visit2Scroll - visit1Scroll)).toBeGreaterThan(300);

      // Navigate away to /favorites/ so we can traverse back to Visit 2, Aperture, Visit 1.
      await page.locator('#grove-sidebar a[href="/favorites/"]').click();
      await page.waitForURL("**/favorites/");
      await page.waitForSelector("#grove-dynamic-list");

      const traverseAndWait = async (
        action: () => Promise<unknown>,
        expectedUrlGlob: string,
      ): Promise<void> => {
        await page.evaluate(() => {
          const w = window as unknown as { __groveSwapped?: boolean };
          w.__groveSwapped = false;
          const onSwap = () => {
            w.__groveSwapped = true;
            document.removeEventListener("astro:after-swap", onSwap);
          };
          document.addEventListener("astro:after-swap", onSwap);
        });
        await action();
        await page.waitForURL(expectedUrlGlob);
        await page.waitForFunction(
          () =>
            (window as unknown as { __groveSwapped?: boolean })
              .__groveSwapped === true,
          undefined,
          { timeout: 10_000 },
        );
        await page.waitForTimeout(40);
      };

      await traverseAndWait(() => page.goBack(), "**/a/kb-lens-guide/");
      const restoredVisit2 = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(restoredVisit2 - visit2Scroll)).toBeLessThanOrEqual(4);

      await traverseAndWait(() => page.goBack(), "**/a/kb-aperture/");

      await traverseAndWait(() => page.goBack(), "**/a/kb-lens-guide/");
      const restoredVisit1 = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(restoredVisit1 - visit1Scroll)).toBeLessThanOrEqual(4);

      await traverseAndWait(() => page.goForward(), "**/a/kb-aperture/");
      await traverseAndWait(() => page.goForward(), "**/a/kb-lens-guide/");
      const fwdVisit2 = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      expect(Math.abs(fwdVisit2 - visit2Scroll)).toBeLessThanOrEqual(4);

      expect(unexpectedRequests).toEqual([]);
      await page.close();
    }, 60_000);

    test("V06: retains reading anchor across delayed images (<= 1 CSS px), discards stale preview A behind B, and degrades cleanly on HTTP 500", async () => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      const unexpectedRequests: string[] = [];
      page.on("request", (req) => {
        const u = req.url();
        if (
          u.includes("/api/") ||
          u.includes("/notes/") ||
          (!u.startsWith(alphaServer.origin) &&
            !u.startsWith(mediaServer.origin))
        ) {
          if (!u.startsWith("data:")) unexpectedRequests.push(u);
        }
      });

      // 1. Intrinsic-ratio SVG in lib-alpha lens-guide delayed via route.
      await runDelayedImageMotionCheck(
        page,
        `${alphaServer.baseUrl}a/kb-lens-guide/`,
        "**/assets/lens-diagram*.svg",
        `${spec.name}-v06-lib-alpha-svg`,
      );

      // 2. Un-sized delayed SVG in synthetic media fixture.
      await runDelayedImageMotionCheck(
        page,
        `${mediaServer.baseUrl}a/kb-late-media/`,
        "**/assets/late-banner*.svg",
        `${spec.name}-v06-unsized-svg`,
      );

      // 3. Stale preview A (300ms) behind newer preview B (20ms) -> B wins, A discarded as stale.
      await page.goto(`${alphaServer.baseUrl}a/kb-aperture/`, {
        waitUntil: "networkidle",
      });
      await page.route("**/_grove/previews/*.json", async (route) => {
        const reqUrl = route.request().url();
        try {
          const response = await route.fetch();
          const body = await response.text();
          if (body.includes('"kb-aperture"')) {
            await new Promise((r) => setTimeout(r, 320));
          } else {
            await new Promise((r) => setTimeout(r, 20));
          }
          await route.fulfill({
            response,
            body,
            headers: { ...response.headers(), "x-grove-test-url": reqUrl },
          });
        } catch {
          // Request may already be aborted by the newer preview generation.
        }
      });

      const previewRace = await page.evaluate(async () => {
        const load = (
          window as unknown as {
            __groveLoadPreview: (
              id: string,
              fragment?: string,
            ) => Promise<{
              ok: boolean;
              stale: boolean;
              error: string | null;
            }>;
          }
        ).__groveLoadPreview;
        const pA = load("kb-aperture");
        await new Promise((r) => setTimeout(r, 30));
        const pB = load("kb-lens-guide");
        const [resA, resB] = await Promise.all([pA, pB]);
        const box = document.getElementById("grove-preview-status")!;
        return {
          resA,
          resB,
          shownId: box.getAttribute("data-preview-article-id"),
          hidden: box.hidden,
        };
      });
      await page.unroute("**/_grove/previews/*.json");

      expect(previewRace.resB.ok).toBe(true);
      expect(previewRace.resA.stale).toBe(true);
      expect(previewRace.shownId).toBe("kb-lens-guide");
      expect(previewRace.hidden).toBe(false);

      // 4. HTTP 500 shard failure leaves direct links and reading position intact.
      await page.evaluate(() => {
        document.getElementById("viewport")!.scrollTop = 180;
      });
      const beforeErrScroll = await page.evaluate(
        () => document.getElementById("viewport")!.scrollTop,
      );
      await page.route("**/_grove/previews/*.json", async (route) => {
        await route.fulfill({ status: 500, body: "Internal error" });
      });
      const errOutcome = await page.evaluate(async () => {
        const load = (
          window as unknown as {
            __groveLoadPreview: (
              id: string,
            ) => Promise<{ ok: boolean; error: string | null }>;
          }
        ).__groveLoadPreview;
        const res = await load("kb-depth-en");
        const box = document.getElementById("grove-preview-status")!;
        return {
          res,
          hidden: box.hidden,
          vpTop: document.getElementById("viewport")!.scrollTop,
          linkCount: document.querySelectorAll("#grove-right-rail a").length,
        };
      });
      await page.unroute("**/_grove/previews/*.json");

      expect(errOutcome.res.ok).toBe(false);
      expect(errOutcome.hidden).toBe(true);
      expect(errOutcome.vpTop).toBe(beforeErrScroll);
      expect(errOutcome.linkCount).toBeGreaterThan(0);

      expect(unexpectedRequests).toEqual([]);
      await page.close();
    }, 60_000);
  });
}
