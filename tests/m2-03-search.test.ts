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
import { chromium, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import type {
  BlockMapArticleEntry,
  ScopedAliasesPayload,
  ScopedBlockMapShard,
  StaticDiscoveryManifest,
} from "../core/index.js";
import { findSearchHighlightRange } from "../reader/index.js";
import {
  articleMatchesFilters,
  extractArticleIdFromUrl,
  normalizeExact,
  normalizeFolded,
  prepareArticleHtmlForPagefind,
  rankSearchResults,
  segmentCjkQuery,
  type SearchHit,
  type SearchMode,
  type SearchResponse,
} from "../search/index.js";

const LIB_ALPHA = resolve("tests/fixtures/libraries/lib-alpha");
const F03_PATH = resolve("tests/expectations/f03-search-and-navigation.json");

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

interface StaticServerHandle {
  readonly origin: string;
  readonly close: () => Promise<void>;
}

async function startMultiSiteServer(
  rootDir: string,
): Promise<StaticServerHandle> {
  const absRoot = resolve(rootDir);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    let pathname = decodeURIComponent(parsed.pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    const full = resolve(absRoot, pathname.replace(/^\/+/, ""));
    if (!full.startsWith(absRoot) || !existsSync(full)) {
      res.writeHead(404);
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
    throw new Error("Failed to bind static server");
  }
  return {
    origin: `http://127.0.0.1:${String(addr.port)}`,
    close: () =>
      new Promise<void>((resClose, rejClose) =>
        server.close((err) => (err ? rejClose(err) : resClose())),
      ),
  };
}

function resolveChromiumExecutable(): string | undefined {
  const defaultExe = chromium.executablePath();
  if (existsSync(defaultExe)) return undefined;
  const browsersDir = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (!browsersDir || !existsSync(browsersDir)) return undefined;
  const match = readdirSync(browsersDir)
    .filter((d) => d.startsWith("chromium_headless_shell-"))
    .sort()
    .at(-1);
  if (!match) return undefined;
  const candidate = join(
    browsersDir,
    match,
    "chrome-headless-shell-linux64",
    "chrome-headless-shell",
  );
  return existsSync(candidate) ? candidate : undefined;
}

function createAugmentedLibAlpha(
  destDir: string,
  options: {
    readonly includeDecoys?: boolean;
    readonly includeHanCorpus?: boolean;
    readonly addTagOnlySentinel?: boolean;
  },
): void {
  cpSync(LIB_ALPHA, destDir, { recursive: true });
  // Remove legacy stale exception warning noise is fine; keep fixture valid.
  if (options.addTagOnlySentinel) {
    const expPath = join(destDir, "content", "optics", "exposure-quick.md");
    const raw = readFileSync(expPath, "utf8");
    writeFileSync(
      expPath,
      raw.replace(
        "tags: [Photography, Optics]",
        "tags: [Photography, Optics, TagOnlySentinel]",
      ),
    );
  }
  if (options.includeDecoys) {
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
          `## Note ${num}`,
          "",
          `Cette fiche ecole ${num} sert uniquement à vérifier qu'aucune troncature top-N ne masque un résultat accentué.`,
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
        "summary: Single exact accented body hit ranked ahead of 35 decoys.",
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
        "summary: French control containing plain ou without grave accent.",
        "tags: [Stress]",
        "relations: []",
        "---",
        "",
        "# Choix ou alternative",
        "",
        "## Comparaison",
        "",
        "Cette note utilise ou seul sans accent grave pour vérifier le classement.",
        "",
      ].join("\n"),
    );
  }
  if (options.includeHanCorpus) {
    const hanDir = join(destDir, "content", "probability");
    writeFileSync(
      join(hanDir, "han-property-notes.md"),
      [
        "---",
        "id: kb-han-prop",
        "title: 概率分布与光圈大小合成笔记",
        "language: zh",
        "type: concept",
        "summary: 用于验证中文 2–4 字切片召回率的合成测试文章。",
        "tags: [Probability, Optics]",
        "relations: []",
        "---",
        "",
        "# 概率分布与光圈大小合成笔记",
        "",
        "## 联合分布",
        "",
        "研究条件概率与概率分布时，需要区分条件独立性与边缘似然更新。",
        "",
        "## 光学参数",
        "",
        "调整光圈大小与曝光补偿会同时影响景深控制、衍射光斑和边缘散射效应。",
        "",
      ].join("\n"),
    );
  }
}

