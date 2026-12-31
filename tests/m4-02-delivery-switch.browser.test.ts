import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium, webkit } from "@playwright/test";
import { afterAll, describe, expect, it } from "vitest";
import { computeScopeId } from "../core/index.js";
import { HISTORY_OMITTED_MESSAGE } from "../content/index.js";
import { exportStaticPackage } from "../build/index.js";
import { resolveBrowserExecutable } from "./playwright-launch.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".pagefind": "application/octet-stream",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
};

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeFile(root: string, rel: string, content: string): void {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function createSwitchSyntheticLibrary(): string {
  const root = makeTempDir("grove-m4-02-browser-lib-");
  writeFile(
    root,
    "knowledge.config.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        libraryId: "lib-m4-switch",
        name: "Library",
        articleFormatVersion: 1,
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
      },
      null,
      2,
    ),
  );

  writeFile(
    root,
    "content/optics/assets/lens.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><title>Lens Curve</title><rect width="240" height="120" fill="#eef4ef"/><circle cx="120" cy="60" r="42" fill="#3a6b4c"/></svg>\n',
  );

  writeFile(
    root,
    "content/optics/art-a.md",
    [
      "---",
      "id: art-a",
      "title: Aperture Fundamentals",
      "language: en",
      "type: concept",
      "summary: Core aperture concepts with formula and diagram.",
      "tags:",
      "  - optics",
      "aliases:",
      "  - F-Stop Basics",
      "relations:",
      "  - kind: related",
      "    target: art-mixed",
      "    reason: Connects optical models with conditional probability.",
      "---",
      "",
      "# Aperture Fundamentals",
      "",
      "Aperture controls depth of field and exposure.",
      "",
      "$$",
      "N = \\frac{f}{D}",
      "$$",
      "",
      "![Lens diagram](./assets/lens.svg)",
      "",
      "See also [Trilingual Bayes](../probability/art-mixed.md) for probabilistic modeling.",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/optics/art-b.md",
    [
      "---",
      "id: art-b",
      "title: Beta Secret Topic",
      "language: en",
      "type: concept",
      "summary: Excluded article B for scope-reduction browser checks.",
      "tags:",
      "  - confidential",
      "aliases:",
      "  - Secret Lens Alias",
      "---",
      "",
      "# Beta Secret Topic",
      "",
      "This content must disappear completely after scope reduction.",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/probability/art-mixed.md",
    [
      "---",
      "id: art-mixed",
      "title: Trilingual Bayes",
      "language: en",
      "type: concept",
      "summary: Mixed Chinese, English, and French probability paragraph.",
      "tags:",
      "  - probability",
      "aliases:",
      "  - 贝叶斯更新",
      "---",
      "",
      "# Trilingual Bayes",
      "",
      "条件概率 links Bayes theorem with probabilité conditionnelle in one paragraph.",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/probability/bayes-zh.md",
    [
      "---",
      "id: prob-bayes-zh",
      "title: 条件概率中文专篇",
      "language: zh",
      "type: concept",
      "summary: Excluded Chinese translation.",
      "translationGroupId: grp-bayes",
      "translationPrimary: true",
      "---",
      "",
      "# 条件概率中文专篇",
      "",
      "此中文版本在缩减导出中不可见。",
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "content/probability/bayes-en.md",
    [
      "---",
      "id: prob-bayes-en",
      "title: Conditional Probability EN",
      "language: en",
      "type: concept",
      "summary: Included English translation.",
      "translationGroupId: grp-bayes",
      "---",
      "",
      "# Conditional Probability EN",
      "",
      "English conditional probability version retained in reduced scope.",
      "",
    ].join("\n"),
  );

  return root;
}

interface StaticHttpHandle {
  readonly url: string;
  readonly requests: string[];
  close(): Promise<void>;
}

async function serveMutableStaticDir(
  rootDir: string,
): Promise<StaticHttpHandle> {
  const requests: string[] = [];
  const server: Server = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      const rawUrl = (req.url ?? "/").split("?")[0]!;
      requests.push(rawUrl);
      let rel = decodeURIComponent(rawUrl).replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) {
        rel += "index.html";
      }
      const abs = resolve(rootDir, rel);
      if (
        !abs.startsWith(resolve(rootDir)) ||
        !existsSync(abs) ||
        !statSync(abs).isFile()
      ) {
        const notFound = join(rootDir, "404.html");
        res.statusCode = 404;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(existsSync(notFound) ? readFileSync(notFound) : "Not found");
        return;
      }
      const ext = extname(abs).toLowerCase();
      res.statusCode = 200;
      res.setHeader("Content-Type", MIME[ext] ?? "application/octet-stream");
      res.setHeader("Cache-Control", "no-store");
      res.end(readFileSync(abs));
    },
  );

  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () =>
      new Promise<void>((resolvePromise, reject) =>
        server.close((err) => (err ? reject(err) : resolvePromise())),
      ),
  };
}

