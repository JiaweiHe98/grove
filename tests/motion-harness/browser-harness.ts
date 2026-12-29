/**
 * Playwright Chromium & WebKit frame-by-frame motion harness for M0-08 / D38.
 * Serves a minimal synthetic Grove-like HTML page on 127.0.0.1:0 with zero
 * external fetches, no personal data, and no filesystem writes.
 */

import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import type { Page } from "@playwright/test";
import {
  DEFAULT_MAX_FRAME_GAP_MS,
  DEFAULT_MAX_PEAK_CSS_PX,
  DEFAULT_MIN_FRAME_SAMPLES,
  evaluateMotionTrace,
  type MotionEvaluationResult,
  type MotionFrameSample,
  type MotionScenarioConfig,
  type MotionTrace,
} from "./sampler.js";

export type MotionFaultMode =
  | "normal"
  | "injectJump24pxAndReturn"
  | "simulateMissingFrames"
  | "simulateLongTaskDrop"
  | "simulateTimeout";

export interface BrowserMotionConfig extends MotionScenarioConfig {
  readonly anchorSelectors: Readonly<Record<string, string>>;
  readonly textRangeContainerSelector?: string | undefined;
  readonly textRangeAnchorId?: string | undefined;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly theme: "light" | "dark";
  readonly scrollTop: number;
  readonly faultMode?: MotionFaultMode | undefined;
  readonly faultTargetSelector?: string | undefined;
  readonly faultShiftCssPx?: number | undefined;
  readonly asyncDelayMs?: number | undefined;
}

export interface MotionEnvironmentInfo {
  readonly os: string;
  readonly platform: string;
  readonly arch: string;
  readonly nodeVersion: string;
  readonly playwrightVersion: string;
  readonly browserName: string;
  readonly browserVersion: string;
  readonly v03MobileSoftwareKeyboard: {
    readonly status: "Blocked";
    readonly reason: string;
    readonly desktopEmulationSubstitutes: false;
  };
}

export interface MotionScenarioRunResult {
  readonly trace: MotionTrace;
  readonly evaluation: MotionEvaluationResult;
  readonly scrollTopBefore: number;
  readonly scrollTopAfter: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly theme: "light" | "dark";
  readonly faultMode: MotionFaultMode;
}

export interface SyntheticFixtureServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

const require = createRequire(import.meta.url);