function loadSiteDiscovery(siteDir: string): {
  readonly manifest: StaticDiscoveryManifest;
  readonly aliases: ScopedAliasesPayload;
  readonly articles: Record<string, BlockMapArticleEntry>;
} {
  const manifest = JSON.parse(
    readFileSync(join(siteDir, "_grove", "manifest.json"), "utf8"),
  ) as StaticDiscoveryManifest;
  const aliasFile = manifest.assets.aliases.split("/").pop()!;
  const aliases = JSON.parse(
    readFileSync(join(siteDir, "_grove", aliasFile), "utf8"),
  ) as ScopedAliasesPayload;
  const articles: Record<string, BlockMapArticleEntry> = {};
  for (const bucket of manifest.assets.blockMapBuckets) {
    const shard = JSON.parse(
      readFileSync(
        join(siteDir, "_grove", "block-map", `${bucket}.json`),
        "utf8",
      ),
    ) as ScopedBlockMapShard;
    Object.assign(articles, shard.entries);
  }
  return { manifest, aliases, articles };
}

function extractHanNgrams(text: string): Set<string> {
  const out = new Set<string>();
  const runs = text.match(/\p{Script=Han}+/gu) ?? [];
  for (const run of runs) {
    const chars = [...run];
    for (let n = 2; n <= 4; n++) {
      for (let i = 0; i <= chars.length - n; i++) {
        out.add(chars.slice(i, i + n).join(""));
      }
    }
  }
  return out;
}

function collectPublishedArticleIds(libraryDir: string): string[] {
  const ids: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) {
        const raw = readFileSync(full, "utf8");
        const idMatch = /^id:\s*(\S+)/m.exec(raw);
        const typeMatch = /^type:\s*(\S+)/m.exec(raw);
        const rel = full.slice(libraryDir.length).replaceAll("\\", "/");
        const isRootIndex = rel === "/content/index.md";
        const isCatIndex =
          typeMatch?.[1] === "index" && rel.endsWith("/index.md");
        if (idMatch?.[1] && !isRootIndex && !isCatIndex) {
          ids.push(idMatch[1]);
        }
      }
    }
  };
  walk(join(libraryDir, "content"));
  return ids.sort();
}

interface F03File {
  readonly expectationSetVersion: string;
  readonly queries: ReadonlyArray<{
    readonly id: string;
    readonly query: string;
    readonly mode?: SearchMode;
    readonly filters?: {
      readonly tags?: readonly string[];
      readonly directories?: readonly string[];
      readonly languages?: readonly string[];
    };
    readonly expectedRequiredTargets?: ReadonlyArray<{
      readonly articleId: string;
      readonly blockKind: string;
      readonly accentTier: string;
    }>;
    readonly expectedOrderedTopHits?: ReadonlyArray<{
      readonly articleId: string;
      readonly blockKind: string;
      readonly matchTier: string;
      readonly accentTier: string;
    }>;
    readonly forbiddenArticleIds?: readonly string[];
    readonly expectedMatch?: {
      readonly articleId: string;
      readonly accentTier: string;
    };
    readonly aliasMatchAllowedOn?: string;
    readonly expectedOrdering?: ReadonlyArray<{
      readonly text: string;
      readonly accentTier: string;
    }>;
    readonly defaultModeExpectedCountMin?: number;
    readonly titleOnlyExpectedCount?: number;
    readonly articleId?: string;
    readonly expectedDistinctBlockHits?: number;
    readonly expectedHitsInParagraph?: number;
    readonly expectedExpandDisclosureBeforeScroll?: boolean;
    readonly expectedArticleIds?: readonly string[];
    readonly excludedArticleIds?: readonly string[];
    readonly expectedTargets?: ReadonlyArray<{
      readonly articleId: string;
      readonly matchKind: string;
    }>;
  }>;
  readonly negativeControls: ReadonlyArray<{
    readonly id: string;
    readonly query?: string;
    readonly scope?: string;
    readonly expectedHits?: number;
    readonly literalQuery?: string;
    readonly inflectedQuery?: string;
  }>;
}

const WORK_ROOT = mkdtempSync(join(tmpdir(), "grove-m203-search-"));
let server: StaticServerHandle;
let browser: Browser;

