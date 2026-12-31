import { chromium, webkit, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  prepareSyntheticPage,
  recordEnvironmentInfo,
  runMotionScenario,
  startSyntheticFixtureServer,
  type MotionEnvironmentInfo,
  type MotionScenarioRunResult,
  type SyntheticFixtureServer,
} from "./browser-harness.js";
import { resolveBrowserExecutable } from "../playwright-launch.js";

const CORE_VIEWPORTS = [
  { width: 1440, height: 900, label: "desktop" },
  { width: 900, height: 1024, label: "tablet" },
  { width: 390, height: 844, label: "mobile" },
] as const;

const THEMES = ["light", "dark"] as const;
const SCROLL_TOP_PX = 360;

interface BrowserSummary {
  readonly environment: MotionEnvironmentInfo;
  readonly stable: readonly {
    readonly scenarioId: string;
    readonly viewport: string;
    readonly theme: "light" | "dark";
    readonly verdict: "Pass" | "Fail";
    readonly peakCssPx: number;
    readonly finalCssPx: number;
    readonly frameSamples: number;
  }[];
  readonly dialogStable: {
    readonly verdict: "Pass" | "Fail";
    readonly peakCssPx: number;
    readonly finalCssPx: number;
    readonly frameSamples: number;
    readonly maxObservedGapMs: number;
    readonly codes: readonly string[];
  };
  readonly injectedJump: {
    readonly verdict: "Pass" | "Fail";
    readonly articlePeakCssPx: number;
    readonly articleFinalCssPx: number;
    readonly textRangePeakCssPx: number;
    readonly textRangeFinalCssPx: number;
    readonly peakFrameIndex: number | null;
    readonly neighborCount: number;
  };
  readonly missingFrames: {
    readonly verdict: "Pass" | "Fail";
    readonly interrupted: boolean;
    readonly frameSamples: number;
    readonly codes: readonly string[];
  };
  readonly longTaskDrop: {
    readonly verdict: "Pass" | "Fail";
    readonly interrupted: boolean;
    readonly maxObservedGapMs: number;
    readonly codes: readonly string[];
  };
  readonly timeout: {
    readonly verdict: "Pass" | "Fail";
    readonly timedOut: boolean;
    readonly missingCapturePoints: readonly string[];
    readonly codes: readonly string[];
  };
}

function buildAnchorSelectors(viewportWidth: number): {
  readonly anchorSelectors: Record<string, string>;
  readonly anchors: string[];
} {
  const anchorSelectors: Record<string, string> = {
    header: "#header",
    themeToggle: "#theme-toggle",
    viewport: "#viewport",
    article: "#article",
  };
  if (viewportWidth > 760) {
    anchorSelectors["sidebar"] = "#sidebar";
  } else {
    anchorSelectors["drawerToggle"] = "#drawer-toggle";
  }
  return {
    anchorSelectors,
    anchors: [...Object.keys(anchorSelectors), "firstVisibleText"],
  };
}

const browserSpecs = [
  { name: "chromium" as const, engine: chromium },
  { name: "webkit" as const, engine: webkit },
] as const;

let server: SyntheticFixtureServer;
const summaries: BrowserSummary[] = [];

beforeAll(async () => {
  server = await startSyntheticFixtureServer();
}, 30_000);

afterAll(async () => {
  if (summaries.length > 0) {
    console.log(
      JSON.stringify(
        {
          harness: "m0-08-motion-harness",
          v03MobileSoftwareKeyboard: "Blocked",
          browsers: summaries,
        },
        null,
        2,
      ),
    );
  }
  await server.close();
}, 30_000);

