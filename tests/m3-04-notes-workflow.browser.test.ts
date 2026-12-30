import { execFileSync } from "node:child_process";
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
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium, webkit, type Browser, type Page } from "@playwright/test";
import { afterAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import { runGroveCli } from "../cli/index.js";
import {
  startGroveService,
  type StartedGroveService,
} from "../cli/personal-commands.js";
import { NotesService } from "../personal/index.js";
import {
  evaluateMotionTrace,
  type AnchorRect,
  type MotionFrameSample,
} from "./motion-harness/sampler.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const PERS_ALPHA = resolve("tests/fixtures/personal/lib-alpha-personal");
const F06_TOKENS = (
  JSON.parse(
    readFileSync(
      resolve("tests/expectations/f06-protection-and-annotations.json"),
      "utf8",
    ),
  ) as { readonly syntheticProtectedTokens: readonly string[] }
).syntheticProtectedTokens;

const EVIDENCE_DIR =
  process.env["GROVE_M3_04_EVIDENCE_DIR"] ??
  join(tmpdir(), "grove-m3-04-20261230-v2");
mkdirSync(EVIDENCE_DIR, { recursive: true });

const tempRoots: string[] = [];

interface CaptureRecord {
  readonly candidateId: "m3-04-20261230-v2";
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

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Grove Browser Test",
      GIT_AUTHOR_EMAIL: "browser-test@example.invalid",
      GIT_COMMITTER_NAME: "Grove Browser Test",
      GIT_COMMITTER_EMAIL: "browser-test@example.invalid",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepo(dir: string, message: string): void {
  runGit(dir, ["init"]);
  runGit(dir, ["config", "user.name", "Grove Browser Test"]);
  runGit(dir, ["config", "user.email", "browser-test@example.invalid"]);
  runGit(dir, ["add", "-A"]);
  runGit(dir, ["commit", "-m", message]);
}

async function allocateFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createNetServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as AddressInfo;
      srv.close((err) => (err ? rej(err) : res(addr.port)));
    });
    srv.on("error", rej);
  });
}

function writeRawFile(baseDir: string, relPath: string, content: string): void {
  const full = join(baseDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function scanTextRecursive(dir: string, needles: readonly string[]): number {
  let hits = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      hits += scanTextRecursive(full, needles);
    } else if (
      entry.isFile() &&
      /\.(html|js|mjs|css|json|svg|txt)$/i.test(entry.name)
    ) {
      const content = readFileSync(full, "utf8");
      for (const n of needles) {
        if (content.includes(n)) hits++;
      }
    }
  }
  return hits;
}

const DEFAULT_CONTRAST_SELECTORS = [
  "#grove-header button",
  "#grove-header a",
  ".grove-notes-tab",
  ".grove-note-badge",
  ".grove-note-pop-body",
  ".grove-note-card-resolution",
  ".grove-note-resolution-summary",
  ".grove-commit-ref",
  ".grove-notes-error-title",
  ".grove-notes-error-msg",
  ".grove-notes-retry-btn",
  ".grove-notes-empty-title",
  ".grove-notes-empty-desc",
  ".grove-btn",
  ".grove-subtle-action",
  ".grove-empty-state",
  ".grove-rl-summary-text",
  "#grove-shortcuts-modal h2",
  "#grove-shortcuts-modal td",
];

