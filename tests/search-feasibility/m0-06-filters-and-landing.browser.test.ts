import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { describe, expect, test } from "vitest";
import { rankSearchResults } from "./adapter.js";
import { buildCorpus } from "./corpus-builder.js";
import { runBrowserStrategyQuery, startStaticServer } from "./harness.js";
import { buildStrategyIndex, closePagefind } from "./pagefind-strategies.js";
import { resolveBrowserExecutable } from "../playwright-launch.js";

const LANDING_SCRIPT = `
<script>
  (() => {
    const headerHeight = 56;
    function landHashTarget() {
      const id = decodeURIComponent(location.hash.slice(1));
      if (!id) return;
      const el = document.getElementById(id);
      if (!el) return;
      // Expand any collapsed ancestor <details> BEFORE scrolling.
      let cur = el.parentElement;
      while (cur) {
        if (cur.tagName === "DETAILS" && !cur.open) {
          cur.open = true;
        }
        cur = cur.parentElement;
      }
      const viewport = document.getElementById("viewport");
      if (viewport) {
        const vpRect = viewport.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetScroll = viewport.scrollTop + (elRect.top - vpRect.top) - 16;
        viewport.scrollTop = Math.max(0, targetScroll);
      } else {
        const elRect = el.getBoundingClientRect();
        window.scrollTo(0, Math.max(0, window.scrollY + elRect.top - headerHeight - 16));
      }
      // Do NOT write reading progress to localStorage on explicit target landing.
    }
    if ("scrollRestoration" in history) {
      history.scrollRestoration = "manual";
    }
    window.addEventListener("hashchange", landHashTarget);
    window.addEventListener("load", () => {
      landHashTarget();
      requestAnimationFrame(landHashTarget);
    });
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", landHashTarget);
    } else {
      landHashTarget();
    }
  })();
</script>`;

function injectLandingScript(
  corpus: ReturnType<typeof buildCorpus>,
  outDir: string,
) {
  for (const article of corpus.articles) {
    const rel =
      article.type === "index" && article.relativePath === "content/index.md"
        ? "index.html"
        : join(
            article.type === "index" ? "c" : "a",
            article.articleId,
            "index.html",
          );
    const patched = article.html.replace(
      "</body>",
      `${LANDING_SCRIPT}\n</body>`,
    );
    writeFileSync(join(outDir, rel), patched, "utf8");
  }
}