beforeAll(async () => {
  const fullLibDir = join(WORK_ROOT, "lib-full");
  createAugmentedLibAlpha(fullLibDir, {
    includeDecoys: true,
    includeHanCorpus: true,
    addTagOnlySentinel: true,
  });

  const cleanLibDir = join(WORK_ROOT, "lib-clean");
  cpSync(LIB_ALPHA, cleanLibDir, { recursive: true });

  await buildStaticSite({
    libraryDir: fullLibDir,
    outDir: join(WORK_ROOT, "sites", "full"),
  });

  const selectedIds = collectPublishedArticleIds(LIB_ALPHA).filter(
    (id) => id !== "kb-secret-partner",
  );
  await buildStaticSite({
    libraryDir: LIB_ALPHA,
    outDir: join(WORK_ROOT, "sites", "selected"),
    mode: "selected",
    memberArticleIds: selectedIds,
  });

  await buildStaticSite({
    libraryDir: LIB_ALPHA,
    outDir: join(WORK_ROOT, "sites", "subpath"),
    basePath: "/docs/grove",
  });

  server = await startMultiSiteServer(join(WORK_ROOT, "sites"));
  const executablePath = resolveChromiumExecutable();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
  });
}, 90_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}, 30_000);

async function runPagefindCandidates(
  page: Awaited<ReturnType<Browser["newPage"]>>,
  mountPrefix: string,
  query: string,
  filters?: {
    readonly tags?: readonly string[];
    readonly directories?: readonly string[];
    readonly languages?: readonly string[];
  },
): Promise<{ readonly urls: readonly string[]; readonly latencyMs: number }> {
  const queryForms = segmentCjkQuery(query);
  const pfFilters: Record<string, { all?: string[]; any?: string[] }> = {};
  if (filters?.tags && filters.tags.length > 0) {
    pfFilters["tag"] = { all: [...filters.tags] };
  }
  if (filters?.directories && filters.directories.length > 0) {
    pfFilters["dir"] = { any: [...filters.directories] };
  }
  if (filters?.languages && filters.languages.length > 0) {
    pfFilters["lang"] = { any: [...filters.languages] };
  }
  const hasFilters = Object.keys(pfFilters).length > 0;
  return page.evaluate(
    async ({ mountPrefix, queryForms, pfFilters, hasFilters }) => {
      interface PfResult {
        data: () => Promise<{ url: string }>;
      }
      interface PfMod {
        init: () => Promise<void>;
        search: (
          q: string,
          opts?: {
            filters?: Record<string, { all?: string[]; any?: string[] }>;
          },
        ) => Promise<{ results: PfResult[] }>;
      }
      const w = window as unknown as Record<string, Promise<PfMod> | undefined>;
      const key = `__pf_${mountPrefix}`;
      if (!w[key]) {
        const loader = new Function("u", "return import(u)") as (
          u: string,
        ) => Promise<PfMod>;
        w[key] = (async () => {
          const mod = await loader(
            `${mountPrefix}/_grove/pagefind/pagefind.js`,
          );
          await mod.init();
          return mod;
        })();
      }
      const pf = await w[key]!;
      const t0 = performance.now();
      const responses = await Promise.all(
        queryForms.map((qf) =>
          pf.search(qf, hasFilters ? { filters: pfFilters } : undefined),
        ),
      );
      const allData = await Promise.all(
        responses.flatMap((r) => r.results).map((item) => item.data()),
      );
      const seen = new Set<string>();
      for (const d of allData) seen.add(d.url);
      return {
        urls: [...seen],
        latencyMs: Number((performance.now() - t0).toFixed(2)),
      };
    },
    { mountPrefix, queryForms, pfFilters, hasFilters },
  );
}