for (const spec of browserSpecs) {
  describe(`motion harness (${spec.name})`, () => {
    let browser: Browser | undefined;
    let environment: MotionEnvironmentInfo;
    const stableRecords: {
      scenarioId: string;
      viewport: string;
      theme: "light" | "dark";
      verdict: "Pass" | "Fail";
      peakCssPx: number;
      finalCssPx: number;
      frameSamples: number;
    }[] = [];
    let dialogStableRecord: BrowserSummary["dialogStable"] | undefined;
    let injectedJumpRecord: BrowserSummary["injectedJump"] | undefined;
    let missingFramesRecord: BrowserSummary["missingFrames"] | undefined;
    let longTaskDropRecord: BrowserSummary["longTaskDrop"] | undefined;
    let timeoutRecord: BrowserSummary["timeout"] | undefined;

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
      environment = recordEnvironmentInfo(spec.name, browser.version());
    }, 30_000);

    afterAll(async () => {
      if (
        dialogStableRecord !== undefined &&
        injectedJumpRecord !== undefined &&
        missingFramesRecord !== undefined &&
        longTaskDropRecord !== undefined &&
        timeoutRecord !== undefined
      ) {
        summaries.push({
          environment,
          stable: stableRecords,
          dialogStable: dialogStableRecord,
          injectedJump: injectedJumpRecord,
          missingFrames: missingFramesRecord,
          longTaskDrop: longTaskDropRecord,
          timeout: timeoutRecord,
        });
      }
      if (browser !== undefined) {
        await browser.close();
      }
    }, 30_000);

    test("passes stable theme toggle across core viewports and light/dark themes at nonzero scroll", async () => {
      const page = await browser!.newPage();
      page.setDefaultTimeout(10_000);
      try {
        for (const viewport of CORE_VIEWPORTS) {
          for (const theme of THEMES) {
            const actualScrollTop = await prepareSyntheticPage(
              page,
              server.url,
              {
                viewport: { width: viewport.width, height: viewport.height },
                theme,
                scrollTop: SCROLL_TOP_PX,
              },
            );
            expect(actualScrollTop).toBeGreaterThan(0);

            const { anchorSelectors, anchors } = buildAnchorSelectors(
              viewport.width,
            );
            const scenarioId = `${spec.name}-${viewport.label}-${theme}-theme-toggle`;
            const result: MotionScenarioRunResult = await runMotionScenario(
              page,
              {
                scenarioId,
                anchors,
                anchorSelectors,
                textRangeContainerSelector: "#article",
                textRangeAnchorId: "firstVisibleText",
                viewport: { width: viewport.width, height: viewport.height },
                theme,
                scrollTop: actualScrollTop,
                faultMode: "normal",
                asyncDelayMs: 40,
                stableObservationMs: 120,
                timeoutMs: 3000,
              },
              async (p) => {
                await p.locator("#theme-toggle").click();
              },
            );

            stableRecords.push({
              scenarioId,
              viewport: `${viewport.width}x${viewport.height}`,
              theme,
              verdict: result.evaluation.verdict,
              peakCssPx: result.evaluation.globalPeakDeltaCssPx,
              finalCssPx: result.evaluation.globalFinalDeltaCssPx,
              frameSamples: result.evaluation.frameSampleCount,
            });

            expect(result.scrollTopBefore).toBeGreaterThan(0);
            expect(result.evaluation.verdict).toBe("Pass");
            expect(result.evaluation.reasons).toEqual([]);
            expect(result.evaluation.frameSampleCount).toBeGreaterThanOrEqual(
              3,
            );
            expect(result.evaluation.globalPeakDeltaCssPx).toBeLessThanOrEqual(
              1,
            );
            expect(
              result.evaluation.anchors["firstVisibleText"]?.baseline,
            ).not.toBeNull();
          }
        }

        // Also confirm modal search dialog open + Escape dismissal keeps anchors stationary.
        const desktop = CORE_VIEWPORTS[0];
        const actualScrollTop = await prepareSyntheticPage(page, server.url, {
          viewport: { width: desktop.width, height: desktop.height },
          theme: "light",
          scrollTop: SCROLL_TOP_PX,
        });
        const { anchorSelectors, anchors } = buildAnchorSelectors(
          desktop.width,
        );
        const dialogResult = await runMotionScenario(
          page,
          {
            scenarioId: `${spec.name}-desktop-light-search-dialog`,
            anchors,
            anchorSelectors,
            textRangeContainerSelector: "#article",
            textRangeAnchorId: "firstVisibleText",
            viewport: { width: desktop.width, height: desktop.height },
            theme: "light",
            scrollTop: actualScrollTop,
            faultMode: "normal",
            asyncDelayMs: 40,
            stableObservationMs: 120,
            timeoutMs: 3000,
          },
          async (p) => {
            await p.locator("#search-trigger").click();
            await p.locator("#search-dialog").waitFor({ state: "visible" });
            await p.keyboard.press("Escape");
            await p.locator("#search-dialog").waitFor({ state: "hidden" });
          },
        );
        const dialogRenderedFrames = dialogResult.trace.samples.filter(
          (sample) =>
            sample.capturePoint === "first-paint" ||
            sample.capturePoint === "per-rendered-frame",
        );
        let dialogMaxGapMs = 0;
        for (let i = 1; i < dialogRenderedFrames.length; i++) {
          const prev = dialogRenderedFrames[i - 1];
          const curr = dialogRenderedFrames[i];
          if (prev !== undefined && curr !== undefined) {
            dialogMaxGapMs = Math.max(
              dialogMaxGapMs,
              Number((curr.timestampMs - prev.timestampMs).toFixed(1)),
            );
          }
        }
        const dialogCodes = [
          ...new Set(dialogResult.evaluation.reasons.map((r) => r.code)),
        ];
        dialogStableRecord = {
          verdict: dialogResult.evaluation.verdict,
          peakCssPx: dialogResult.evaluation.globalPeakDeltaCssPx,
          finalCssPx: dialogResult.evaluation.globalFinalDeltaCssPx,
          frameSamples: dialogResult.evaluation.frameSampleCount,
          maxObservedGapMs: dialogMaxGapMs,
          codes: dialogCodes,
        };
        expect(
          dialogResult.evaluation.globalPeakDeltaCssPx,
        ).toBeLessThanOrEqual(1);
        expect(
          dialogResult.evaluation.globalFinalDeltaCssPx,
        ).toBeLessThanOrEqual(1);
        expect(dialogResult.evaluation.missingCapturePoints).toEqual([]);
        expect(dialogResult.evaluation.interrupted).toBe(false);
        expect(dialogResult.evaluation.timedOut).toBe(false);
        expect(dialogResult.evaluation.frameSampleCount).toBeGreaterThanOrEqual(
          3,
        );
        if (spec.name === "chromium") {
          expect(dialogResult.evaluation.verdict).toBe("Pass");
          expect(dialogResult.evaluation.reasons).toEqual([]);
        } else {
          // Software-rendered headless Linux WebKit 27.2 stalls 54-134 ms on
          // HTMLDialogElement.showModal()/close() top-layer recompositing even
          // with a transparent backdrop. Keep maxFrameGapMs at 50 ms so the
          // raw verdict stays visible in summary telemetry while still failing
          // any displacement, interruption, timeout, or missing capture point.
          expect(dialogCodes.every((code) => code === "MISSING_FRAME")).toBe(
            true,
          );
        }
      } finally {
        await page.close();
      }
    }, 30_000);

    test("fails injected 24 CSS px Y-axis jump and return while preserving peak and neighbors", async () => {
      const page = await browser!.newPage();
      page.setDefaultTimeout(10_000);
      try {
        const viewport = CORE_VIEWPORTS[0];
        const actualScrollTop = await prepareSyntheticPage(page, server.url, {
          viewport: { width: viewport.width, height: viewport.height },
          theme: "light",
          scrollTop: SCROLL_TOP_PX,
        });
        const { anchorSelectors, anchors } = buildAnchorSelectors(
          viewport.width,
        );

        const result = await runMotionScenario(
          page,
          {
            scenarioId: `${spec.name}-inject-24px-jump-and-return`,
            anchors,
            anchorSelectors,
            textRangeContainerSelector: "#article",
            textRangeAnchorId: "firstVisibleText",
            viewport: { width: viewport.width, height: viewport.height },
            theme: "light",
            scrollTop: actualScrollTop,
            faultMode: "injectJump24pxAndReturn",
            faultTargetSelector: "#article",
            faultShiftCssPx: 24,
            asyncDelayMs: 40,
            stableObservationMs: 120,
            timeoutMs: 3000,
          },
          async (p) => {
            await p.locator("#theme-toggle").click();
          },
        );

        const article = result.evaluation.anchors["article"];
        const textRange = result.evaluation.anchors["firstVisibleText"];
        expect(article).toBeDefined();
        expect(textRange).toBeDefined();

        injectedJumpRecord = {
          verdict: result.evaluation.verdict,
          articlePeakCssPx: article?.peakDeltaCssPx ?? 0,
          articleFinalCssPx: article?.finalDeltaCssPx ?? 0,
          textRangePeakCssPx: textRange?.peakDeltaCssPx ?? 0,
          textRangeFinalCssPx: textRange?.finalDeltaCssPx ?? 0,
          peakFrameIndex: article?.peakFrameIndex ?? null,
          neighborCount: article?.peakNeighbors.length ?? 0,
        };

        expect(result.evaluation.verdict).toBe("Fail");
        expect(result.evaluation.interrupted).toBe(false);
        expect(result.evaluation.timedOut).toBe(false);
        expect(result.evaluation.missingCapturePoints).toEqual([]);
        expect(article?.peakAxis).toBe("y");
        expect(article?.peakDeltaCssPx).toBeGreaterThanOrEqual(24);
        expect(article?.finalDeltaCssPx).toBeLessThanOrEqual(1);
        expect(article?.peakFrameIndex).not.toBeNull();
        expect(article?.peakNeighbors.length).toBe(3);
        const articleBaselineY = article?.baseline?.y ?? 0;
        const neighborDeltas =
          article?.peakNeighbors.map((sample) =>
            Math.abs(
              (sample.anchors["article"]?.y ?? articleBaselineY) -
                articleBaselineY,
            ),
          ) ?? [];
        expect(neighborDeltas[0]).toBeLessThanOrEqual(1);
        expect(neighborDeltas[1]).toBeGreaterThanOrEqual(24);
        expect(neighborDeltas[2]).toBeLessThanOrEqual(1);
        expect(textRange?.peakAxis).toBe("y");
        expect(textRange?.peakDeltaCssPx).toBeGreaterThanOrEqual(24);
        expect(textRange?.finalDeltaCssPx).toBeLessThanOrEqual(1);
        expect(result.evaluation.reasons).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              code: "STATIONARY_AXIS_EXCEEDED",
              anchorId: "article",
              axis: "y",
            }),
          ]),
        );
      } finally {
        await page.close();
      }
    }, 30_000);

    test("fails when frames are dropped or sampling is interrupted", async () => {
      const page = await browser!.newPage();
      page.setDefaultTimeout(10_000);
      try {
        const viewport = CORE_VIEWPORTS[0];
        const actualScrollTop = await prepareSyntheticPage(page, server.url, {
          viewport: { width: viewport.width, height: viewport.height },
          theme: "light",
          scrollTop: SCROLL_TOP_PX,
        });
        const { anchorSelectors, anchors } = buildAnchorSelectors(
          viewport.width,
        );

        const result = await runMotionScenario(
          page,
          {
            scenarioId: `${spec.name}-missing-frames`,
            anchors,
            anchorSelectors,
            textRangeContainerSelector: "#article",
            textRangeAnchorId: "firstVisibleText",
            viewport: { width: viewport.width, height: viewport.height },
            theme: "light",
            scrollTop: actualScrollTop,
            faultMode: "simulateMissingFrames",
            timeoutMs: 1000,
          },
          async (p) => {
            await p.locator("#theme-toggle").click();
          },
        );

        const codes = [
          ...new Set(result.evaluation.reasons.map((r) => r.code)),
        ];
        missingFramesRecord = {
          verdict: result.evaluation.verdict,
          interrupted: result.evaluation.interrupted,
          frameSamples: result.evaluation.frameSampleCount,
          codes,
        };

        expect(result.evaluation.verdict).toBe("Fail");
        expect(result.evaluation.interrupted).toBe(true);
        expect(result.evaluation.frameSampleCount).toBeLessThan(3);
        expect(codes).toContain("TRACE_INTERRUPTED");
        expect(codes).toContain("INSUFFICIENT_FRAME_SAMPLES");
      } finally {
        await page.close();
      }
    }, 30_000);

    test("fails when a main-thread long task drops real frames even with interrupted=false", async () => {
      const page = await browser!.newPage();
      page.setDefaultTimeout(10_000);
      try {
        const viewport = CORE_VIEWPORTS[0];
        const actualScrollTop = await prepareSyntheticPage(page, server.url, {
          viewport: { width: viewport.width, height: viewport.height },
          theme: "light",
          scrollTop: SCROLL_TOP_PX,
        });
        const { anchorSelectors, anchors } = buildAnchorSelectors(
          viewport.width,
        );

        const result = await runMotionScenario(
          page,
          {
            scenarioId: `${spec.name}-long-task-drop`,
            anchors,
            anchorSelectors,
            textRangeContainerSelector: "#article",
            textRangeAnchorId: "firstVisibleText",
            viewport: { width: viewport.width, height: viewport.height },
            theme: "light",
            scrollTop: actualScrollTop,
            faultMode: "simulateLongTaskDrop",
            asyncDelayMs: 40,
            stableObservationMs: 120,
            timeoutMs: 3000,
          },
          async (p) => {
            await p.locator("#theme-toggle").click();
          },
        );

        const codes = [
          ...new Set(result.evaluation.reasons.map((r) => r.code)),
        ];
        const maxObservedGapMs = result.evaluation.reasons
          .filter((r) => r.code === "MISSING_FRAME" && r.limit === 50)
          .reduce((max, r) => Math.max(max, r.observed ?? 0), 0);

        longTaskDropRecord = {
          verdict: result.evaluation.verdict,
          interrupted: result.evaluation.interrupted,
          maxObservedGapMs,
          codes,
        };

        expect(result.evaluation.verdict).toBe("Fail");
        expect(result.evaluation.interrupted).toBe(false);
        expect(result.evaluation.timedOut).toBe(false);
        expect(result.evaluation.missingCapturePoints).toEqual([]);
        expect(codes).toContain("MISSING_FRAME");
        expect(maxObservedGapMs).toBeGreaterThan(50);
      } finally {
        await page.close();
      }
    }, 30_000);

    test("fails when async completion signal times out", async () => {
      const page = await browser!.newPage();
      page.setDefaultTimeout(10_000);
      try {
        const viewport = CORE_VIEWPORTS[0];
        const actualScrollTop = await prepareSyntheticPage(page, server.url, {
          viewport: { width: viewport.width, height: viewport.height },
          theme: "light",
          scrollTop: SCROLL_TOP_PX,
        });
        const { anchorSelectors, anchors } = buildAnchorSelectors(
          viewport.width,
        );

        const result = await runMotionScenario(
          page,
          {
            scenarioId: `${spec.name}-timeout`,
            anchors,
            anchorSelectors,
            textRangeContainerSelector: "#article",
            textRangeAnchorId: "firstVisibleText",
            viewport: { width: viewport.width, height: viewport.height },
            theme: "light",
            scrollTop: actualScrollTop,
            faultMode: "simulateTimeout",
            timeoutMs: 250,
          },
          async (p) => {
            await p.locator("#theme-toggle").click();
          },
        );

        const codes = [
          ...new Set(result.evaluation.reasons.map((r) => r.code)),
        ];
        timeoutRecord = {
          verdict: result.evaluation.verdict,
          timedOut: result.evaluation.timedOut,
          missingCapturePoints: result.evaluation.missingCapturePoints,
          codes,
        };

        expect(result.evaluation.verdict).toBe("Fail");
        expect(result.evaluation.timedOut).toBe(true);
        expect(codes).toContain("TRACE_TIMED_OUT");
        expect(result.evaluation.missingCapturePoints).toEqual(
          expect.arrayContaining(["async-completion", "settled"]),
        );
      } finally {
        await page.close();
      }
    }, 30_000);
  });
}
