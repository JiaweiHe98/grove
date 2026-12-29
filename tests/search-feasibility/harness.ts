import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { extname, join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import {
  rankSearchResults,
  toPagefindFilters,
  type RawCandidatePage,
  type SearchFilters,
  type SearchMode,
  type SearchResponse,
} from "./adapter.js";
import type { BuiltCorpus } from "./corpus-builder.js";
import type { IndexStats, StrategyId } from "./pagefind-strategies.js";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
  ".pagefind": "application/octet-stream",
};

export interface StaticServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

export async function startStaticServer(
  rootDir: string,
): Promise<StaticServer> {
  const absRoot = resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath.endsWith("/")) relPath += "index.html";
    const fullPath = resolve(join(absRoot, "." + relPath));
    if (!fullPath.startsWith(absRoot) || !existsSync(fullPath)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ct =
      MIME_TYPES[extname(fullPath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": ct });
    res.end(readFileSync(fullPath));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Unexpected server address");
  }
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () =>
      new Promise<void>((res, rej) =>
        server.close((err) => (err ? rej(err) : res())),
      ),
  };
}

export interface BrowserStrategyQueryResult {
  readonly response: SearchResponse;
  readonly rawCandidateCount: number;
  readonly rawSubResultCounts: Readonly<Record<string, number>>;
  readonly queryMs: number;
  readonly pagefindUrls: readonly string[];
}

export async function runBrowserStrategyQuery(input: {
  readonly page: Page;
  readonly mountPrefix: string;
  readonly strategy: StrategyId;
  readonly indexPaths: readonly string[];
  readonly corpus: BuiltCorpus;
  readonly query: string;
  readonly mode: SearchMode;
  readonly filters?: SearchFilters;
  readonly requestId?: number;
  readonly latestRequestId?: number;
  readonly expectedContext?: {
    readonly libraryId: string;
    readonly scopeId: string;
    readonly buildId: string;
  };
}): Promise<BrowserStrategyQueryResult> {
  const pfFilters = toPagefindFilters(input.filters);
  const raw = await input.page.evaluate(
    async ({ mountPrefix, indexPaths, query, pfFilters }) => {
      const cacheKey = "__grovePfCache";
      const win = window as unknown as Record<
        string,
        Map<string, Promise<PagefindClient>> | undefined
      >;
      if (!win[cacheKey]) {
        win[cacheKey] = new Map<string, Promise<PagefindClient>>();
      }
      const cache = win[cacheKey]!;

      interface PagefindData {
        url: string;
        sub_results?: Array<{ url: string; title: string }>;
      }
      interface PagefindSearchResponse {
        results: Array<{ data: () => Promise<PagefindData> }>;
      }
      interface PagefindClient {
        init: () => Promise<void>;
        search: (
          q: string,
          opts?: {
            filters?: Record<string, { all?: string[]; any?: string[] }>;
          },
        ) => Promise<PagefindSearchResponse>;
      }

      const loadClient = (scriptUrl: string): Promise<PagefindClient> => {
        const existing = cache.get(scriptUrl);
        if (existing) return existing;
        const p = (async () => {
          const nativeImport = new Function("u", "return import(u)") as (
            u: string,
          ) => Promise<PagefindClient>;
          const mod = await nativeImport(scriptUrl);
          await mod.init();
          return mod;
        })();
        cache.set(scriptUrl, p);
        return p;
      };

      const segmentQueryForms = (q: string): string[] => {
        const forms = new Set<string>([q]);
        if (/\p{Script=Han}/u.test(q) && typeof Intl.Segmenter === "function") {
          const seg = new Intl.Segmenter("zh", { granularity: "word" });
          const tokens = [...seg.segment(q)]
            .map((s) => s.segment.trim())
            .filter((s) => s.length > 0);
          if (tokens.length > 1) {
            forms.add(tokens.join(" "));
          }
        }
        return [...forms];
      };

      const t0 = performance.now();
      const urls = new Set<string>();
      const subCounts: Record<string, number> = {};
      const queryForms = segmentQueryForms(query);

      await Promise.all(
        indexPaths.flatMap((rel) =>
          queryForms.map(async (qForm) => {
            const scriptUrl = `${mountPrefix}/${rel}/pagefind.js`;
            const client = await loadClient(scriptUrl);
            const res = await client.search(
              qForm,
              pfFilters ? { filters: pfFilters } : undefined,
            );
            // Fetch ALL candidate results without top-N truncation.
            const allData = await Promise.all(res.results.map((r) => r.data()));
            for (const d of allData) {
              urls.add(d.url);
              subCounts[d.url] = Math.max(
                subCounts[d.url] ?? 0,
                d.sub_results ? d.sub_results.length : 0,
              );
            }
          }),
        ),
      );

      return {
        urls: [...urls],
        subCounts,
        queryMs: Number((performance.now() - t0).toFixed(2)),
      };
    },
    {
      mountPrefix: input.mountPrefix,
      indexPaths: input.indexPaths,
      query: input.query,
      pfFilters,
    },
  );

  const candidatePages: RawCandidatePage[] = raw.urls.map((url) => ({
    url,
    libraryId: input.corpus.libraryId,
    scopeId: input.corpus.scopeId,
    buildId: input.corpus.buildId,
  }));
  const reqId = input.requestId ?? 1;
  const response = rankSearchResults({
    query: input.query,
    mode: input.mode,
    ...(input.filters ? { filters: input.filters } : {}),
    candidatePages,
    blockMap: input.corpus.blockMap,
    aliasPayload: input.corpus.aliasPayload,
    requestId: reqId,
    expectedContext: {
      libraryId: input.expectedContext?.libraryId ?? input.corpus.libraryId,
      scopeId: input.expectedContext?.scopeId ?? input.corpus.scopeId,
      buildId: input.expectedContext?.buildId ?? input.corpus.buildId,
      latestRequestId: input.latestRequestId ?? reqId,
    },
  });

  return {
    response,
    rawCandidateCount: raw.urls.length,
    rawSubResultCounts: raw.subCounts,
    queryMs: raw.queryMs,
    pagefindUrls: raw.urls,
  };
}