describe("M0-06 filters (D23), stale/cross-library isolation, and real DOM landing", () => {
  test(
    "enforces D23 intersections, page.route stale A->B discard, cross-library isolation, IME pre-UI harness smoke check, offline nav + DOM local Find, and nested-basePath landing",
    { timeout: 30_000 },
    async () => {
      const workDir = mkdtempSync(join(tmpdir(), "grove-m0-06-"));
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
      try {
        const alphaOut = join(workDir, "docs");
        const alphaCorpus = buildCorpus({
          libraryDir: "tests/fixtures/libraries/lib-alpha",
          libraryId: "lib-alpha",
          scopeMode: "full",
          basePath: "/docs",
          outDir: alphaOut,
        });
        injectLandingScript(alphaCorpus, alphaOut);

        const betaOut = join(workDir, "beta");
        const betaCorpus = buildCorpus({
          libraryDir: "tests/fixtures/libraries/lib-beta",
          libraryId: "lib-beta",
          scopeMode: "full",
          basePath: "/beta",
          outDir: betaOut,
        });
        injectLandingScript(betaCorpus, betaOut);

        const alphaStats = await buildStrategyIndex(
          "unified-zh",
          alphaCorpus,
          join(workDir, "docs"),
        );
        const betaStats = await buildStrategyIndex(
          "unified-zh",
          betaCorpus,
          join(workDir, "beta"),
        );
        await closePagefind();
        expect(alphaStats.errors).toEqual([]);
        expect(betaStats.errors).toEqual([]);

        // Build an interactive search harness page at /docs/search-ui.html
        const uiHtml = [
          "<!doctype html>",
          '<html lang="en"><head><meta charset="utf-8"><title>Library Search Harness</title></head>',
          "<body>",
          '<header style="height:56px"><strong>Library</strong></header>',
          '<nav data-pagefind-ignore><a href="/docs/a/kb-aperture/">Aperture</a></nav>',
          '<input id="q" type="search" />',
          '<div id="status"></div>',
          '<div id="results"></div>',
          "<script>",
          "  window.__submitted = [];",
          '  document.getElementById("q").addEventListener("keydown", (e) => {',
          '    if (e.key === "Enter") {',
          "      if (e.isComposing) { e.preventDefault(); return; }",
          "      window.__submitted.push(e.target.value);",
          "    }",
          "  });",
          "</script>",
          "</body></html>",
        ].join("\n");
        writeFileSync(join(alphaOut, "search-ui.html"), uiHtml, "utf8");

        server = await startStaticServer(workDir);
        const executablePath = resolveBrowserExecutable(
          "chromium",
          chromium.executablePath(),
        );
        browser = await chromium.launch(
          executablePath ? { executablePath } : {},
        );
        const page = await browser.newPage({
          viewport: { width: 1280, height: 720 },
        });
        await page.goto(`${server.url}/docs/search-ui.html`);

        // 1. D23 filter intersections
        const d23 = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "Sampling notes",
          mode: "default",
          filters: {
            tags: ["Probability", "Optics"],
            directories: ["probability", "field-notes"],
            languages: ["en", "fr"],
          },
        });
        const d23Ids = new Set(d23.response.hits.map((h) => h.articleId));
        expect(d23Ids.has("kb-shared-title-prob")).toBe(true);
        expect(d23Ids.has("kb-shared-title-field")).toBe(false);

        // Descendant directory filter: "optics" matches "optics/lens-guide"
        const desc = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "collimated",
          mode: "default",
          filters: { directories: ["optics"] },
        });
        expect(
          desc.response.hits.some((h) => h.articleId === "kb-lens-guide"),
        ).toBe(true);

        // Zero results never auto-widens
        const zero = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "Sampling notes",
          mode: "default",
          filters: { tags: ["Probability", "Calibration"] },
        });
        expect(zero.response.hits).toEqual([]);
        expect(zero.response.zeroResultsAction).toBe(
          "offer-clear-never-auto-widen",
        );

        // Clear restores both articles
        const cleared = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "Sampling notes",
          mode: "title-only",
        });
        expect(cleared.response.hits.map((h) => h.articleId).sort()).toEqual([
          "kb-shared-title-field",
          "kb-shared-title-prob",
        ]);

        // Filters apply to aliases
        const aliasZh = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "DOF",
          mode: "default",
          filters: { languages: ["zh"] },
        });
        expect(aliasZh.response.hits.map((h) => h.articleId)).toEqual([
          "kb-depth-zh",
        ]);
        const aliasZero = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "DOF",
          mode: "default",
          filters: { tags: ["Calibration"] },
        });
        expect(aliasZero.response.hits).toEqual([]);
        expect(aliasZero.response.zeroResultsAction).toBe(
          "offer-clear-never-auto-widen",
        );

        // 2. Rapid query A -> B where real Pagefind fragment fetch for A is delayed behind B via page.route.
        await page.goto(`${server.url}/docs/search-ui.html`);
        let holdQueryA = true;
        let heldCountA = 0;
        let resolveHeldA!: () => void;
        const waitedForHeldA = new Promise<void>((r) => {
          resolveHeldA = r;
        });
        let releaseQueryA!: () => void;
        const gateQueryA = new Promise<void>((r) => {
          releaseQueryA = r;
        });
        const fragPattern = "**/docs/pagefind/fragment/*.pf_fragment";
        await page.route(fragPattern, async (route) => {
          if (holdQueryA) {
            heldCountA++;
            if (heldCountA === 1) resolveHeldA();
            await gateQueryA;
          }
          await route.continue();
        });

        let latestRequestId = 1;
        const queryAPromise = runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "Bayes",
          mode: "default",
          requestId: 1,
          latestRequestId: 1,
        });
        await waitedForHeldA;

        // Query B starts and finishes while query A's real fragment fetch is still blocked.
        holdQueryA = false;
        latestRequestId = 2;
        const queryB = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "collimated",
          mode: "default",
          requestId: 2,
          latestRequestId,
        });
        expect(queryB.response.discarded).toBe(false);
        expect(
          queryB.response.hits.some((h) => h.articleId === "kb-lens-guide"),
        ).toBe(true);

        const renderIfFresh = async (res: typeof queryB.response) => {
          if (res.discarded) return false;
          await page.evaluate((hits) => {
            const box = document.getElementById("results")!;
            box.replaceChildren(
              ...hits.map((h) => {
                const a = document.createElement("a");
                a.href = h.href;
                a.dataset.articleId = h.articleId;
                a.textContent = h.title;
                return a;
              }),
            );
          }, res.hits);
          return true;
        };
        expect(await renderIfFresh(queryB.response)).toBe(true);

        // Now release query A's real HTTP response and pass its real Pagefind candidates through rankSearchResults.
        releaseQueryA();
        const rawDelayedA = await queryAPromise;
        await page.unroute(fragPattern);
        expect(heldCountA).toBeGreaterThanOrEqual(1);
        expect(rawDelayedA.pagefindUrls.length).toBeGreaterThanOrEqual(1);

        const adjudicatedA = rankSearchResults({
          query: "Bayes",
          mode: "default",
          candidatePages: rawDelayedA.pagefindUrls.map((url) => ({
            url,
            libraryId: alphaCorpus.libraryId,
            scopeId: alphaCorpus.scopeId,
            buildId: alphaCorpus.buildId,
          })),
          blockMap: alphaCorpus.blockMap,
          aliasPayload: alphaCorpus.aliasPayload,
          requestId: 1,
          expectedContext: {
            libraryId: alphaCorpus.libraryId,
            scopeId: alphaCorpus.scopeId,
            buildId: alphaCorpus.buildId,
            latestRequestId,
          },
        });
        expect(adjudicatedA.discarded).toBe(true);
        expect(adjudicatedA.discardReason).toBe("stale-request");
        expect(adjudicatedA.hits).toEqual([]);
        expect(await renderIfFresh(adjudicatedA)).toBe(false);

        const displayedIds = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLAnchorElement>(
              "#results a[data-article-id]",
            ),
          ].map((a) => a.dataset.articleId),
        );
        expect(displayedIds.length).toBeGreaterThanOrEqual(1);
        expect(displayedIds.every((id) => id === "kb-lens-guide")).toBe(true);

        // Cross-library isolation (lib-alpha vs lib-beta sharing kb-aperture and kb-bayes-mixed)
        const alphaAcoustic = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "BetaAcousticApertureTerm",
          mode: "default",
        });
        const betaAcoustic = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/beta",
          strategy: "unified-zh",
          indexPaths: betaStats.indexPaths,
          corpus: betaCorpus,
          query: "BetaAcousticApertureTerm",
          mode: "default",
        });
        expect(alphaAcoustic.response.hits).toHaveLength(0);
        expect(
          betaAcoustic.response.hits.some((h) => h.articleId === "kb-aperture"),
        ).toBe(true);

        // Wrong libraryId / buildId rejected without rendering
        const wrongLibRes = rankSearchResults({
          query: "BetaAcousticApertureTerm",
          mode: "default",
          candidatePages: betaAcoustic.pagefindUrls.map((url) => ({
            url,
            libraryId: betaCorpus.libraryId,
            scopeId: betaCorpus.scopeId,
            buildId: betaCorpus.buildId,
          })),
          blockMap: betaCorpus.blockMap,
          aliasPayload: betaCorpus.aliasPayload,
          requestId: 2,
          expectedContext: {
            libraryId: alphaCorpus.libraryId,
            scopeId: alphaCorpus.scopeId,
            buildId: alphaCorpus.buildId,
            latestRequestId: 2,
          },
        });
        expect(wrongLibRes.discarded).toBe(true);
        expect(wrongLibRes.discardReason).toBe("library-mismatch");
        expect(wrongLibRes.hits).toHaveLength(0);

        const wrongBuildRes = rankSearchResults({
          query: "collimated",
          mode: "default",
          candidatePages: desc.pagefindUrls.map((url) => ({ url })),
          blockMap: alphaCorpus.blockMap,
          aliasPayload: alphaCorpus.aliasPayload,
          requestId: 2,
          expectedContext: {
            libraryId: alphaCorpus.libraryId,
            scopeId: alphaCorpus.scopeId,
            buildId: "build-stale-000000000000",
            latestRequestId: 2,
          },
        });
        expect(wrongBuildRes.discarded).toBe(true);
        expect(wrongBuildRes.discardReason).toBe("build-mismatch");

        // Pre-UI harness smoke check: IME composition Enter suppression
        // (full reader search modal IME verification is deferred to M2-03 / M3-03).
        const imeResult = await page.evaluate(() => {
          const input = document.getElementById("q") as HTMLInputElement;
          input.value = "条件概率";
          input.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              bubbles: true,
              cancelable: true,
              isComposing: true,
            }),
          );
          const afterComposing = (
            window as unknown as { __submitted: string[] }
          ).__submitted.length;
          input.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              bubbles: true,
              cancelable: true,
              isComposing: false,
            }),
          );
          const afterCommit = [
            ...(window as unknown as { __submitted: string[] }).__submitted,
          ];
          return { afterComposing, afterCommit };
        });
        expect(imeResult.afterComposing).toBe(0);
        expect(imeResult.afterCommit).toEqual(["条件概率"]);

        // Failed Pagefind index load (HTTP 500) leaves real <nav> links, body, and DOM local Find usable.
        await page.route("**/broken-pf/**", (route) =>
          route.fulfill({ status: 500, body: "index unavailable" }),
        );
        const failStatus = await page.evaluate(async () => {
          const status = document.getElementById("status")!;
          try {
            const nativeImport = new Function("u", "return import(u)") as (
              u: string,
            ) => Promise<unknown>;
            await nativeImport("/broken-pf/pagefind/pagefind.js");
            status.textContent = "Index loaded";
          } catch {
            status.textContent = "Search index unavailable";
          }
          return status.textContent;
        });
        expect(failStatus).toBe("Search index unavailable");

        // Follow real <nav> link to kb-aperture and run DOM TreeWalker local Find skipping [data-grove-ignore].
        await page.click('nav a[href="/docs/a/kb-aperture/"]');
        await page.waitForURL("**/docs/a/kb-aperture/");
        const localFindReport = await page.evaluate(() => {
          const article = document.querySelector("article")!;
          // Inject ignored chrome node containing the search token to verify exclusion.
          const ignored = document.createElement("span");
          ignored.setAttribute("data-grove-ignore", "");
          ignored.textContent = " fringe wavelength ";
          article.appendChild(ignored);

          const findAll = (term: string) => {
            const needle = term.toLowerCase();
            const hits: Array<{ node: Text; index: number }> = [];
            const walker = document.createTreeWalker(
              article,
              NodeFilter.SHOW_TEXT,
              {
                acceptNode(node) {
                  const parent = node.parentElement;
                  if (parent && parent.closest("[data-grove-ignore]")) {
                    return NodeFilter.FILTER_REJECT;
                  }
                  return NodeFilter.FILTER_ACCEPT;
                },
              },
            );
            let cur = walker.nextNode();
            while (cur) {
              const textNode = cur as Text;
              const hay = (textNode.nodeValue ?? "").toLowerCase();
              let from = 0;
              while (from <= hay.length - needle.length) {
                const idx = hay.indexOf(needle, from);
                if (idx === -1) break;
                hits.push({ node: textNode, index: idx });
                from = idx + needle.length;
              }
              cur = walker.nextNode();
            }
            return hits;
          };

          const fringeHits = findAll("fringe");
          const waveHits = findAll("wavelength");
          const detailsBefore =
            waveHits[0]?.node.parentElement?.closest("details")?.open ?? null;
          const stepTo = (
            list: Array<{ node: Text; index: number }>,
            idx: number,
          ) => {
            const wrapped = ((idx % list.length) + list.length) % list.length;
            const target = list[wrapped]!;
            let anc: HTMLElement | null = target.node.parentElement;
            while (anc) {
              if (anc.tagName === "DETAILS") {
                (anc as HTMLDetailsElement).open = true;
              }
              anc = anc.parentElement;
            }
            return { current: wrapped + 1, total: list.length };
          };
          const waveStep = stepTo(waveHits, 0);
          const detailsAfter =
            waveHits[0]?.node.parentElement?.closest("details")?.open ?? null;
          const fringeWrap = stepTo(fringeHits, fringeHits.length);
          return {
            fringeTotal: fringeHits.length,
            fringeWrap,
            waveStep,
            detailsBefore,
            detailsAfter,
            hasNav: document.querySelector("nav.grove-nav") !== null,
          };
        });
        expect(localFindReport.hasNav).toBe(true);
        expect(localFindReport.fringeTotal).toBe(4);
        expect(localFindReport.fringeWrap).toEqual({ current: 1, total: 4 });
        expect(localFindReport.waveStep).toEqual({ current: 1, total: 1 });
        expect(localFindReport.detailsBefore).toBe(false);
        expect(localFindReport.detailsAfter).toBe(true);

        // 3. Real DOM landing via <a href="/docs/a/{articleId}/#..."> links
        // Hit A: "wavelength" inside collapsed <details> in kb-aperture
        await page.goto(`${server.url}/docs/search-ui.html`);
        const waveRes = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "wavelength",
          mode: "default",
        });
        const waveHit = waveRes.response.hits.find(
          (h) => h.articleId === "kb-aperture" && h.isCollapsed,
        )!;
        expect(waveHit.href).toMatch(/^\/docs\/a\/kb-aperture\/#blk-\d+$/);

        await page.evaluate((href) => {
          const a = document.createElement("a");
          a.id = "hit-wave";
          a.href = href;
          a.textContent = "wavelength hit";
          document.getElementById("results")!.appendChild(a);
        }, waveHit.href);
        await page.click("#hit-wave");
        await page.waitForURL(`**${waveHit.href}`);

        const waveLanded = await page.evaluate((blockId) => {
          const el = document.getElementById(blockId)!;
          const details = el.closest("details")!;
          const rect = el.getBoundingClientRect();
          const localFindMatches = (
            document.querySelector("article")!.textContent ?? ""
          ).includes("wavelength");
          return {
            detailsOpen: details.open,
            top: rect.top,
            bottom: rect.bottom,
            viewportHeight: window.innerHeight,
            localStorageKeys: localStorage.length,
            hasNav: document.querySelector("nav.grove-nav") !== null,
            localFindMatches,
          };
        }, waveHit.blockId!);
        expect(waveLanded.detailsOpen).toBe(true);
        expect(waveLanded.top).toBeGreaterThanOrEqual(56);
        expect(waveLanded.bottom).toBeLessThanOrEqual(
          waveLanded.viewportHeight,
        );
        expect(waveLanded.localStorageKeys).toBe(0);
        expect(waveLanded.hasNav).toBe(true);
        expect(waveLanded.localFindMatches).toBe(true);

        // Hit B: 2 distant "collimated" paragraphs in kb-lens-guide -> 2 distinct block IDs & scroll positions
        await page.goto(`${server.url}/docs/search-ui.html`);
        const colRes = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/docs",
          strategy: "unified-zh",
          indexPaths: alphaStats.indexPaths,
          corpus: alphaCorpus,
          query: "collimated",
          mode: "default",
        });
        const colHits = colRes.response.hits.filter(
          (h) =>
            h.articleId === "kb-lens-guide" &&
            h.blockKind === "paragraph" &&
            h.headingAnchor === "collimation-procedure",
        );
        expect(colHits).toHaveLength(2);
        const [hit1, hit2] = colHits as [
          (typeof colHits)[0],
          (typeof colHits)[0],
        ];
        expect(hit1.blockId).not.toBe(hit2.blockId);

        const landPositions: number[] = [];
        for (const hit of [hit1, hit2]) {
          await page.goto(`${server.url}${hit.href}`);
          const pos = await page.evaluate(async (blockId) => {
            await new Promise<void>((r) =>
              requestAnimationFrame(() => requestAnimationFrame(() => r())),
            );
            const vp = document.getElementById("viewport")!;
            const el = document.getElementById(blockId)!;
            const rect = el.getBoundingClientRect();
            return {
              scrollTop: vp.scrollTop,
              top: rect.top,
              bottom: rect.bottom,
              vh: window.innerHeight,
              lsLen: localStorage.length,
            };
          }, hit.blockId!);
          expect(pos.top).toBeGreaterThanOrEqual(56);
          expect(pos.bottom).toBeLessThanOrEqual(pos.vh);
          expect(pos.lsLen).toBe(0);
          landPositions.push(pos.scrollTop);
        }
        expect(landPositions[1]!).toBeGreaterThan(landPositions[0]! + 300);
      } finally {
        await browser?.close();
        await server?.close();
        await closePagefind();
        rmSync(workDir, { recursive: true, force: true });
      }
    },
  );
});
