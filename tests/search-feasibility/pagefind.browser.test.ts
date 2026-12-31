import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { describe, expect, test } from "vitest";
import { buildCorpus } from "./corpus-builder.js";
import {
  evaluateStrategyAgainstF03,
  loadF03Expectations,
  runBrowserStrategyQuery,
  startStaticServer,
} from "./harness.js";
import { buildStrategyIndex, closePagefind } from "./pagefind-strategies.js";
import { resolveBrowserExecutable } from "../playwright-launch.js";

describe("M0-05 Pagefind 1.6.0 feasibility (Strategy A unified-zh vs Strategy B per-language)", () => {
  test(
    "evaluates ALL frozen F03/D15/D16/D24 checks and negative controls in real Chromium",
    { timeout: 30_000 },
    async () => {
      const workDir = mkdtempSync(join(tmpdir(), "grove-m0-05-"));
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
      try {
        const f03 = loadF03Expectations();
        expect(f03.expectationSetVersion).toBe("1.0.1");

        const libAlphaDir = "tests/fixtures/libraries/lib-alpha";
        const fullCorpus = buildCorpus({
          libraryDir: libAlphaDir,
          libraryId: "lib-alpha",
          scopeMode: "full",
          includeAccentDecoyStress: true,
          extraFilterTagsByArticleId: {
            "kb-exposure-quick": ["TagOnlySentinel"],
          },
          outDir: join(workDir, "site-full"),
        });
        const selectedCorpus = buildCorpus({
          libraryDir: libAlphaDir,
          libraryId: "lib-alpha",
          scopeMode: "selected",
          excludeArticleIds: ["kb-secret-partner"],
          outDir: join(workDir, "site-selected"),
        });

        expect(fullCorpus.excludedDraftCount).toBeGreaterThanOrEqual(2);
        expect(fullCorpus.excludedRetiredCount).toBeGreaterThanOrEqual(1);
        expect(selectedCorpus.excludedScopeCount).toBe(1);

        const stratAFull = await buildStrategyIndex(
          "unified-zh",
          fullCorpus,
          join(workDir, "strat-a-full"),
        );
        const stratASel = await buildStrategyIndex(
          "unified-zh",
          selectedCorpus,
          join(workDir, "strat-a-sel"),
        );
        const stratBFull = await buildStrategyIndex(
          "per-language",
          fullCorpus,
          join(workDir, "strat-b-full"),
        );
        const stratBSel = await buildStrategyIndex(
          "per-language",
          selectedCorpus,
          join(workDir, "strat-b-sel"),
        );
        const autoCtrl = await buildStrategyIndex(
          "unified-auto",
          fullCorpus,
          join(workDir, "strat-auto-ctrl"),
        );
        await closePagefind();

        expect(stratAFull.errors).toEqual([]);
        expect(stratASel.errors).toEqual([]);
        expect(stratBFull.errors).toEqual([]);
        expect(stratBSel.errors).toEqual([]);

        // English UI home page (<html lang="en">) — must never restrict query language.
        writeFileSync(
          join(workDir, "index.html"),
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Library</title></head><body><h1>Library</h1></body></html>',
          "utf8",
        );

        server = await startStaticServer(workDir);
        const executablePath = resolveBrowserExecutable(
          "chromium",
          chromium.executablePath(),
        );
        browser = await chromium.launch(
          executablePath ? { executablePath } : {},
        );
        const page = await browser.newPage();
        await page.goto(`${server.url}/`);

        const reportA = await evaluateStrategyAgainstF03({
          page,
          strategy: "unified-zh",
          fullCorpus,
          fullStats: stratAFull,
          fullMountPrefix: "/strat-a-full",
          selectedCorpus,
          selectedStats: stratASel,
          selectedMountPrefix: "/strat-a-sel",
          f03,
        });

        const reportB = await evaluateStrategyAgainstF03({
          page,
          strategy: "per-language",
          fullCorpus,
          fullStats: stratBFull,
          fullMountPrefix: "/strat-b-full",
          selectedCorpus,
          selectedStats: stratBSel,
          selectedMountPrefix: "/strat-b-sel",
          f03,
        });

        // Verify every frozen F03 query ID executed exactly once under its exact frozen ID.
        const expectedFrozenIds = f03.queries.map((q) => q.id);
        expect(reportA.executedFrozenQueryIds).toEqual(expectedFrozenIds);
        expect(reportB.executedFrozenQueryIds).toEqual(expectedFrozenIds);

        // Control: auto-split multi-language Pagefind hides French articles from <html lang="en"> home page.
        const autoFr = await runBrowserStrategyQuery({
          page,
          mountPrefix: "/strat-auto-ctrl",
          strategy: "unified-auto",
          indexPaths: autoCtrl.indexPaths,
          corpus: fullCorpus,
          query: "école",
          mode: "default",
        });
        expect(autoFr.rawCandidateCount).toBe(0);

        // Record failures verbosely before asserting 100% pass.
        const failedA = reportA.checks.filter((c) => !c.passed);
        const failedB = reportB.checks.filter((c) => !c.passed);
        expect(
          failedA,
          `Strategy A failures: ${JSON.stringify(failedA)}`,
        ).toEqual([]);
        expect(
          failedB,
          `Strategy B failures: ${JSON.stringify(failedB)}`,
        ).toEqual([]);
        expect(reportA.passedCount).toBe(reportA.checks.length);
        expect(reportB.passedCount).toBe(reportB.checks.length);

        // Confirm Pagefind collapses the 2 distant paragraphs under ## Collimation procedure
        // into one heading sub_result (yielding <= 2 sub_results vs 3 block hits including caption).
        expect(reportA.collimatedRawSubResults).toBeLessThan(3);
        expect(reportB.collimatedRawSubResults).toBeLessThan(3);
      } finally {
        await browser?.close();
        await server?.close();
        await closePagefind();
        rmSync(workDir, { recursive: true, force: true });
      }
    },
  );
});