function readPlaywrightVersion(): string {
  try {
    const pkg = require("@playwright/test/package.json") as {
      version?: string;
    };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

export function recordEnvironmentInfo(
  browserName: string,
  browserVersion: string,
): MotionEnvironmentInfo {
  return {
    os: `${os.type()} ${os.release()}`,
    platform: os.platform(),
    arch: os.arch(),
    nodeVersion: process.version,
    playwrightVersion: readPlaywrightVersion(),
    browserName,
    browserVersion,
    v03MobileSoftwareKeyboard: {
      status: "Blocked",
      reason:
        "Requires a real mobile device or platform iOS/Android simulator session against the local preview; desktop emulation cannot substitute.",
      desktopEmulationSubstitutes: false,
    },
  };
}

const SYNTHETIC_PARAGRAPHS: readonly string[] = Array.from(
  { length: 24 },
  (_, index) => {
    const n = index + 1;
    if (n % 5 === 0) {
      return `Section ${n}: Mixed-language stability paragraph checking rendering geometry across English, 中文排版的行高基线与字距, and Français (probabilité conditionnelle, école) without external font downloads.`;
    }
    return `Paragraph ${n}: Synthetic optical apparatus notes describing a collimated beam passing through a calibrated aperture stop onto an image plane. Stable reading anchors must remain fixed within one CSS pixel during theme toggles, overlay dialogs, and asynchronous updates.`;
  },
);

function renderSyntheticHtml(): string {
  const paragraphsHtml = SYNTHETIC_PARAGRAPHS.map(
    (text, idx) => `<p id="b${idx + 1}">${text}</p>`,
  ).join("\n        ");

  const favicon =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#35765A"/></svg>',
    );

  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Library — Synthetic Motion Harness</title>
  <link rel="icon" href="${favicon}" />
  <style>
    :root,
    html[data-theme="light"] {
      --bg: #FFFFFF;
      --sidebar-bg: #F7F7F5;
      --text: #37352F;
      --muted: #5C5952;
      --accent: #35765A;
      --border: #E5E4E0;
      --surface: #F0F0EC;
    }
    html[data-theme="dark"] {
      --bg: #191919;
      --sidebar-bg: #202020;
      --text: #E6E6E4;
      --muted: #A6A6A0;
      --accent: #79B898;
      --border: #333330;
      --surface: #2A2A27;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      overflow: hidden;
      background: var(--bg);
      color: var(--text);
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #viewport::-webkit-scrollbar {
      width: 16px;
      height: 16px;
    }
    #viewport::-webkit-scrollbar-thumb {
      background: var(--muted);
    }
    #viewport::-webkit-scrollbar-track {
      background: var(--sidebar-bg);
    }
    #header {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 56px;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 16px;
      background: var(--bg);
      border-bottom: 1px solid var(--border);
    }
    .header-left, .header-right {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .brand {
      font-size: 16px;
      font-weight: 600;
      color: var(--text);
      letter-spacing: -0.01em;
    }
    button.control {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 32px;
      padding: 0 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
    }
    button.control:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    #drawer-toggle {
      display: none;
      width: 44px;
    }
    #search-trigger {
      width: 76px;
    }
    #favorite-toggle {
      width: 84px;
    }
    #theme-toggle {
      width: 72px;
    }
    #viewport {
      position: fixed;
      top: 56px;
      left: 0;
      right: 0;
      bottom: 0;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-gutter: stable;
      background: var(--bg);
    }
    .shell {
      display: flex;
      min-height: 100%;
      width: 100%;
    }
    #sidebar {
      width: 224px;
      flex: 0 0 224px;
      background: var(--sidebar-bg);
      border-right: 1px solid var(--border);
      padding: 16px;
      font-size: 14px;
    }
    #sidebar h2 {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin: 0 0 12px 0;
    }
    #sidebar ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    #sidebar li {
      padding: 6px 8px;
      border-radius: 6px;
      margin-bottom: 4px;
    }
    #sidebar li.active {
      background: var(--surface);
      color: var(--accent);
      font-weight: 600;
    }
    #main {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      justify-content: center;
      padding: 24px 20px 96px 20px;
    }
    #article {
      width: 100%;
      max-width: 680px;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 18px;
      line-height: 1.75;
    }
    #article h1 {
      margin: 0 0 16px 0;
      font-size: 28px;
      line-height: 1.3;
    }
    #article p {
      margin: 0 0 16px 0;
    }
    dialog#search-dialog {
      width: min(520px, calc(100vw - 32px));
      padding: 20px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--bg);
      color: var(--text);
    }
    dialog#search-dialog::backdrop {
      background: rgba(0, 0, 0, 0.35);
    }
    .dialog-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    #dialog-input {
      width: 100%;
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: 14px;
    }
    @media (max-width: 760px) {
      #header {
        padding: 0 12px;
      }
      #drawer-toggle {
        display: inline-flex;
      }
      button.control {
        min-height: 44px;
      }
      #search-trigger {
        width: 64px;
      }
      #favorite-toggle {
        width: 64px;
      }
      #theme-toggle {
        width: 64px;
      }
      #sidebar {
        display: none;
      }
      #main {
        padding: 16px 16px 96px 16px;
      }
    }
  </style>