async function auditMetrics(
  page: Page,
  extraSelectors: readonly string[] = [],
): Promise<{
  overflowPx: number;
  minContrast: number;
  lowestPair: string;
}> {
  const selectors = [...DEFAULT_CONTRAST_SELECTORS, ...extraSelectors];
  return page.evaluate((selList) => {
    const parseRgb = (raw: string): [number, number, number, number] => {
      const m = raw.match(
        /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i,
      );
      if (!m) return [255, 255, 255, 0];
      return [
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        m[4] !== undefined ? Number(m[4]) : 1,
      ];
    };
    const composite = (
      fg: [number, number, number, number],
      bg: [number, number, number],
    ): [number, number, number] => {
      const a = Math.max(0, Math.min(1, fg[3]));
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
      ];
    };
    const lum = (rgb: [number, number, number]): number => {
      const ch = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
    };
    const contrast = (
      fg: [number, number, number, number],
      bg: [number, number, number],
    ): number => {
      const l1 = lum(composite(fg, bg));
      const l2 = lum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el: Element): [number, number, number] => {
      const chain: Element[] = [];
      let cur: Element | null = el;
      while (cur) {
        chain.push(cur);
        cur = cur.parentElement;
      }
      let bg: [number, number, number] = [255, 255, 255];
      for (let i = chain.length - 1; i >= 0; i--) {
        const c = parseRgb(getComputedStyle(chain[i]!).backgroundColor);
        if (c[3] > 0.01) {
          bg = composite(c, bg);
        }
      }
      return bg;
    };

    const overflowPx = Math.max(
      0,
      document.documentElement.scrollWidth - window.innerWidth,
    );
    let minContrast = 99;
    let lowestPair = "none";
    for (const sel of selList) {
      const nodes = document.querySelectorAll<HTMLElement>(sel);
      for (const el of nodes) {
        if (el.hidden || el.closest("[hidden]")) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        if (Number(style.opacity) < 0.5) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const text = (el.textContent ?? "").trim();
        if (!text) continue;
        const ratio = contrast(parseRgb(style.color), effectiveBg(el));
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
): Promise<void> {
  const file = `m3-04-${browserName}-${theme}-${viewport}-${state}.png`;
  const html = await page.content();
  for (const token of F06_TOKENS) {
    expect(
      html.includes(token),
      `Protected token leaked in rendered DOM for ${file}`,
    ).toBe(false);
  }
  const metrics = await auditMetrics(page);
  await page.screenshot({ path: join(EVIDENCE_DIR, file) });
  captures.push({
    candidateId: "m3-04-20261230-v2",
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
        let count = 0;
        const step = () => {
          out.push({
            header: pick("#grove-header"),
            viewport: pick("#viewport"),
          });
          count++;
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
      anchors: ["header", "viewport"],
      maxPeakCssPx: 1,
      minFrameSamples: 3,
      maxFrameGapMs: 500,
    },
  );
}

async function prepareWorkflowWorkspace(): Promise<{
  readonly groveHome: string;
  readonly knowledgeDir: string;
  readonly personalDir: string;
  readonly staticOutDir: string;
  readonly commitRef: string;
  readonly committedNoteId: string;
  readonly answerNoteId: string;
  readonly protectedParentId: string;
}> {
  const root = makeTempDir("grove-m3-04-e2e-");
  const groveHome = join(root, "home");
  const knowledgeDir = join(root, "knowledge");
  const personalDir = join(root, "personal");
  const staticOutDir = join(root, "static-out");
  const stageDir = join(root, "stage");

  cpSync(LIB_ALPHA, knowledgeDir, { recursive: true });
  cpSync(PERS_ALPHA, personalDir, { recursive: true });
  mkdirSync(groveHome, { recursive: true });

  initGitRepo(knowledgeDir, "init knowledge");
  initGitRepo(personalDir, "init personal");

  const notesSvc = new NotesService({
    groveHome,
    libraryId: "lib-alpha",
    personalRoot: personalDir,
  });
  const anchor = {
    scope: "article" as const,
    contentVersion:
      "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b",
    textVersion: "1.0.0",
  };

  // Seed one Correction for real knowledge commit + one Question for answer-only reply.
  const corr = await notesSvc.createNote({
    operationId: "op-seed-corr",
    articleId: "kb-aperture",
    category: "Correction",
    body: "Clarify far-field diffraction assumption in aperture guide.",
    agentKeepOut: false,
    anchor,
  });
  const ques = await notesSvc.createNote({
    operationId: "op-seed-ques",
    articleId: "kb-aperture",
    category: "Question",
    body: "Does doubling diameter quadruple light-gathering area?",
    agentKeepOut: false,
    anchor,
  });

  // Protected active note (must stay hidden from queue & static build).
  await notesSvc.createNote({
    operationId: "op-seed-prot-act",
    articleId: "kb-aperture",
    category: "Personal Note",
    body: `Protected active note ${F06_TOKENS[0]!}`,
    agentKeepOut: true,
    anchor,
  });

  // Protected archived parent for D14 follow-up inheritance in /notes/archive/.
  const protParentId = "note-prot-arch-01";
  writeRawFile(
    personalDir,
    `archive/2026/${protParentId}.json`,
    JSON.stringify(
      {
        schemaVersion: 1,
        noteId: protParentId,
        libraryId: "lib-alpha",
        articleId: "kb-aperture",
        revision: 2,
        category: "Question",
        agentKeepOut: true,
        body: "Protected archived synthetic parent for follow-up inheritance.",
        initialAnchor: anchor,
        anchor,
        processingState: "Archived",
        attachmentState: "Attached",
        createdAt: "2026-12-27T10:00:00Z",
        updatedAt: "2026-12-28T10:00:00Z",
        archiveYear: "2026",
        resolution: {
          noteId: protParentId,
          batchId: "pbatch-001",
          processedAt: "2026-12-28T10:00:00Z",
          resultSummary: "Resolved privately without article edit.",
        },
      },
      null,
      2,
    ),
  );

  // Execute real CLI workflow for committed Correction.
  const cliCommon = [
    "--library",
    knowledgeDir,
    "--personal",
    personalDir,
    "--grove-home",
    groveHome,
    "--json",
  ];
  const q1 = await runGroveCli([
    "notes",
    "queue",
    ...cliCommon,
    "--batch",
    "batch-ui-corr",
  ]);
  expect(q1.exitCode).toBe(0);
  for (const token of F06_TOKENS) {
    expect(q1.stdout.includes(token)).toBe(false);
  }
  const q1Items = (
    JSON.parse(q1.stdout) as {
      items: Array<{ noteId: string; revision: number; grantId: string }>;
    }
  ).items;
  const corrItem = q1Items.find((i) => i.noteId === corr.body.noteId)!;
  const quesItem = q1Items.find((i) => i.noteId === ques.body.noteId)!;

  const aperturePath = "content/optics/aperture.md";
  const updatedAperture =
    readFileSync(join(knowledgeDir, aperturePath), "utf8") +
    "\nFar-field Fraunhofer diffraction applies when the screen distance is large.\n";
  const changeBatch = {
    schemaVersion: 1,
    libraryId: "lib-alpha",
    batchId: "batch-ui-corr",
    repositoryKind: "knowledge",
    recordedAt: "2026-12-30T11:00:00Z",
    events: [
      {
        eventId: "ev-batch-ui-corr",
        batchId: "batch-ui-corr",
        subjectType: "article",
        subjectId: "kb-aperture",
        affectedArticleIds: ["kb-aperture"],
        kind: "Corrected",
        time: "2026-12-30T11:00:00Z",
        summary: "Note far-field Fraunhofer diffraction condition.",
        visibility: "public",
      },
    ],
  };
  writeRawFile(stageDir, "aperture.md", updatedAperture);
  writeRawFile(
    stageDir,
    "batch-ui-corr.json",
    JSON.stringify(changeBatch, null, 2) + "\n",
  );

  expect(
    (
      await runGroveCli([
        "notes",
        "begin",
        ...cliCommon,
        "--operation",
        "op-ui-corr",
        "--note",
        corrItem.noteId,
        "--revision",
        String(corrItem.revision),
        "--grant",
        corrItem.grantId,
        "--batch",
        "batch-ui-corr",
        "--file",
        `content/optics/aperture.md=${join(stageDir, "aperture.md")}`,
        "--file",
        `records/changes/batch-ui-corr.json=${join(stageDir, "batch-ui-corr.json")}`,
      ])
    ).exitCode,
  ).toBe(0);

  const commitRes = await runGroveCli([
    "notes",
    "commit",
    ...cliCommon,
    "--operation",
    "op-ui-corr",
    "--note",
    corrItem.noteId,
    "--batch",
    "batch-ui-corr",
  ]);
  expect(commitRes.exitCode).toBe(0);
  for (const token of F06_TOKENS) {
    expect(commitRes.stdout.includes(token)).toBe(false);
  }
  const commitRef = (JSON.parse(commitRes.stdout) as { commitRef: string })
    .commitRef;

  expect(
    (
      await runGroveCli([
        "notes",
        "archive",
        ...cliCommon,
        "--operation",
        "op-ui-corr",
        "--note",
        corrItem.noteId,
        "--summary",
        "Added Fraunhofer diffraction note to aperture guide.",
      ])
    ).exitCode,
  ).toBe(0);

  // Brief delay so pure-answer Question has a strictly newer processedAt timestamp.
  await new Promise((r) => setTimeout(r, 25));

  expect(
    (
      await runGroveCli([
        "notes",
        "begin",
        ...cliCommon,
        "--operation",
        "op-ui-ques",
        "--note",
        quesItem.noteId,
        "--revision",
        String(quesItem.revision),
        "--grant",
        quesItem.grantId,
        "--batch",
        "batch-ui-ques",
        "--mode",
        "reply",
      ])
    ).exitCode,
  ).toBe(0);
  expect(
    (
      await runGroveCli([
        "notes",
        "archive",
        ...cliCommon,
        "--operation",
        "op-ui-ques",
        "--note",
        quesItem.noteId,
        "--summary",
        "Yes, area scales with the square of diameter.",
      ])
    ).exitCode,
  ).toBe(0);

  const snapRes = await runGroveCli(["notes", "snapshot", ...cliCommon]);
  expect(snapRes.exitCode).toBe(0);
  for (const token of F06_TOKENS) {
    expect(snapRes.stdout.includes(token)).toBe(false);
  }
  const snapJson = JSON.parse(snapRes.stdout) as {
    added: number;
    updated: number;
    archived: number;
    commitId: string;
  };
  expect(Object.keys(snapJson).sort()).toEqual([
    "added",
    "archived",
    "commitId",
    "updated",
  ]);
  expect(snapJson.commitId).toMatch(/^[0-9a-f]{40}$/);

  // Build static-only site to verify zero personal controls or protected tokens leak.
  await buildStaticSite({
    libraryDir: knowledgeDir,
    outDir: staticOutDir,
    mode: "full",
  });
  expect(scanTextRecursive(staticOutDir, F06_TOKENS)).toBe(0);
  expect(existsSync(join(staticOutDir, "notes"))).toBe(false);

  return {
    groveHome,
    knowledgeDir,
    personalDir,
    staticOutDir,
    commitRef,
    committedNoteId: corr.body.noteId,
    answerNoteId: ques.body.noteId,
    protectedParentId: protParentId,
  };
}

afterAll(() => {
  writeFileSync(
    join(EVIDENCE_DIR, "summary.json"),
    JSON.stringify(
      {
        candidateId: "m3-04-20261230-v2",
        baselineReference: "m3-personal-baseline-20261230-v1",
        captures,
        motionResults,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  while (tempRoots.length > 0) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

describe("M3-04 real workflow outcomes and V08 browser verification", () => {
  for (const browserName of ["chromium", "webkit"] as const) {
    test(`${browserName}: real archived outcomes, D14 follow-up, V08 empty/error/retry, Read Later, shortcuts, and static absence`, async () => {
      const ws = await prepareWorkflowWorkspace();
      const port = await allocateFreePort();
      let service: StartedGroveService | undefined;
      let browser: Browser | undefined;

      try {
        service = await startGroveService({
          libraryDir: ws.knowledgeDir,
          personalDir: ws.personalDir,
          groveHome: ws.groveHome,
          port,
          noWatch: true,
        });

        const browserType = browserName === "chromium" ? chromium : webkit;
        const executablePath = resolveBrowserExecutable(
          browserName,
          browserType.executablePath(),
        );
        browser =
          browserName === "chromium"
            ? await chromium.launch({
                ...(executablePath ? { executablePath } : {}),
                ignoreDefaultArgs: ["--hide-scrollbars"],
              })
            : await webkit.launch({
                ...(executablePath ? { executablePath } : {}),
              });

        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();

        // 1. Real newly archived outcomes in /notes/updates/ (light & dark).
        await page.goto(`${service.url}/notes/updates/`, {
          waitUntil: "networkidle",
        });
        await page
          .locator("#grove-notes-list .grove-note-card")
          .first()
          .waitFor();
        const listText =
          (await page.locator("#grove-notes-list").textContent()) ?? "";
        expect(listText).toContain("Answer recorded (no article edit)");
        expect(listText).toContain(
          "Yes, area scales with the square of diameter.",
        );
        const commitPill = page.locator(
          `.grove-commit-ref[data-commit-ref="${ws.commitRef}"]`,
        );
        await commitPill.waitFor({ state: "visible" });
        expect((await commitPill.textContent())?.trim()).toBe(
          ws.commitRef.slice(0, 7),
        );
        expect(listText).toContain(
          "Added Fraunhofer diffraction note to aperture guide.",
        );
        // Ensure answer-only (newer) appears before committed correction.
        expect(
          listText.indexOf("Yes, area scales with the square of diameter."),
        ).toBeLessThan(
          listText.indexOf(
            "Added Fraunhofer diffraction note to aperture guide.",
          ),
        );

        await captureAndAudit(
          page,
          browserName,
          "updates-real",
          "1440x900",
          "light",
        );

        // Toggle dark theme with motion sampling.
        const themeTrace = await sampleStationaryAction(
          page,
          `${browserName}-m304-updates-theme`,
          async () => {
            await page.locator("#grove-theme-toggle").click();
          },
        );
        motionResults[`${browserName}-m304-updates-theme`] = {
          verdict: themeTrace.verdict,
          globalPeakDeltaCssPx: themeTrace.globalPeakDeltaCssPx,
          globalFinalDeltaCssPx: themeTrace.globalFinalDeltaCssPx,
        };
        expect(themeTrace.verdict).toBe("Pass");
        await captureAndAudit(
          page,
          browserName,
          "updates-real",
          "1440x900",
          "dark",
        );

        // Return to light theme for remaining captures.
        await page.locator("#grove-theme-toggle").click();

        // 2. V08 zero-match empty state via category filter -> Discussion.
        await page.locator("#grove-filter-category").selectOption("Discussion");
        await page
          .locator("#grove-notes-list .grove-notes-empty-card")
          .waitFor();
        expect(
          (await page.locator("#grove-notes-status").textContent()) ?? "",
        ).toContain("0 matching records");
        const clearBtn = page.locator("#grove-notes-clear-filters");
        expect(await clearBtn.isEnabled()).toBe(true);
        expect((await clearBtn.textContent())?.trim()).toBe("Clear (1)");
        const emptyClearBtn = page.locator(".grove-notes-empty-clear");
        await emptyClearBtn.waitFor({ state: "visible" });
        expect((await emptyClearBtn.textContent())?.trim()).toBe(
          "Clear filters",
        );
        await captureAndAudit(
          page,
          browserName,
          "updates-empty",
          "1440x900",
          "light",
        );

        // 3. View record -> /notes/archive/#note-... and D14 protected follow-up.
        await page.goto(
          `${service.url}/notes/archive/#note-${ws.protectedParentId}`,
          { waitUntil: "networkidle" },
        );
        const targetCard = page.locator(`#note-${ws.protectedParentId}`);
        await targetCard.waitFor();
        await targetCard.getByRole("button", { name: "Follow up" }).click();
        await page.locator("#grove-editor-keep-out").waitFor();
        expect(await page.locator("#grove-editor-keep-out").isChecked()).toBe(
          true,
        );
        await page
          .locator("#grove-editor-body")
          .fill("Follow-up after archived protected parent.");
        await page.locator("#grove-editor-save").click();
        await page.locator("#grove-editor-save").waitFor({ state: "hidden" });

        const notesSvc = new NotesService({
          groveHome: ws.groveHome,
          libraryId: "lib-alpha",
          personalRoot: ws.personalDir,
        });
        const activeAfter = notesSvc.listNotes(
          { processingState: "Active" },
          "verify-follow-up",
        );
        const savedFollowUp = activeAfter.items.find(
          (n) => n.parentNoteId === ws.protectedParentId,
        );
        expect(savedFollowUp).toBeDefined();
        expect(savedFollowUp!.agentKeepOut).toBe(true);

        // 4. V08 simulated 503 failure + Retry recovery on /notes/updates/.
        let failOnce = true;
        await page.route("**/api/libraries/**/notes*", async (route) => {
          if (failOnce) {
            failOnce = false;
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                error: {
                  code: "PERSISTENCE_ERROR",
                  message: "Temporary service outage",
                },
              }),
            });
            return;
          }
          await route.continue();
        });
        await page.goto(`${service.url}/notes/updates/`, {
          waitUntil: "networkidle",
        });
        await page.locator(".grove-notes-error-state").waitFor();
        expect(
          (await page.locator("#grove-notes-status").textContent()) ?? "",
        ).not.toContain("Temporary service outage");
        const retryBtn = page.getByRole("button", { name: "Retry" });
        await retryBtn.waitFor();
        await captureAndAudit(
          page,
          browserName,
          "updates-error-retry",
          "1440x900",
          "light",
        );
        await retryBtn.click();
        await page
          .locator("#grove-notes-list .grove-note-card")
          .first()
          .waitFor();
        await page.unroute("**/api/libraries/**/notes*");

        // 5. Personal Mode Read Later empty state + Shortcuts modal at 1440x900 & 390x844.
        await page.goto(`${service.url}/read-later/`, {
          waitUntil: "networkidle",
        });
        await page.locator("#grove-shortcuts-trigger").click();
        await page
          .locator("#grove-shortcuts-modal")
          .waitFor({ state: "visible" });
        await captureAndAudit(
          page,
          browserName,
          "shortcuts-personal",
          "1440x900",
          "light",
        );
        await page.keyboard.press("Escape");

        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${service.url}/notes/updates/`, {
          waitUntil: "networkidle",
        });
        await page
          .locator("#grove-notes-list .grove-note-card")
          .first()
          .waitFor();
        // Verify idle Clear is hidden on mobile, tabs stay single-row, and Library brand remains visible.
        expect(
          await page.locator("#grove-notes-clear-filters").isVisible(),
        ).toBe(false);
        const tabTops = await page
          .locator(".grove-notes-tabs .grove-notes-tab")
          .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
        expect(tabTops.length).toBe(5);
        expect(Math.max(...tabTops) - Math.min(...tabTops)).toBeLessThanOrEqual(
          2,
        );
        expect(await page.locator(".grove-header-brand").isVisible()).toBe(
          true,
        );
        await captureAndAudit(
          page,
          browserName,
          "updates-mobile",
          "390x844",
          "light",
        );

        // Mobile filtered state: Clear (1) spans full width; empty-state CTA resets cleanly.
        await page.locator("#grove-filter-category").selectOption("Discussion");
        await page
          .locator("#grove-notes-list .grove-notes-empty-card")
          .waitFor();
        const mobileClearBox = await page
          .locator("#grove-notes-clear-filters")
          .boundingBox();
        const mobileFiltersBox = await page
          .locator("#grove-notes-filters")
          .boundingBox();
        expect(mobileClearBox).not.toBeNull();
        expect(mobileFiltersBox).not.toBeNull();
        expect(mobileClearBox!.width).toBeGreaterThanOrEqual(
          mobileFiltersBox!.width - 28,
        );
        await captureAndAudit(
          page,
          browserName,
          "updates-mobile-filtered",
          "390x844",
          "light",
        );
        await page.locator(".grove-notes-empty-clear").click();
        await page
          .locator("#grove-notes-list .grove-note-card")
          .first()
          .waitFor();

        // Mobile 503 outage state: stacked layout with full-width Retry button.
        let failMobileOnce = true;
        await page.route("**/api/libraries/**/notes*", async (route) => {
          if (failMobileOnce) {
            failMobileOnce = false;
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                error: {
                  code: "PERSISTENCE_ERROR",
                  message: "Temporary service outage",
                },
              }),
            });
            return;
          }
          await route.continue();
        });
        await page.goto(`${service.url}/notes/updates/`, {
          waitUntil: "networkidle",
        });
        await page.locator(".grove-notes-error-state").waitFor();
        await captureAndAudit(
          page,
          browserName,
          "updates-error-mobile",
          "390x844",
          "light",
        );
        await page.getByRole("button", { name: "Retry" }).click();
        await page
          .locator("#grove-notes-list .grove-note-card")
          .first()
          .waitFor();
        await page.unroute("**/api/libraries/**/notes*");

        await context.close();
      } finally {
        await browser?.close();
        await service?.close();
      }
    }, 120_000);
  }
});