export interface StrategyCheckResult {
  readonly id: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly queryMs: number;
  readonly rawCandidateCount: number;
}

export interface F03QueryExpectation {
  readonly id: string;
  readonly query: string;
  readonly mode?: SearchMode;
  readonly filters?: SearchFilters;
  readonly expectedRequiredTargets?: readonly {
    readonly articleId: string;
    readonly blockKind: string;
    readonly accentTier: string;
  }[];
  readonly expectedOrderedTopHits?: readonly {
    readonly articleId: string;
    readonly blockKind: string;
    readonly matchTier: string;
    readonly accentTier: string;
  }[];
  readonly forbiddenArticleIds?: readonly string[];
  readonly previewMustPreserveOriginalSpelling?: boolean;
  readonly expectedMatch?: {
    readonly articleId: string;
    readonly accentTier: string;
  };
  readonly aliasMatchAllowedOn?: string;
  readonly previewPreservesSourceSpelling?: boolean;
  readonly defaultModeExpectedCountMin?: number;
  readonly titleOnlyExpectedCount?: number;
  readonly articleId?: string;
  readonly expectedDistinctBlockHits?: number;
  readonly expectedHitsInParagraph?: number;
  readonly expectedArticleIds?: readonly string[];
  readonly excludedArticleIds?: readonly string[];
  readonly expectedTargets?: readonly {
    readonly articleId: string;
    readonly matchKind: string;
    readonly labelVisible?: boolean;
  }[];
}

export interface F03NegativeControl {
  readonly id: string;
  readonly query?: string;
  readonly literalQuery?: string;
  readonly inflectedQuery?: string;
  readonly scope?: string;
  readonly expectedHits?: number;
}

export interface F03ExpectationFile {
  readonly expectationSetVersion: string;
  readonly queries: readonly F03QueryExpectation[];
  readonly negativeControls: readonly F03NegativeControl[];
}

export function loadF03Expectations(
  path = "tests/expectations/f03-search-and-navigation.json",
): F03ExpectationFile {
  return JSON.parse(readFileSync(path, "utf8")) as F03ExpectationFile;
}

export interface StrategyEvaluationReport {
  readonly strategy: StrategyId;
  readonly expectationSetVersion: string;
  readonly executedFrozenQueryIds: readonly string[];
  readonly indexStats: IndexStats;
  readonly selectedIndexStats: IndexStats;
  readonly checks: readonly StrategyCheckResult[];
  readonly passedCount: number;
  readonly failedCount: number;
  readonly collimatedRawSubResults: number;
  readonly aperturesPagefindRawCount: number;
}