</head>
<body>
  <header id="header">
    <div class="header-left">
      <button id="drawer-toggle" class="control" type="button" aria-label="Menu">≡</button>
      <span class="brand">Library</span>
    </div>
    <div class="header-right">
      <button id="search-trigger" class="control" type="button" data-action="search">Search</button>
      <button id="favorite-toggle" class="control" type="button" data-action="favorite" aria-pressed="false">Save</button>
      <button id="theme-toggle" class="control" type="button" data-action="theme">Dark</button>
    </div>
  </header>

  <div id="viewport">
    <div class="shell">
      <aside id="sidebar" aria-label="Categories">
        <h2>Categories</h2>
        <ul>
          <li class="active">Optics</li>
          <li>Probability</li>
          <li>Field Notes</li>
          <li>Favorites</li>
          <li>Recent</li>
        </ul>
      </aside>
      <main id="main">
        <article id="article">
          <h1>Synthetic Reading Anchor Fixture</h1>
          ${paragraphsHtml}
        </article>
      </main>
    </div>
  </div>

  <dialog id="search-dialog" aria-label="Search Library">
    <div class="dialog-header">
      <strong>Search</strong>
      <button id="dialog-close" class="control" type="button">Close</button>
    </div>
    <input id="dialog-input" type="search" placeholder="Search synthetic articles..." />
  </dialog>

  <script>
    (() => {
      const root = document.documentElement;
      const themeBtn = document.getElementById("theme-toggle");
      const favBtn = document.getElementById("favorite-toggle");
      const searchBtn = document.getElementById("search-trigger");
      const dialog = document.getElementById("search-dialog");
      const closeBtn = document.getElementById("dialog-close");

      let asyncDelayMs = 40;
      let simulateTimeout = false;
      let pendingTimer = null;
      let pendingPromise = Promise.resolve();
      let pendingResolve = null;

      function clearPending() {
        if (pendingTimer !== null) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
        if (pendingResolve !== null) {
          const resolve = pendingResolve;
          pendingResolve = null;
          resolve();
        }
        pendingPromise = Promise.resolve();
      }

      function startAsyncWork() {
        clearPending();
        if (simulateTimeout) {
          pendingPromise = new Promise((resolve) => {
            pendingResolve = resolve;
          });
          return pendingPromise;
        }
        pendingPromise = new Promise((resolve) => {
          pendingResolve = resolve;
          pendingTimer = setTimeout(() => {
            pendingTimer = null;
            if (pendingResolve === resolve) {
              pendingResolve = null;
            }
            resolve();
          }, asyncDelayMs);
        });
        return pendingPromise;
      }

      function setTheme(theme) {
        const next = theme === "dark" ? "dark" : "light";
        root.dataset.theme = next;
        themeBtn.textContent = next === "dark" ? "Light" : "Dark";
      }

      themeBtn.addEventListener("click", () => {
        const next = root.dataset.theme === "dark" ? "light" : "dark";
        setTheme(next);
        startAsyncWork();
      });

      favBtn.addEventListener("click", () => {
        const pressed = favBtn.getAttribute("aria-pressed") === "true";
        favBtn.setAttribute("aria-pressed", pressed ? "false" : "true");
        favBtn.textContent = pressed ? "Save" : "Saved";
        startAsyncWork();
      });

      searchBtn.addEventListener("click", () => {
        if (!dialog.open) {
          dialog.showModal();
        }
        startAsyncWork();
      });

      closeBtn.addEventListener("click", () => {
        if (dialog.open) {
          dialog.close();
          searchBtn.focus({ preventScroll: true });
        }
      });

      dialog.addEventListener("close", () => {
        searchBtn.focus({ preventScroll: true });
      });

      window.__groveMotionHook = {
        configure(opts) {
          if (opts && typeof opts.asyncDelayMs === "number") {
            asyncDelayMs = opts.asyncDelayMs;
          }
          if (opts && typeof opts.simulateTimeout === "boolean") {
            simulateTimeout = opts.simulateTimeout;
          }
        },
        setTheme,
        startAsyncWork,
        waitForAsyncCompletion() {
          return pendingPromise;
        },
        cancel() {
          clearPending();
        },
      };
    })();
  </script>
</body>
</html>`;
}

export async function startSyntheticFixtureServer(): Promise<SyntheticFixtureServer> {
  const html = renderSyntheticHtml();
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = req.url ?? "/";
    if (reqUrl === "/" || reqUrl.startsWith("/?")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(html);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (addr === null || typeof addr === "string") {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error("Failed to bind synthetic fixture server to 127.0.0.1:0.");
  }

  return {
    url: `http://127.0.0.1:${addr.port}/`,
    port: addr.port,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
    },
  };
}

interface ProbeInitPayload {
  readonly anchorSelectors: Readonly<Record<string, string>>;
  readonly textRangeContainerSelector: string | null;
  readonly textRangeAnchorId: string | null;
  readonly faultMode: MotionFaultMode;
  readonly faultTargetSelector: string | null;
  readonly faultShiftCssPx: number;
}