for (const browserName of ["chromium", "webkit"] as const) {
  describe(`M4-02 delivery switch, stale tabs, F03/F04/D15/D28, and V06 (${browserName})`, () => {
    it("handles full-to-selected atomic replacement across fresh, reused, and stale tabs plus V06 resilience", async () => {
      const libDir = createSwitchSyntheticLibrary();
      const outDir = join(
        makeTempDir(`grove-m4-02-site-${browserName}-`),
        "site",
      );
      const groveHome = makeTempDir(`grove-m4-02-home-${browserName}-`);

      // 1. Deliver initial FULL package
      const fullRes = await exportStaticPackage({
        libraryDir: libDir,
        outDir,
        mode: "full",
        groveHome,
      });
      expect(fullRes.status).toBe("delivered");

      const httpServer = await serveMutableStaticDir(outDir);
      const launcher = browserName === "chromium" ? chromium : webkit;
      const executablePath = resolveBrowserExecutable(
        browserName,
        launcher.executablePath(),
      );
      const browser = await launcher.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
      });

      try {
        // 2. Reused session: visit art-a and art-b, favorite both, verify art-b is searchable
        const reusedCtx = await browser.newContext({
          viewport: { width: 1280, height: 800 },
        });
        const page = await reusedCtx.newPage();
        const staleTab = await reusedCtx.newPage();

        await page.goto(`${httpServer.url}/a/art-a/`, {
          waitUntil: "networkidle",
        });
        await page.locator("#grove-favorite-toggle").click();
        await expect
          .poll(() =>
            page.locator("#grove-favorite-toggle").getAttribute("aria-pressed"),
          )
          .toBe("true");

        await page.goto(`${httpServer.url}/a/art-b/`, {
          waitUntil: "networkidle",
        });
        await page.locator("#grove-favorite-toggle").click();
        await expect
          .poll(() =>
            page.locator("#grove-favorite-toggle").getAttribute("aria-pressed"),
          )
          .toBe("true");

        // Keep staleTab open on old full build (art-a)
        await staleTab.goto(`${httpServer.url}/a/art-a/`, {
          waitUntil: "networkidle",
        });

        // 3. Atomically replace served directory with approved reduced-scope SELECTED package
        const reducedIds = ["art-a", "art-mixed", "prob-bayes-en"];
        const pendingReduced = await exportStaticPackage({
          libraryDir: libDir,
          outDir,
          mode: "selected",
          memberArticleIds: reducedIds,
          groveHome,
        });
        expect(pendingReduced.status).toBe("pending-approval");
        const deliveredReduced = await exportStaticPackage({
          libraryDir: libDir,
          outDir,
          mode: "selected",
          memberArticleIds: reducedIds,
          groveHome,
          approveCandidateDigest: pendingReduced.candidate!.candidateDigest,
        });
        expect(deliveredReduced.status).toBe("delivered");
        expect(deliveredReduced.scopeId).toBe(
          computeScopeId({
            libraryId: "lib-m4-switch",
            mode: "selected",
            roots: reducedIds,
            memberArticleIds: reducedIds,
          }),
        );

        // 4. Stale tab trying to navigate to removed art-b gets 404 (no stale content)
        const staleResp = await staleTab.goto(`${httpServer.url}/a/art-b/`, {
          waitUntil: "domcontentloaded",
        });
        expect(staleResp?.status()).toBe(404);

        // 5. Reused session (without clearing storage!): Favorites & Search exclude art-b and prob-bayes-zh
        await page.goto(`${httpServer.url}/favorites/`, {
          waitUntil: "networkidle",
        });
        const favText = await page.locator("main").innerText();
        expect(favText).not.toContain("Beta Secret Topic");
        expect(favText).not.toContain("art-b");

        // Open Search modal in reduced scope: Beta Secret Topic -> 0 hits; D15 trilingual terms -> art-mixed
        await page.goto(`${httpServer.url}/`, { waitUntil: "networkidle" });
        await page.locator("#grove-search-trigger").click();
        const searchInput = page.locator("#grove-search-input");
        await expect.poll(() => searchInput.isVisible()).toBe(true);

        await searchInput.fill("Beta Secret Topic");
        await expect
          .poll(async () =>
            (
              await page.locator("#grove-search-status").innerText()
            ).toLowerCase(),
          )
          .toMatch(/0|no results|no matching/i);

        await searchInput.fill("条件概率");
        await expect
          .poll(
            async () => await page.locator("#grove-search-results").innerText(),
          )
          .toContain("Trilingual Bayes");
        const zhResults = await page
          .locator("#grove-search-results")
          .innerText();
        expect(zhResults).not.toContain("条件概率中文专篇");

        await searchInput.fill("probabilité conditionnelle");
        await expect
          .poll(
            async () => await page.locator("#grove-search-results").innerText(),
          )
          .toContain("Trilingual Bayes");

        await page.keyboard.press("Escape");

        // 6. Fresh browser context: verify changelog omits history & V06 delayed image + formula + preview failure
        const freshCtx = await browser.newContext({
          viewport: { width: 1280, height: 800 },
        });
        const freshPage = await freshCtx.newPage();

        await freshPage.goto(`${httpServer.url}/changelog/`, {
          waitUntil: "networkidle",
        });
        expect(await freshPage.locator("main").innerText()).toContain(
          HISTORY_OMITTED_MESSAGE,
        );

        // V06: delay local SVG image and fail preview shard fetch with 500
        await freshPage.route("**/_grove/assets/**/*.svg", async (route) => {
          await new Promise((r) => setTimeout(r, 120));
          await route.continue();
        });
        await freshPage.route("**/_grove/previews/*.json", async (route) => {
          await route.fulfill({ status: 500, body: "preview failure" });
        });

        await freshPage.goto(`${httpServer.url}/a/art-a/`, {
          waitUntil: "networkidle",
        });
        // KaTeX formula rendered cleanly and image loaded
        expect(await freshPage.locator(".katex").count()).toBeGreaterThan(0);
        expect(
          await freshPage.locator('img[src*="lens.svg"]').evaluate((img) => {
            const el = img as HTMLImageElement;
            return el.complete && el.naturalWidth > 0;
          }),
        ).toBe(true);

        // Direct link to art-mixed remains clickable and readable even when preview shard returns 500
        await freshPage
          .locator('.grove-article-body a[href*="/a/art-mixed/"]')
          .first()
          .click();
        await expect.poll(() => freshPage.url()).toContain("/a/art-mixed/");
        expect(await freshPage.locator("main").innerText()).toContain(
          "probabilité conditionnelle",
        );

        // Assert ZERO personal API or /notes/ requests across the entire static session
        const leakedPersonalReqs = httpServer.requests.filter(
          (u) => u.includes("/api/libraries/") || u.includes("/notes/"),
        );
        expect(leakedPersonalReqs).toEqual([]);

        await freshCtx.close();
        await reusedCtx.close();
      } finally {
        await browser.close();
        await httpServer.close();
      }
    }, 90_000);
  });
}