export async function evaluateStrategyAgainstF03(input: {
  readonly page: Page;
  readonly strategy: StrategyId;
  readonly fullCorpus: BuiltCorpus;
  readonly fullStats: IndexStats;
  readonly fullMountPrefix: string;
  readonly selectedCorpus: BuiltCorpus;
  readonly selectedStats: IndexStats;
  readonly selectedMountPrefix: string;
  readonly f03?: F03ExpectationFile;
}): Promise<StrategyEvaluationReport> {
  const f03 = input.f03 ?? loadF03Expectations();
  const checks: StrategyCheckResult[] = [];
  const executedFrozenQueryIds: string[] = [];
  let collimatedRawSubResults = 0;
  let aperturesPagefindRawCount = 0;
  let nfcEcoleResult: BrowserStrategyQueryResult | undefined;

  const qFull = (
    query: string,
    mode: SearchMode = "default",
    filters?: SearchFilters,
  ) =>
    runBrowserStrategyQuery({
      page: input.page,
      mountPrefix: input.fullMountPrefix,
      strategy: input.strategy,
      indexPaths: input.fullStats.indexPaths,
      corpus: input.fullCorpus,
      query,
      mode,
      ...(filters ? { filters } : {}),
    });

  const qSelected = (query: string) =>
    runBrowserStrategyQuery({
      page: input.page,
      mountPrefix: input.selectedMountPrefix,
      strategy: input.strategy,
      indexPaths: input.selectedStats.indexPaths,
      corpus: input.selectedCorpus,
      query,
      mode: "default",
    });

  const record = (
    id: string,
    passed: boolean,
    detail: string,
    r: BrowserStrategyQueryResult,
  ) => {
    checks.push({
      id,
      passed,
      detail,
      queryMs: r.queryMs,
      rawCandidateCount: r.rawCandidateCount,
    });
  };

  for (const q of f03.queries) {
    executedFrozenQueryIds.push(q.id);
    const mode: SearchMode = q.mode ?? "default";
    const filters =
      q.filters && Object.keys(q.filters).length > 0 ? q.filters : undefined;

    if (
      q.id === "d15-zh-mixed" ||
      q.id === "d15-en-mixed" ||
      q.id === "d15-fr-mixed"
    ) {
      const r = await qFull(q.query, mode, filters);
      const ids = new Set(r.response.hits.map((h) => h.articleId));
      const requiredOk = (q.expectedRequiredTargets ?? []).every((req) =>
        r.response.hits.some(
          (h) =>
            h.articleId === req.articleId &&
            h.blockKind === req.blockKind &&
            h.accentTier === req.accentTier &&
            (!q.previewMustPreserveOriginalSpelling ||
              h.preview.toLowerCase().includes(q.query.toLowerCase())),
        ),
      );
      const expectedTop = q.expectedOrderedTopHits ?? [];
      const actualTop = r.response.hits
        .slice(0, expectedTop.length)
        .map((h) => ({
          articleId: h.articleId,
          blockKind: h.blockKind,
          matchTier: h.matchTier,
          accentTier: h.accentTier,
        }));
      const topOk = JSON.stringify(actualTop) === JSON.stringify(expectedTop);
      const forbiddenOk = (q.forbiddenArticleIds ?? []).every(
        (badId) => !ids.has(badId),
      );
      record(
        q.id,
        requiredOk && topOk && forbiddenOk,
        `requiredOk=${String(requiredOk)}, topOk=${String(topOk)}, forbiddenOk=${String(forbiddenOk)}, actualTop=${JSON.stringify(actualTop)}`,
        r,
      );
    } else if (q.id === "spec-09-iso") {
      const r = await qFull(q.query, mode, filters);
      const ok = r.response.hits.some(
        (h) =>
          h.articleId === q.expectedMatch?.articleId &&
          h.accentTier === q.expectedMatch.accentTier,
      );
      record(q.id, ok, `count=${String(r.response.hits.length)}`, r);
    } else if (q.id === "spec-09-zh-aperture") {
      const r = await qFull(q.query, mode, filters);
      const bodyOk = r.response.hits.some(
        (h) =>
          h.articleId === q.expectedMatch?.articleId &&
          h.matchKind === "literal" &&
          h.accentTier === q.expectedMatch.accentTier,
      );
      const aliasOk =
        !q.aliasMatchAllowedOn ||
        r.response.hits.some(
          (h) =>
            h.articleId === q.aliasMatchAllowedOn && h.matchKind === "alias",
        );
      record(
        q.id,
        bodyOk && aliasOk,
        `bodyOk=${String(bodyOk)}, aliasOk=${String(aliasOk)}`,
        r,
      );
    } else if (q.id === "d16-french-accent-nfc-exact") {
      const rNfc = await qFull(q.query, mode, filters);
      nfcEcoleResult = rNfc;
      const firstFoldedIdx = rNfc.response.hits.findIndex(
        (h) => h.accentTier === "folded",
      );
      const lastExactIdx = rNfc.response.hits.findLastIndex(
        (h) => h.accentTier === "exact",
      );
      const exactFirst =
        lastExactIdx !== -1 &&
        firstFoldedIdx !== -1 &&
        lastExactIdx < firstFoldedIdx;
      const previewOk =
        !q.previewPreservesSourceSpelling ||
        (rNfc.response.hits.some(
          (h) => h.accentTier === "exact" && h.preview.includes("école"),
        ) &&
          rNfc.response.hits.some(
            (h) => h.accentTier === "folded" && h.preview.includes("ecole"),
          ));
      record(
        q.id,
        exactFirst && previewOk,
        `lastExactIdx=${String(lastExactIdx)}, firstFoldedIdx=${String(firstFoldedIdx)}, previewOk=${String(previewOk)}`,
        rNfc,
      );

      // Extra stress check: 35 folded "ecole" decoy titles/bodies + 1 exact "école" body hit.
      const targetHitIdx = rNfc.response.hits.findIndex(
        (h) => h.articleId === "kb-accent-target" && h.accentTier === "exact",
      );
      const decoyCount = rNfc.response.hits.filter(
        (h) => h.articleId.startsWith("kb-decoy-") && h.accentTier === "folded",
      ).length;
      record(
        "d16-french-accent-35-decoy-no-topn-truncation",
        exactFirst &&
          decoyCount >= 35 &&
          targetHitIdx !== -1 &&
          targetHitIdx < firstFoldedIdx &&
          rNfc.rawCandidateCount >= 36,
        `rawCandidates=${String(rNfc.rawCandidateCount)}, targetIdx=${String(targetHitIdx)}, firstFoldedIdx=${String(firstFoldedIdx)}, decoyCount=${String(decoyCount)}`,
        rNfc,
      );
    } else if (q.id === "d16-french-accent-nfd-equivalent") {
      const rNfd = await qFull(q.query, mode, filters);
      const refHits = nfcEcoleResult?.response.hits ?? [];
      const sameAsNfc =
        refHits.length > 0 &&
        JSON.stringify(
          refHits.map((h) => [h.articleId, h.blockId, h.accentTier]),
        ) ===
          JSON.stringify(
            rNfd.response.hits.map((h) => [
              h.articleId,
              h.blockId,
              h.accentTier,
            ]),
          );
      record(
        q.id,
        sameAsNfc && rNfd.response.hits.length === refHits.length,
        `nfcHits=${String(refHits.length)}, nfdHits=${String(rNfd.response.hits.length)}`,
        rNfd,
      );
    } else if (q.id === "d16-french-folded-query") {
      const r = await qFull(q.query, mode, filters);
      const firstFoldedIdx = r.response.hits.findIndex(
        (h) => h.accentTier === "folded",
      );
      const lastExactIdx = r.response.hits.findLastIndex(
        (h) => h.accentTier === "exact",
      );
      const ok =
        lastExactIdx !== -1 &&
        firstFoldedIdx !== -1 &&
        lastExactIdx < firstFoldedIdx &&
        r.response.hits[0]?.articleId.startsWith("kb-decoy-") === true &&
        r.response.hits.some(
          (h) =>
            h.articleId === "kb-accent-target" && h.accentTier === "folded",
        );
      record(
        q.id,
        ok,
        `first=${r.response.hits[0]?.articleId}, firstFoldedIdx=${String(firstFoldedIdx)}`,
        r,
      );
    } else if (q.id === "d16-french-ou-pair") {
      const r = await qFull(q.query, mode, filters);
      const firstFoldedIdx = r.response.hits.findIndex(
        (h) => h.accentTier === "folded",
      );
      const lastExactIdx = r.response.hits.findLastIndex(
        (h) => h.accentTier === "exact",
      );
      const ok =
        lastExactIdx !== -1 &&
        firstFoldedIdx !== -1 &&
        lastExactIdx < firstFoldedIdx &&
        r.response.hits.some(
          (h) => h.articleId === "kb-bayes-fr" && h.accentTier === "exact",
        ) &&
        r.response.hits.some(
          (h) => h.articleId === "kb-ou-plain" && h.accentTier === "folded",
        );
      record(
        q.id,
        ok,
        `lastExactIdx=${String(lastExactIdx)}, firstFoldedIdx=${String(firstFoldedIdx)}`,
        r,
      );
    } else if (q.id === "d24-body-only-excluded-in-title-mode") {
      const rDef = await qFull(q.query, "default", filters);
      const rTitle = await qFull(q.query, "title-only", filters);
      record(
        q.id,
        rDef.response.hits.length >= (q.defaultModeExpectedCountMin ?? 1) &&
          rTitle.response.hits.length === (q.titleOnlyExpectedCount ?? 0),
        `default=${String(rDef.response.hits.length)}, titleOnly=${String(rTitle.response.hits.length)}`,
        rTitle,
      );
    } else if (q.id === "d24-distant-paragraphs-same-heading") {
      const r = await qFull(q.query, mode, filters);
      const lensKey = Object.keys(r.rawSubResultCounts).find((u) =>
        u.includes(`/${q.articleId}/`),
      );
      collimatedRawSubResults = lensKey
        ? (r.rawSubResultCounts[lensKey] ?? 0)
        : 0;
      const paraHits = r.response.hits.filter(
        (h) =>
          h.articleId === q.articleId &&
          h.blockKind === "paragraph" &&
          h.headingAnchor === "collimation-procedure",
      );
      const uniqueBlockIds = new Set(paraHits.map((h) => h.blockId));
      record(
        q.id,
        paraHits.length === (q.expectedDistinctBlockHits ?? 2) &&
          uniqueBlockIds.size === (q.expectedDistinctBlockHits ?? 2),
        `paraHits=${String(paraHits.length)}, blockIds=[${[...uniqueBlockIds].join(",")}], rawPfSubResults=${String(collimatedRawSubResults)}`,
        r,
      );
    } else if (q.id === "d24-repeated-term-same-paragraph") {
      const r = await qFull(q.query, mode, filters);
      const repeatParaHits = r.response.hits.filter(
        (h) =>
          h.articleId === q.articleId &&
          h.blockKind === "paragraph" &&
          h.preview.includes("every fringe"),
      );
      record(
        q.id,
        repeatParaHits.length === (q.expectedHitsInParagraph ?? 1),
        `repeatParaHits=${String(repeatParaHits.length)}`,
        r,
      );
    } else if (q.id === "spec-09-collapsed-details") {
      const r = await qFull(q.query, mode, filters);
      const ok = r.response.hits.some(
        (h) => h.articleId === q.articleId && h.isCollapsed === true,
      );
      record(q.id, ok, `collapsedHit=${String(ok)}`, r);
    } else if (q.id === "spec-09-same-title-different-dirs") {
      const r = await qFull(q.query, mode, filters);
      const actualIds = [
        ...new Set(r.response.hits.map((h) => h.articleId)),
      ].sort();
      const expectedIds = [...(q.expectedArticleIds ?? [])].sort();
      const dirsOk = r.response.hits.every((h) => h.categoryPath.length > 0);
      record(
        q.id,
        JSON.stringify(actualIds) === JSON.stringify(expectedIds) && dirsOk,
        `ids=[${actualIds.join(",")}]`,
        r,
      );
    } else if (q.id === "d23-filter-intersection") {
      const r = await qFull(q.query, mode, filters);
      const actualIds = [
        ...new Set(r.response.hits.map((h) => h.articleId)),
      ].sort();
      const expectedIds = [...(q.expectedArticleIds ?? [])].sort();
      const excludedOk = (q.excludedArticleIds ?? []).every(
        (id) => !actualIds.includes(id),
      );
      record(
        q.id,
        JSON.stringify(actualIds) === JSON.stringify(expectedIds) && excludedOk,
        `actualIds=[${actualIds.join(",")}], expectedIds=[${expectedIds.join(",")}]`,
        r,
      );
    } else if (q.id === "alias-shared-collision") {
      const rDef = await qFull(q.query, "default", filters);
      const rTitle = await qFull(q.query, "title-only", filters);
      const aliasIds = rDef.response.hits
        .filter((h) => h.matchKind === "alias" && h.matchedAlias === q.query)
        .map((h) => h.articleId)
        .sort();
      const expectedAliasIds = (q.expectedTargets ?? [])
        .map((t) => t.articleId)
        .sort();
      record(
        q.id,
        JSON.stringify(aliasIds) === JSON.stringify(expectedAliasIds) &&
          rTitle.response.hits.length === (q.titleOnlyExpectedCount ?? 0),
        `aliasIds=[${aliasIds.join(",")}], titleOnly=${String(rTitle.response.hits.length)}`,
        rDef,
      );
    } else {
      throw new Error(`Unhandled frozen F03 query ID: ${q.id}`);
    }
  }

  // Dynamic negative controls (Pagefind 1.6.0 may emit fuzzy/prefix candidates;
  // adapter enforces literal hits = 0 and index excludes forbidden articles).
  for (const nc of f03.negativeControls) {
    if (nc.id === "excluded-partial-scope-sentinel") {
      const r = await qSelected(nc.query!);
      const leaksExcluded = r.pagefindUrls.some((u) =>
        u.includes("/kb-secret-partner/"),
      );
      record(
        nc.id,
        r.response.hits.length === (nc.expectedHits ?? 0) && !leaksExcluded,
        `hits=${String(r.response.hits.length)}, rawFuzzy=${String(r.rawCandidateCount)}, urls=[${r.pagefindUrls.join(",")}]`,
        r,
      );
    } else if (nc.id === "draft-only-sentinel") {
      const r = await qFull(nc.query!);
      const leaksDraft = r.pagefindUrls.some((u) => u.includes("kb-draft"));
      record(
        nc.id,
        r.response.hits.length === (nc.expectedHits ?? 0) && !leaksDraft,
        `hits=${String(r.response.hits.length)}, rawFuzzy=${String(r.rawCandidateCount)}, urls=[${r.pagefindUrls.join(",")}]`,
        r,
      );
    } else if (nc.id === "tag-only-not-in-body") {
      const r = await qFull(nc.query!);
      record(
        nc.id,
        r.response.hits.length === (nc.expectedHits ?? 0),
        `hits=${String(r.response.hits.length)}, rawFuzzy=${String(r.rawCandidateCount)}, urls=[${r.pagefindUrls.join(",")}]`,
        r,
      );
    } else if (nc.id === "retired-body-excluded") {
      const r = await qFull(nc.query!);
      const leaksRetired = r.pagefindUrls.some((u) => u.includes("kb-retired"));
      record(
        nc.id,
        r.response.hits.length === (nc.expectedHits ?? 0) && !leaksRetired,
        `hits=${String(r.response.hits.length)}, rawFuzzy=${String(r.rawCandidateCount)}, urls=[${r.pagefindUrls.join(",")}]`,
        r,
      );
    } else if (nc.id === "inflection-separate-from-literal") {
      const rLit = await qFull(nc.literalQuery!);
      const rInf = await qFull(nc.inflectedQuery!);
      aperturesPagefindRawCount = rInf.rawCandidateCount;
      const literalOk = rLit.response.hits.some(
        (h) => h.articleId === "kb-aperture" && h.accentTier === "exact",
      );
      record(
        nc.id,
        literalOk,
        `literalHits=${String(rLit.response.hits.length)}, inflectedAdapterHits=${String(rInf.response.hits.length)}, inflectedRawPf=${String(rInf.rawCandidateCount)}`,
        rInf,
      );
    }
  }

  const passedCount = checks.filter((c) => c.passed).length;
  const failedCount = checks.length - passedCount;
  return {
    strategy: input.strategy,
    expectationSetVersion: f03.expectationSetVersion,
    executedFrozenQueryIds,
    indexStats: input.fullStats,
    selectedIndexStats: input.selectedStats,
    checks,
    passedCount,
    failedCount,
    collimatedRawSubResults,
    aperturesPagefindRawCount,
  };
}