interface RawProbeResult {
  readonly samples: MotionFrameSample[];
  readonly interrupted: boolean;
  readonly timedOut: boolean;
  readonly missingReason?: string;
  readonly scrollTopBefore: number;
  readonly scrollTopAfter: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

function buildStartProbeExpression(payload: ProbeInitPayload): string {
  const serialized = JSON.stringify(payload);
  return `(() => {
    const cfg = ${serialized};
    const viewportEl = document.getElementById("viewport");
    const headerEl = document.getElementById("header");

    function readScrollTop() {
      return viewportEl ? viewportEl.scrollTop : window.scrollY;
    }

    function rectObj(r) {
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      };
    }

    function locateFirstVisibleTextRange() {
      if (!cfg.textRangeAnchorId || !cfg.textRangeContainerSelector) {
        return null;
      }
      const container = document.querySelector(cfg.textRangeContainerSelector);
      if (!container) {
        return null;
      }
      const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 0;
      const viewportBottom = viewportEl
        ? viewportEl.getBoundingClientRect().bottom
        : window.innerHeight;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent || "";
        if (text.trim().length > 0) {
          const probe = document.createRange();
          probe.selectNodeContents(node);
          const rects = probe.getClientRects();
          let overlaps = false;
          for (let i = 0; i < rects.length; i++) {
            const rect = rects[i];
            if (rect.height > 0 && rect.width > 0 && rect.bottom > headerBottom && rect.top < viewportBottom) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) {
            for (let offset = 0; offset < text.length; offset++) {
              if (/\\s/.test(text[offset])) {
                continue;
              }
              const charRange = document.createRange();
              charRange.setStart(node, offset);
              charRange.setEnd(node, Math.min(text.length, offset + 1));
              const charRect = charRange.getBoundingClientRect();
              if (
                charRect.height > 0 &&
                charRect.width > 0 &&
                charRect.top >= headerBottom - 1 &&
                charRect.bottom <= viewportBottom + 1
              ) {
                const locked = document.createRange();
                locked.setStart(node, offset);
                locked.setEnd(node, Math.min(text.length, offset + 8));
                return locked;
              }
            }
          }
        }
        node = walker.nextNode();
      }
      return null;
    }

    const lockedRange = locateFirstVisibleTextRange();

    function measureAnchors() {
      const anchors = {};
      const keys = Object.keys(cfg.anchorSelectors);
      for (let i = 0; i < keys.length; i++) {
        const id = keys[i];
        const selector = cfg.anchorSelectors[id];
        const el = document.querySelector(selector);
        anchors[id] = el ? rectObj(el.getBoundingClientRect()) : null;
      }
      if (cfg.textRangeAnchorId) {
        anchors[cfg.textRangeAnchorId] = lockedRange
          ? rectObj(lockedRange.getBoundingClientRect())
          : null;
      }
      return anchors;
    }

    const samples = [];
    let frameIndex = 0;
    let actionStarted = false;
    let firstPaintCaptured = false;
    let postActionRaf = 0;
    let stopped = false;
    let interrupted = false;
    let timedOut = false;
    let missingReason = undefined;
    let rafId = null;

    const faultTarget = cfg.faultTargetSelector
      ? document.querySelector(cfg.faultTargetSelector)
      : null;
    const origMarginTop = faultTarget ? faultTarget.style.marginTop : "";
    let faultApplied = false;
    let longTaskRan = false;
    let faultDone =
      cfg.faultMode !== "injectJump24pxAndReturn" &&
      cfg.faultMode !== "simulateLongTaskDrop";
    let faultResolve = null;
    const faultPromise = faultDone
      ? Promise.resolve()
      : new Promise((resolve) => {
          faultResolve = resolve;
        });

    function record(capturePoint, timestampOverride, advanceFrame) {
      const shouldAdvance = advanceFrame !== false;
      const recordedFrameIndex = shouldAdvance
        ? frameIndex
        : Math.max(0, frameIndex - 1);
      samples.push({
        frameIndex: recordedFrameIndex,
        timestampMs:
          typeof timestampOverride === "number"
            ? timestampOverride
            : performance.now(),
        capturePoint,
        anchors: measureAnchors(),
      });
      if (shouldAdvance) {
        frameIndex += 1;
      }
    }

    const scrollTopBefore = readScrollTop();
    record("pre-click");

    let pressCaptured = false;
    function onPointerDown() {
      if (!pressCaptured && !stopped) {
        pressCaptured = true;
        actionStarted = true;
        record("press");
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true);

    function finishFaultIfNeeded() {
      if (faultApplied && faultTarget) {
        faultTarget.style.marginTop = origMarginTop;
        faultApplied = false;
      }
      if (!faultDone) {
        faultDone = true;
        if (faultResolve) {
          const resolve = faultResolve;
          faultResolve = null;
          resolve();
        }
      }
    }

    function tick(rafTs) {
      if (stopped) {
        return;
      }

      if (cfg.faultMode === "simulateMissingFrames" && actionStarted) {
        interrupted = true;
        missingReason = "Simulated dropped/interrupted rAF sampling";
        stopped = true;
        document.removeEventListener("pointerdown", onPointerDown, true);
        return;
      }

      if (actionStarted) {
        postActionRaf += 1;
      }

      if (actionStarted && !firstPaintCaptured) {
        firstPaintCaptured = true;
        record("first-paint", rafTs);
        if (
          cfg.faultMode === "injectJump24pxAndReturn" &&
          faultTarget &&
          postActionRaf === 1
        ) {
          faultTarget.style.marginTop = cfg.faultShiftCssPx + "px";
          void faultTarget.offsetHeight;
          faultApplied = true;
        }
      } else if (actionStarted) {
        record("per-rendered-frame", rafTs);
        if (cfg.faultMode === "injectJump24pxAndReturn") {
          if (postActionRaf === 2 && faultApplied && faultTarget) {
            faultTarget.style.marginTop = origMarginTop;
            void faultTarget.offsetHeight;
            faultApplied = false;
          } else if (postActionRaf >= 3 && !faultDone) {
            finishFaultIfNeeded();
          }
        } else if (cfg.faultMode === "simulateLongTaskDrop") {
          if (postActionRaf === 2 && !longTaskRan) {
            longTaskRan = true;
            const busyStart = performance.now();
            while (performance.now() - busyStart < 120) {
              // Intentional synchronous main-thread stall to drop real frames.
            }
          } else if (postActionRaf >= 3 && !faultDone) {
            finishFaultIfNeeded();
          }
        }
      }

      rafId = requestAnimationFrame((ts) => tick(ts));
    }

    rafId = requestAnimationFrame((ts) => tick(ts));

    window.__groveMotionProbe = {
      markActionStarted() {
        actionStarted = true;
      },
      waitForFaultCycle() {
        return faultPromise;
      },
      waitForPerRenderedFrames(minCount) {
        return new Promise((resolve) => {
          function check() {
            if (stopped) {
              resolve();
              return;
            }
            let count = 0;
            for (let i = 0; i < samples.length; i++) {
              if (samples[i].capturePoint === "per-rendered-frame") {
                count += 1;
              }
            }
            if (count >= minCount) {
              resolve();
              return;
            }
            requestAnimationFrame(check);
          }
          check();
        });
      },
      captureMilestone(capturePoint) {
        if (!stopped) {
          record(capturePoint, undefined, false);
        }
      },
      markTimedOut(reason) {
        timedOut = true;
        missingReason = reason;
      },
      finish() {
        stopped = true;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        document.removeEventListener("pointerdown", onPointerDown, true);
        finishFaultIfNeeded();
        return {
          samples,
          interrupted,
          timedOut,
          missingReason,
          scrollTopBefore,
          scrollTopAfter: readScrollTop(),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        };
      },
    };
    return true;
  })()`;
}

export async function prepareSyntheticPage(
  page: Page,
  url: string,
  options: {
    readonly viewport: { readonly width: number; readonly height: number };
    readonly theme: "light" | "dark";
    readonly scrollTop: number;
  },
): Promise<number> {
  await page.setViewportSize(options.viewport);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const actualScrollTop = await page.evaluate(
    `((opts) => {
      return (async () => {
        if (window.__groveMotionHook) {
          window.__groveMotionHook.setTheme(opts.theme);
        }
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        const vp = document.getElementById("viewport");
        if (vp) {
          vp.scrollTop = opts.scrollTop;
        } else {
          window.scrollTo(0, opts.scrollTop);
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return vp ? vp.scrollTop : window.scrollY;
      })();
    })(${JSON.stringify({ theme: options.theme, scrollTop: options.scrollTop })})`,
  );
  return actualScrollTop as number;
}

export async function runMotionScenario(
  page: Page,
  config: BrowserMotionConfig,
  actionFn: (page: Page) => Promise<void>,
): Promise<MotionScenarioRunResult> {
  const faultMode: MotionFaultMode = config.faultMode ?? "normal";
  const asyncDelayMs = config.asyncDelayMs ?? 40;
  const stableObservationMs = config.stableObservationMs ?? 120;
  const timeoutMs = config.timeoutMs ?? 3000;
  const minFrameSamples = config.minFrameSamples ?? DEFAULT_MIN_FRAME_SAMPLES;
  const faultShiftCssPx = config.faultShiftCssPx ?? 24;

  await page.evaluate(
    `((opts) => {
      if (window.__groveMotionHook) {
        window.__groveMotionHook.configure(opts);
      }
    })(${JSON.stringify({
      asyncDelayMs,
      simulateTimeout: faultMode === "simulateTimeout",
    })})`,
  );

  await page.evaluate(
    buildStartProbeExpression({
      anchorSelectors: config.anchorSelectors,
      textRangeContainerSelector: config.textRangeContainerSelector ?? null,
      textRangeAnchorId: config.textRangeAnchorId ?? null,
      faultMode,
      faultTargetSelector: config.faultTargetSelector ?? "#article",
      faultShiftCssPx,
    }),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  let raw: RawProbeResult | undefined;

  try {
    await actionFn(page);
    await page.evaluate("window.__groveMotionProbe.markActionStarted()");

    if (faultMode === "simulateMissingFrames") {
      await page.waitForTimeout(80);
      raw = (await page.evaluate(
        "window.__groveMotionProbe.finish()",
      )) as RawProbeResult;
    } else {
      const completionPromise = page
        .evaluate(
          `Promise.all([
            window.__groveMotionHook
              ? window.__groveMotionHook.waitForAsyncCompletion()
              : Promise.resolve(),
            window.__groveMotionProbe.waitForFaultCycle(),
          ])`,
        )
        .then(() => "completed" as const);

      const timeoutPromise = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      });

      const outcome = await Promise.race([completionPromise, timeoutPromise]);
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }

      if (outcome === "timeout") {
        await page.evaluate(
          `window.__groveMotionProbe.markTimedOut(${JSON.stringify(
            `Completion signal did not resolve within ${timeoutMs} ms`,
          )})`,
        );
        raw = (await page.evaluate(
          "window.__groveMotionProbe.finish()",
        )) as RawProbeResult;
      } else {
        await page.evaluate(
          'window.__groveMotionProbe.captureMilestone("async-completion")',
        );
        await page.waitForTimeout(stableObservationMs);

        const framesWait = page
          .evaluate(
            `window.__groveMotionProbe.waitForPerRenderedFrames(${minFrameSamples})`,
          )
          .then(() => "completed" as const);
        const framesTimeout = new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), timeoutMs);
        });
        const framesOutcome = await Promise.race([framesWait, framesTimeout]);
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }

        if (framesOutcome === "timeout") {
          await page.evaluate(
            `window.__groveMotionProbe.markTimedOut(${JSON.stringify(
              `Timed out waiting for ${minFrameSamples} continuous frame samples`,
            )})`,
          );
          raw = (await page.evaluate(
            "window.__groveMotionProbe.finish()",
          )) as RawProbeResult;
        } else {
          await page.evaluate(
            'window.__groveMotionProbe.captureMilestone("settled")',
          );
          raw = (await page.evaluate(
            "window.__groveMotionProbe.finish()",
          )) as RawProbeResult;
        }
      }
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    await page
      .evaluate(
        "if (window.__groveMotionHook) { window.__groveMotionHook.cancel(); }",
      )
      .catch(() => undefined);
    if (raw === undefined) {
      await page
        .evaluate(
          "if (window.__groveMotionProbe) { window.__groveMotionProbe.finish(); }",
        )
        .catch(() => undefined);
    }
  }

  if (raw === undefined) {
    throw new Error("Motion probe failed to return captured samples.");
  }

  const trace: MotionTrace = {
    scenarioId: config.scenarioId,
    samples: raw.samples,
    interrupted: raw.interrupted,
    timedOut: raw.timedOut,
    ...(raw.missingReason !== undefined
      ? { missingReason: raw.missingReason }
      : {}),
  };

  const evaluation = evaluateMotionTrace(trace, {
    ...config,
    maxPeakCssPx: config.maxPeakCssPx ?? DEFAULT_MAX_PEAK_CSS_PX,
    minFrameSamples,
    maxFrameGapMs: config.maxFrameGapMs ?? DEFAULT_MAX_FRAME_GAP_MS,
  });

  return {
    trace,
    evaluation,
    scrollTopBefore: raw.scrollTopBefore,
    scrollTopAfter: raw.scrollTopAfter,
    viewportWidth: raw.viewportWidth,
    viewportHeight: raw.viewportHeight,
    theme: config.theme,
    faultMode,
  };
}