describe("M2-03 static search index, frozen F03 v1.0.1, negative controls, and Han 2–4-gram recall", () => {
  test("strips unused Pagefind UI bundles, excludes retired/out-of-scope pages, and sets pagefindPrefix under basePath", () => {
    const fullDir = join(WORK_ROOT, "sites", "full");
    const pfFiles = readdirSync(join(fullDir, "_grove", "pagefind"));
    for (const file of pfFiles) {
      expect(file.startsWith("pagefind-ui.")).toBe(false);
      expect(file.startsWith("pagefind-modular-ui.")).toBe(false);
      expect(file.startsWith("pagefind-component-ui.")).toBe(false);
      expect(file).not.toBe("pagefind-highlight.js");
    }

    const fullManifest = JSON.parse(
      readFileSync(join(fullDir, "_grove", "manifest.json"), "utf8"),
    ) as StaticDiscoveryManifest;
    expect(fullManifest.assets.pagefindPrefix).toBe("/_grove/pagefind/");

    const subManifest = JSON.parse(
      readFileSync(
        join(WORK_ROOT, "sites", "subpath", "_grove", "manifest.json"),
        "utf8",
      ),
    ) as StaticDiscoveryManifest;
    expect(subManifest.assets.pagefindPrefix).toBe(
      "/docs/grove/_grove/pagefind/",
    );

    // Retired article notice must NOT carry data-pagefind-body.
    const retiredHtml = readFileSync(
      join(fullDir, "a", "kb-retired-01", "index.html"),
      "utf8",
    );
    expect(retiredHtml).toContain('data-pagefind-ignore="true"');
    expect(retiredHtml).not.toContain("data-pagefind-body");

    // Selected scope must omit kb-secret-partner from aliases, block-map, and facets.
    const selDir = join(WORK_ROOT, "sites", "selected");
    const selData = loadSiteDiscovery(selDir);
    expect(Object.hasOwn(selData.articles, "kb-secret-partner")).toBe(false);
    expect(
      selData.aliases.entries.some((e) => e.articleId === "kb-secret-partner"),
    ).toBe(false);
    const selArticleHtml = readFileSync(
      join(selDir, "a", "kb-aperture", "index.html"),
      "utf8",
    );
    expect(selArticleHtml).not.toContain("BorealisSentinelTerm");
    expect(selArticleHtml).not.toContain("kb-secret-partner");

    // Verify prepareArticleHtmlForPagefind ignores data-grove-ignore while leaving scripts & search meta spans alone.
    const prepared = prepareArticleHtmlForPagefind(
      '<article data-pagefind-body><span class="katex-mathml" data-grove-ignore="true">x</span><script>const x="<div data-grove-ignore>";</script></article><div hidden data-grove-search-meta="true"><span data-pagefind-filter="tag:Optics"></span></div>',
    );
    expect(prepared).toContain(
      'data-grove-ignore="true" data-pagefind-ignore="true"',
    );
    expect(prepared).toContain(
      '<script>const x="<div data-grove-ignore>";</script>',
    );
    expect(prepared).toContain(
      '<span data-pagefind-filter="tag:Optics"></span>',
    );
  });

  test("executes ALL 16 frozen F03 v1.0.1 queries and 5 negative controls against real buildStaticSite output", async () => {
    const f03 = JSON.parse(readFileSync(F03_PATH, "utf8")) as F03File;
    expect(f03.expectationSetVersion).toBe("1.0.1");
    expect(f03.queries).toHaveLength(16);

    const fullData = loadSiteDiscovery(join(WORK_ROOT, "sites", "full"));
    const selData = loadSiteDiscovery(join(WORK_ROOT, "sites", "selected"));

    const page = await browser.newPage();
    try {
      await page.goto(`${server.origin}/full/`);

      const executeQuery = async (
        mountPrefix: string,
        data: ReturnType<typeof loadSiteDiscovery>,
        query: string,
        mode: SearchMode,
        filters?: {
          readonly tags?: readonly string[];
          readonly directories?: readonly string[];
          readonly languages?: readonly string[];
        },
      ): Promise<{
        readonly res: SearchResponse;
        readonly latencyMs: number;
      }> => {
        const pf = await runPagefindCandidates(
          page,
          mountPrefix,
          query,
          filters,
        );
        const res = rankSearchResults({
          query,
          mode,
          ...(filters ? { filters } : {}),
          candidatePages: pf.urls.map((url) => ({
            url,
            libraryId: data.manifest.libraryId,
            scopeId: data.manifest.scopeId,
            buildId: data.manifest.buildId,
          })),
          envelope: {
            libraryId: data.manifest.libraryId,
            scopeId: data.manifest.scopeId,
            buildId: data.manifest.buildId,
          },
          articles: data.articles,
          aliasPayload: data.aliases,
          requestId: 1,
          expectedContext: {
            libraryId: data.manifest.libraryId,
            scopeId: data.manifest.scopeId,
            buildId: data.manifest.buildId,
            latestRequestId: 1,
          },
        });
        return { res, latencyMs: pf.latencyMs };
      };

      const executedIds: string[] = [];
      const latencies: number[] = [];

      for (const q of f03.queries) {
        executedIds.push(q.id);
        const mode: SearchMode = q.mode ?? "default";
        const { res, latencyMs } = await executeQuery(
          "/full",
          fullData,
          q.query,
          mode,
          q.filters,
        );
        latencies.push(latencyMs);

        if (q.forbiddenArticleIds) {
          for (const fid of q.forbiddenArticleIds) {
            expect(res.hits.some((h) => h.articleId === fid)).toBe(false);
          }
        }
        if (q.expectedRequiredTargets) {
          for (const reqTarget of q.expectedRequiredTargets) {
            expect(
              res.hits.some(
                (h) =>
                  h.articleId === reqTarget.articleId &&
                  h.blockKind === reqTarget.blockKind &&
                  h.accentTier === reqTarget.accentTier,
              ),
              `${q.id} missing required target ${JSON.stringify(reqTarget)} in ${JSON.stringify(res.hits.map((h) => [h.articleId, h.blockKind, h.matchTier, h.accentTier]))}`,
            ).toBe(true);
          }
        }
        if (q.expectedOrderedTopHits) {
          q.expectedOrderedTopHits.forEach((expHit, idx) => {
            const actual = res.hits[idx];
            expect(
              actual &&
                actual.articleId === expHit.articleId &&
                actual.blockKind === expHit.blockKind &&
                actual.matchTier === expHit.matchTier &&
                actual.accentTier === expHit.accentTier,
              `${q.id} top hit #${String(idx)} mismatch: expected ${JSON.stringify(expHit)}, got ${JSON.stringify(actual)}`,
            ).toBe(true);
          });
        }
        if (q.expectedMatch) {
          expect(
            res.hits.some(
              (h) =>
                h.articleId === q.expectedMatch!.articleId &&
                h.accentTier === q.expectedMatch!.accentTier,
            ),
            `${q.id} missing expected match`,
          ).toBe(true);
        }
        if (q.aliasMatchAllowedOn) {
          expect(
            res.hits.some(
              (h) =>
                h.articleId === q.aliasMatchAllowedOn &&
                h.matchKind === "alias",
            ),
          ).toBe(true);
        }
        if (q.expectedOrdering) {
          const exactIdx = res.hits.findIndex(
            (h) =>
              h.accentTier === "exact" &&
              normalizeExact(h.preview).includes(
                normalizeExact(q.expectedOrdering![0]!.text),
              ),
          );
          const foldedIdx = res.hits.findIndex(
            (h) =>
              h.accentTier === "folded" &&
              normalizeExact(h.preview).includes(
                normalizeExact(q.expectedOrdering![1]!.text),
              ),
          );
          expect(exactIdx, `${q.id} exact hit missing`).toBeGreaterThanOrEqual(
            0,
          );
          expect(
            foldedIdx,
            `${q.id} folded hit missing`,
          ).toBeGreaterThanOrEqual(0);
          expect(exactIdx).toBeLessThan(foldedIdx);
          // Ensure ALL exact hits precede ALL folded hits (no 35-decoy top-N truncation!).
          const lastExact = res.hits.findLastIndex(
            (h) => h.accentTier === "exact",
          );
          const firstFolded = res.hits.findIndex(
            (h) => h.accentTier === "folded",
          );
          expect(lastExact).toBeLessThan(firstFolded);
        }
        if (q.defaultModeExpectedCountMin !== undefined) {
          expect(res.hits.length).toBeGreaterThanOrEqual(
            q.defaultModeExpectedCountMin,
          );
        }
        if (q.titleOnlyExpectedCount !== undefined) {
          const titleRes = await executeQuery(
            "/full",
            fullData,
            q.query,
            "title-only",
            q.filters,
          );
          expect(titleRes.res.hits).toHaveLength(q.titleOnlyExpectedCount);
        }
        if (q.expectedDistinctBlockHits !== undefined && q.articleId) {
          const paraHits = res.hits.filter(
            (h) =>
              h.articleId === q.articleId &&
              (h.blockKind === "paragraph" || h.blockKind === "disclosure"),
          );
          expect(paraHits.length).toBeGreaterThanOrEqual(
            q.expectedDistinctBlockHits,
          );
          expect(
            new Set(paraHits.map((h) => h.blockId)).size,
          ).toBeGreaterThanOrEqual(q.expectedDistinctBlockHits);
        }
        if (q.expectedHitsInParagraph !== undefined && q.articleId) {
          const paraIds = res.hits
            .filter(
              (h) => h.articleId === q.articleId && h.blockKind === "paragraph",
            )
            .map((h) => h.blockId);
          expect(new Set(paraIds).size).toBe(paraIds.length);
        }
        if (q.expectedExpandDisclosureBeforeScroll && q.articleId) {
          expect(
            res.hits.some(
              (h) => h.articleId === q.articleId && h.isCollapsed === true,
            ),
          ).toBe(true);
        }
        if (q.expectedArticleIds) {
          const hitIds = [
            ...new Set(res.hits.map((h: SearchHit) => h.articleId)),
          ].sort();
          expect(hitIds).toEqual([...q.expectedArticleIds].sort());
        }
        if (q.excludedArticleIds) {
          for (const eid of q.excludedArticleIds) {
            expect(res.hits.some((h) => h.articleId === eid)).toBe(false);
          }
        }
        if (q.expectedTargets) {
          for (const target of q.expectedTargets) {
            expect(
              res.hits.some(
                (h) =>
                  h.articleId === target.articleId &&
                  h.matchKind === target.matchKind,
              ),
            ).toBe(true);
          }
        }
      }

      expect(executedIds).toEqual(f03.queries.map((q) => q.id));

      // Verify 5 negative controls from F03.
      const excludedRes = await executeQuery(
        "/selected",
        selData,
        "BorealisSentinelTerm",
        "default",
      );
      expect(excludedRes.res.hits).toHaveLength(0);

      const draftRes = await executeQuery(
        "/full",
        fullData,
        "DraftOnlySentinelTerm",
        "default",
      );
      expect(draftRes.res.hits).toHaveLength(0);

      const tagOnlyRes = await executeQuery(
        "/full",
        fullData,
        "TagOnlySentinel",
        "default",
      );
      expect(tagOnlyRes.res.hits).toHaveLength(0);

      const retiredRes = await executeQuery(
        "/full",
        fullData,
        "RetiredBodySentinel",
        "default",
      );
      expect(retiredRes.res.hits).toHaveLength(0);

      const literalRes = await executeQuery(
        "/full",
        fullData,
        "aperture",
        "default",
      );
      expect(literalRes.res.hits.length).toBeGreaterThan(0);

      const sortedLat = [...latencies].sort((a, b) => a - b);
      const avg =
        latencies.reduce((s, x) => s + x, 0) / Math.max(1, latencies.length);
      console.log(
        `M2-03 F03 node-harness query latency ms: avg=${avg.toFixed(2)}, max=${(sortedLat.at(-1) ?? 0).toFixed(2)}`,
      );
    } finally {
      await page.close();
    }
  }, 60_000);

  test("ADR 0004 Han 2–4-gram property test verifies 100% literal recall under forceLanguage: zh + Intl.Segmenter fan-out", async () => {
    const fullData = loadSiteDiscovery(join(WORK_ROOT, "sites", "full"));
    const indexedArticleIds = new Set(
      Object.values(fullData.articles)
        .filter((a) => a.route.includes("/a/"))
        .map((a) => a.articleId),
    );

    const expectedByNgram = new Map<string, Set<string>>();
    for (const article of Object.values(fullData.articles)) {
      if (!indexedArticleIds.has(article.articleId)) continue;
      for (const block of article.blocks) {
        for (const gram of extractHanNgrams(block.text)) {
          const set = expectedByNgram.get(gram) ?? new Set<string>();
          set.add(article.articleId);
          expectedByNgram.set(gram, set);
        }
      }
    }

    const grams = [...expectedByNgram.keys()].sort();
    expect(grams.length).toBeGreaterThan(30);

    const page = await browser.newPage();
    const misses: Array<{
      readonly gram: string;
      readonly forms: readonly string[];
      readonly expected: readonly string[];
      readonly actual: readonly string[];
    }> = [];
    try {
      await page.goto(`${server.origin}/full/`);
      for (const gram of grams) {
        const pf = await runPagefindCandidates(page, "/full", gram);
        const res = rankSearchResults({
          query: gram,
          mode: "default",
          candidatePages: pf.urls.map((url) => ({
            url,
            libraryId: fullData.manifest.libraryId,
            scopeId: fullData.manifest.scopeId,
            buildId: fullData.manifest.buildId,
          })),
          envelope: {
            libraryId: fullData.manifest.libraryId,
            scopeId: fullData.manifest.scopeId,
            buildId: fullData.manifest.buildId,
          },
          articles: fullData.articles,
          aliasPayload: fullData.aliases,
          requestId: 1,
          expectedContext: {
            libraryId: fullData.manifest.libraryId,
            scopeId: fullData.manifest.scopeId,
            buildId: fullData.manifest.buildId,
            latestRequestId: 1,
          },
        });
        const actualIds = new Set(res.hits.map((h) => h.articleId));
        const expectedIds = [...expectedByNgram.get(gram)!].sort();
        const missing = expectedIds.filter((id) => !actualIds.has(id));
        if (missing.length > 0) {
          misses.push({
            gram,
            forms: segmentCjkQuery(gram),
            expected: expectedIds,
            actual: [...actualIds].sort(),
          });
        }
      }
    } finally {
      await page.close();
    }

    console.log(
      `M2-03 Han 2-4-gram property test: tested=${String(grams.length)}, recalled=${String(grams.length - misses.length)}, misses=${String(misses.length)}`,
    );
    if (misses.length > 0) {
      console.log(
        `M2-03 Han recall gaps (first 20): ${JSON.stringify(misses.slice(0, 20))}`,
      );
    }
    expect(
      misses,
      `ADR 0004 reconsideration trigger: ${String(misses.length)}/${String(grams.length)} Han 2-4-grams missed recall`,
    ).toEqual([]);
  }, 90_000);

  test("pure adapter guards stale requests, library/scope/build mismatches, D23 filters, NFD/NFC folding, and alias suppression", () => {
    const fullData = loadSiteDiscovery(join(WORK_ROOT, "sites", "full"));
    const env = {
      libraryId: fullData.manifest.libraryId,
      scopeId: fullData.manifest.scopeId,
      buildId: fullData.manifest.buildId,
    };

    expect(extractArticleIdFromUrl("/docs/grove/a/kb-aperture/#blk-0002")).toBe(
      "kb-aperture",
    );
    expect(normalizeExact("e\u0301cole")).toBe(normalizeExact("école"));
    expect(normalizeFolded("école")).toBe("ecole");

    expect(
      articleMatchesFilters(
        {
          tags: ["Probability", "Optics"],
          directoryPrefixes: ["probability", "probability/sub"],
          language: "en",
        },
        {
          tags: ["Probability", "Optics"],
          directories: ["probability"],
          languages: ["en", "fr"],
        },
      ),
    ).toBe(true);

    // Stale late response discarded
    const stale = rankSearchResults({
      query: "Bayes",
      mode: "default",
      candidatePages: [{ url: "/a/kb-bayes-en/" }],
      envelope: env,
      articles: fullData.articles,
      aliasPayload: fullData.aliases,
      requestId: 1,
      expectedContext: { ...env, latestRequestId: 2 },
    });
    expect(stale.discarded).toBe(true);
    expect(stale.discardReason).toBe("stale-request");
    expect(stale.hits).toHaveLength(0);

    // Wrong libraryId discarded
    const wrongLib = rankSearchResults({
      query: "Bayes",
      mode: "default",
      candidatePages: [{ url: "/a/kb-bayes-en/" }],
      envelope: { ...env, libraryId: "lib-beta" },
      articles: fullData.articles,
      aliasPayload: fullData.aliases,
      requestId: 2,
      expectedContext: { ...env, latestRequestId: 2 },
    });
    expect(wrongLib.discarded).toBe(true);
    expect(wrongLib.discardReason).toBe("library-mismatch");

    // Wrong buildId discarded
    const wrongBuild = rankSearchResults({
      query: "Bayes",
      mode: "default",
      candidatePages: [{ url: "/a/kb-bayes-en/" }],
      envelope: { ...env, buildId: "stale-build" },
      articles: fullData.articles,
      aliasPayload: fullData.aliases,
      requestId: 2,
      expectedContext: { ...env, latestRequestId: 2 },
    });
    expect(wrongBuild.discarded).toBe(true);
    expect(wrongBuild.discardReason).toBe("build-mismatch");

    // Alias suppressed in title-only mode
    const dofTitle = rankSearchResults({
      query: "DOF",
      mode: "title-only",
      candidatePages: [],
      envelope: env,
      articles: fullData.articles,
      aliasPayload: fullData.aliases,
      requestId: 3,
      expectedContext: { ...env, latestRequestId: 3 },
    });
    expect(dofTitle.hits).toHaveLength(0);
    expect(dofTitle.zeroResultsAction).toBe("offer-clear-never-auto-widen");

    // Alias suppressed when an equal-or-better literal hit exists (kb-aperture has literal "f-stop" in title)
    const fstop = rankSearchResults({
      query: "f-stop",
      mode: "default",
      candidatePages: [{ url: "/a/kb-aperture/" }],
      envelope: env,
      articles: fullData.articles,
      aliasPayload: fullData.aliases,
      requestId: 4,
      expectedContext: { ...env, latestRequestId: 4 },
    });
    expect(
      fstop.hits.some(
        (h) => h.articleId === "kb-aperture" && h.matchKind === "literal",
      ),
    ).toBe(true);
    expect(
      fstop.hits.some(
        (h) => h.articleId === "kb-aperture" && h.matchKind === "alias",
      ),
    ).toBe(false);
  });

  test("handles Unicode surrogate pairs (CJK Ext B 𠮷, math ℝ/𝕏) in search ranking and NFD combining marks in highlighting", () => {
    const unicodeEnv = {
      libraryId: "lib-alpha",
      scopeId: "scope-unicode",
      buildId: "build-unicode",
    };
    const articles: Record<string, BlockMapArticleEntry> = {
      "kb-unicode-ext": {
        articleId: "kb-unicode-ext",
        title: "Unicode Boundary Test",
        route: "/a/kb-unicode-ext/",
        language: "zh-CN",
        categoryPath: "math",
        tags: ["unicode"],
        directoryPrefixes: ["math"],
        contentVersion: `sha256:${"c".repeat(64)}`,
        textVersion: "grove-text-v1",
        blocks: [
          {
            blockId: "blk-u1",
            kind: "paragraph",
            order: 0,
            headingPath: [],
            headingAnchor: "",
            isCollapsed: false,
            codePointLength: 31,
            text: "测验 𠮷野家、ℝ 空间、以及 𝕏 变换与 cafe\u0301 笔记。",
          },
        ],
      },
    };

    const emptyAliases: ScopedAliasesPayload = {
      schemaVersion: 1,
      libraryId: unicodeEnv.libraryId,
      scopeId: unicodeEnv.scopeId,
      buildId: unicodeEnv.buildId,
      entries: [],
    };

    // Surrogate-pair CJK Ext B (𠮷) and math symbols (ℝ, 𝕏) in body blocks exercise containsWholeOrCjk.
    for (const q of ["𠮷", "𠮷野家", "ℝ", "𝕏", "𠮷野家、ℝ"]) {
      const res = rankSearchResults({
        query: q,
        mode: "default",
        candidatePages: [{ url: "/a/kb-unicode-ext/" }],
        envelope: unicodeEnv,
        articles,
        aliasPayload: emptyAliases,
        requestId: 1,
        expectedContext: { ...unicodeEnv, latestRequestId: 1 },
      });
      expect(res.hits.length).toBeGreaterThanOrEqual(1);
      expect(res.hits[0]?.articleId).toBe("kb-unicode-ext");
      expect(res.hits[0]?.blockId).toBe("blk-u1");
    }

    // NFD source text (`e` + `\u0301`) must match NFC exact query `é` and keep combining mark inside folded `<mark>`.
    const nfdText = "Un cafe\u0301 re\u0301sume\u0301 en France";
    const exactRange = findSearchHighlightRange(nfdText, "café");
    expect(exactRange).not.toBeNull();
    expect(nfdText.slice(exactRange!.start, exactRange!.end)).toBe(
      "cafe\u0301",
    );

    const foldedRange = findSearchHighlightRange(nfdText, "resume");
    expect(foldedRange).not.toBeNull();
    expect(nfdText.slice(foldedRange!.start, foldedRange!.end)).toBe(
      "re\u0301sume\u0301",
    );

    const extRange = findSearchHighlightRange("前缀 𠮷野家 后缀", "𠮷野");
    expect(extRange).not.toBeNull();
    expect("前缀 𠮷野家 后缀".slice(extRange!.start, extRange!.end)).toBe(
      "𠮷野",
    );
  });
});
