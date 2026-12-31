import {
  getShardBucket,
  validateDiscoveryEnvelope,
  type BlockMapArticleEntry,
  type BlockMapBlock,
  type BlockMapKind,
  type ScopedAliasEntry,
  type ScopedAliasesPayload,
  type ScopedBlockMapShard,
  type StaticDiscoveryManifest,
} from "../core/index.js";

export type SearchMode = "default" | "title-only";
export type AccentTier = "exact" | "folded";
export type MatchTier =
  "exact-title" | "title-substring" | "section-heading" | "body" | "alias";

export interface SearchFilters {
  readonly tags?: readonly string[];
  readonly directories?: readonly string[];
  readonly languages?: readonly string[];
}

export interface SearchFacets {
  readonly tags: readonly string[];
  readonly directories: readonly string[];
  readonly languages: readonly string[];
}

export interface SearchHit {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly href: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly blockId: string | undefined;
  readonly blockKind: BlockMapKind | "alias";
  readonly blockOrder: number;
  readonly headingAnchor: string;
  readonly isCollapsed: boolean;
  readonly accentTier: AccentTier;
  readonly matchTier: MatchTier;
  readonly matchKind: "literal" | "alias";
  readonly matchedAlias?: string;
  readonly preview: string;
}

export interface RawCandidatePage {
  readonly url: string;
  readonly libraryId?: string;
  readonly scopeId?: string;
  readonly buildId?: string;
}

export type SearchDiscardReason =
  "stale-request" | "library-mismatch" | "build-mismatch" | "scope-mismatch";

export interface SearchResponse {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly requestId: number;
  readonly query: string;
  readonly mode: SearchMode;
  readonly hits: readonly SearchHit[];
  readonly zeroResultsAction?: "offer-clear-never-auto-widen";
  readonly discarded: boolean;
  readonly discardReason?: SearchDiscardReason;
  readonly error?: string;
  readonly latencyMs?: number;
}

export interface ExpectedSearchContext {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly latestRequestId: number;
}

const ACCENT_RANK: Readonly<Record<AccentTier, number>> = {
  exact: 0,
  folded: 1,
};

const MATCH_RANK: Readonly<Record<MatchTier, number>> = {
  "exact-title": 0,
  "title-substring": 1,
  "section-heading": 2,
  body: 3,
  alias: 4,
};

/**
 * NFC normalization + Latin lowercase fold, preserving French/Unicode diacritics.
 */
export function normalizeExact(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/**
 * NFD decomposition + combining-mark stripping + NFC + lowercase fold.
 */
export function normalizeFolded(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC")
    .toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPurelyCjk(text: string): boolean {
  return /^[\p{Script=Han}\s]+$/u.test(text);
}

function containsWholeOrCjk(haystack: string, needle: string): boolean {
  if (needle.length === 0) return false;
  if (isPurelyCjk(needle)) {
    return haystack.includes(needle);
  }
  const codePoints = [...needle];
  const firstChar = codePoints[0]!;
  const lastChar = codePoints[codePoints.length - 1]!;
  const startNeedsBoundary =
    /[\p{L}\p{N}]/u.test(firstChar) && !/\p{Script=Han}/u.test(firstChar);
  const endNeedsBoundary =
    /[\p{L}\p{N}]/u.test(lastChar) && !/\p{Script=Han}/u.test(lastChar);
  const prefix = startNeedsBoundary ? "(?<![\\p{L}\\p{N}])" : "";
  const suffix = endNeedsBoundary ? "(?![\\p{L}\\p{N}])" : "";
  const re = new RegExp(`${prefix}${escapeRegExp(needle)}${suffix}`, "u");
  return re.test(haystack);
}

export function directoryPrefixesFromPath(
  categoryPath: string,
): readonly string[] {
  if (!categoryPath) return [];
  const parts = categoryPath.split("/").filter(Boolean);
  const prefixes: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    prefixes.push(parts.slice(0, i + 1).join("/"));
  }
  return prefixes;
}

/**
 * ADR 0004 CJK query fan-out: returns the trimmed NFC query and, when Han
 * characters are present, the `Intl.Segmenter("zh", { granularity: "word" })`
 * space-joined form so Pagefind's browser parser matches segmented index tokens.
 */
export function segmentCjkQuery(rawQuery: string): readonly string[] {
  const trimmed = rawQuery.normalize("NFC").trim();
  if (!trimmed) return [];
  const forms = new Set<string>([trimmed]);
  if (/\p{Script=Han}/u.test(trimmed) && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
    const tokens = [...segmenter.segment(trimmed)]
      .map((part) => part.segment.trim())
      .filter((part) => part.length > 0);
    if (tokens.length > 1) {
      forms.add(tokens.join(" "));
    }
  }
  return [...forms];
}

function classifyLiteralMatch(
  text: string,
  queryTrimmed: string,
  kind: BlockMapKind,
): { readonly accentTier: AccentTier; readonly matchTier: MatchTier } | null {
  const exactQ = normalizeExact(queryTrimmed);
  const foldedQ = normalizeFolded(queryTrimmed);
  const exactT = normalizeExact(text);
  const foldedT = normalizeFolded(text);

  if (kind === "title") {
    if (exactT === exactQ) {
      return { accentTier: "exact", matchTier: "exact-title" };
    }
    if (exactT.includes(exactQ)) {
      return { accentTier: "exact", matchTier: "title-substring" };
    }
    if (foldedT === foldedQ) {
      return { accentTier: "folded", matchTier: "exact-title" };
    }
    if (foldedT.includes(foldedQ)) {
      return { accentTier: "folded", matchTier: "title-substring" };
    }
    return null;
  }

  const tier: MatchTier = kind === "heading" ? "section-heading" : "body";
  if (containsWholeOrCjk(exactT, exactQ)) {
    return { accentTier: "exact", matchTier: tier };
  }
  if (containsWholeOrCjk(foldedT, foldedQ)) {
    return { accentTier: "folded", matchTier: tier };
  }
  return null;
}

/**
 * Evaluates D23 filter semantics:
 * `ALL(tags) AND ANY(directoriesWithDescendants) AND ANY(languages)`.
 */
export function articleMatchesFilters(
  article: {
    readonly tags: readonly string[];
    readonly directoryPrefixes: readonly string[];
    readonly language: string;
  },
  filters?: SearchFilters,
): boolean {
  if (!filters) return true;
  if (filters.tags && filters.tags.length > 0) {
    const tagSet = new Set(article.tags);
    if (!filters.tags.every((tag) => tagSet.has(tag))) return false;
  }
  if (filters.directories && filters.directories.length > 0) {
    const dirSet = new Set(article.directoryPrefixes);
    if (!filters.directories.some((dir) => dirSet.has(dir))) return false;
  }
  if (filters.languages && filters.languages.length > 0) {
    const langSet = new Set(
      filters.languages.map((lang) => lang.toLowerCase()),
    );
    if (!langSet.has(article.language.toLowerCase())) return false;
  }
  return true;
}

export function hasActiveSearchFilters(filters?: SearchFilters): boolean {
  if (!filters) return false;
  return (
    (filters.tags?.length ?? 0) > 0 ||
    (filters.directories?.length ?? 0) > 0 ||
    (filters.languages?.length ?? 0) > 0
  );
}

/**
 * Extracts articleId from a Pagefind result URL regardless of site basePath.
 */
export function extractArticleIdFromUrl(url: string): string | undefined {
  const clean = (url.split("#")[0] ?? "").split("?")[0] ?? "";
  const match =
    /(?:^|\/)(?:a|c)\/([a-z0-9][a-z0-9_-]*)\/?(?:index\.html)?$/.exec(clean);
  return match?.[1];
}

/**
 * Converts Grove D23 filters into Pagefind 1.6.0 filter syntax.
 */
export function toPagefindFilters(
  filters?: SearchFilters,
): Record<string, { all?: string[]; any?: string[] }> | undefined {
  if (!filters) return undefined;
  const out: Record<string, { all?: string[]; any?: string[] }> = {};
  if (filters.tags && filters.tags.length > 0) {
    out["tag"] = { all: [...filters.tags] };
  }
  if (filters.directories && filters.directories.length > 0) {
    out["dir"] = { any: [...filters.directories] };
  }
  if (filters.languages && filters.languages.length > 0) {
    out["lang"] = { any: [...filters.languages] };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildBlockHref(
  article: BlockMapArticleEntry,
  block: BlockMapBlock,
): string {
  if (block.kind === "title") return article.route;
  return `${article.route}#${block.blockId}`;
}

function compareHits(a: SearchHit, b: SearchHit): number {
  const accentDiff = ACCENT_RANK[a.accentTier] - ACCENT_RANK[b.accentTier];
  if (accentDiff !== 0) return accentDiff;
  const matchDiff = MATCH_RANK[a.matchTier] - MATCH_RANK[b.matchTier];
  if (matchDiff !== 0) return matchDiff;
  if (a.articleId !== b.articleId) {
    return a.articleId < b.articleId ? -1 : 1;
  }
  return a.blockOrder - b.blockOrder;
}

function validateEnvelopeFreshness(
  envelope: {
    readonly libraryId: string;
    readonly scopeId: string;
    readonly buildId: string;
  },
  requestId: number,
  expected: ExpectedSearchContext,
): SearchDiscardReason | undefined {
  if (requestId < expected.latestRequestId) return "stale-request";
  if (envelope.libraryId !== expected.libraryId) return "library-mismatch";
  if (envelope.scopeId !== expected.scopeId) return "scope-mismatch";
  if (envelope.buildId !== expected.buildId) return "build-mismatch";
  return undefined;
}

function matchAliasAccentTier(
  entry: ScopedAliasEntry,
  exactQ: string,
  foldedQ: string,
): AccentTier | null {
  const exactAlias = normalizeExact(entry.displayAlias);
  if (exactAlias === exactQ) return "exact";
  if (normalizeFolded(entry.displayAlias) === foldedQ) return "folded";
  return null;
}

/**
 * Shared Grove search ranker enforcing docs/09 ranking, D16 accent tiers,
 * D23 filter intersection, D24 non-collapsed block hits, scoped alias lookup,
 * and strict `(libraryId, scopeId, buildId)` + `requestId` freshness checks.
 */
export function rankSearchResults(input: {
  readonly query: string;
  readonly mode: SearchMode;
  readonly filters?: SearchFilters;
  readonly candidatePages: readonly RawCandidatePage[];
  readonly envelope: {
    readonly libraryId: string;
    readonly scopeId: string;
    readonly buildId: string;
  };
  readonly articles: Readonly<Record<string, BlockMapArticleEntry>>;
  readonly aliasPayload: ScopedAliasesPayload;
  readonly requestId: number;
  readonly expectedContext: ExpectedSearchContext;
}): SearchResponse {
  const trimmed = input.query.trim();
  const discardReason = validateEnvelopeFreshness(
    input.envelope,
    input.requestId,
    input.expectedContext,
  );
  if (discardReason) {
    return {
      libraryId: input.envelope.libraryId,
      scopeId: input.envelope.scopeId,
      buildId: input.envelope.buildId,
      requestId: input.requestId,
      query: trimmed,
      mode: input.mode,
      hits: [],
      discarded: true,
      discardReason,
    };
  }

  if (trimmed.length === 0) {
    return {
      libraryId: input.envelope.libraryId,
      scopeId: input.envelope.scopeId,
      buildId: input.envelope.buildId,
      requestId: input.requestId,
      query: "",
      mode: input.mode,
      hits: [],
      zeroResultsAction: "offer-clear-never-auto-widen",
      discarded: false,
    };
  }

  // Deduplicate ALL candidate articleIds (never top-N truncated!) while rejecting mismatched tags.
  const candidateIds = new Set<string>();
  for (const page of input.candidatePages) {
    if (
      (page.libraryId !== undefined &&
        page.libraryId !== input.expectedContext.libraryId) ||
      (page.buildId !== undefined &&
        page.buildId !== input.expectedContext.buildId) ||
      (page.scopeId !== undefined &&
        page.scopeId !== input.expectedContext.scopeId)
    ) {
      continue;
    }
    const id = extractArticleIdFromUrl(page.url);
    if (id && Object.hasOwn(input.articles, id)) {
      candidateIds.add(id);
    }
  }

  const deduped = new Map<string, SearchHit>();
  const bestLiteralAccentByArticle = new Map<string, AccentTier>();

  for (const articleId of candidateIds) {
    const article = input.articles[articleId]!;
    if (!articleMatchesFilters(article, input.filters)) continue;

    for (const block of article.blocks) {
      if (input.mode === "title-only" && block.kind !== "title") continue;
      const classified = classifyLiteralMatch(block.text, trimmed, block.kind);
      if (!classified) continue;

      const key = `${article.articleId}::${block.blockId}`;
      const existing = deduped.get(key);
      const hit: SearchHit = {
        articleId: article.articleId,
        title: article.title,
        route: article.route,
        href: buildBlockHref(article, block),
        language: article.language,
        categoryPath: article.categoryPath,
        directoryPrefixes: article.directoryPrefixes,
        blockId: block.blockId,
        blockKind: block.kind,
        blockOrder: block.order,
        headingAnchor: block.headingAnchor,
        isCollapsed: block.isCollapsed,
        accentTier: classified.accentTier,
        matchTier: classified.matchTier,
        matchKind: "literal",
        preview: block.text,
      };
      if (!existing || compareHits(hit, existing) < 0) {
        deduped.set(key, hit);
      }

      const prevBest = bestLiteralAccentByArticle.get(article.articleId);
      if (
        prevBest === undefined ||
        ACCENT_RANK[classified.accentTier] < ACCENT_RANK[prevBest]
      ) {
        bestLiteralAccentByArticle.set(
          article.articleId,
          classified.accentTier,
        );
      }
    }
  }

  // Scoped alias lookup: default mode ONLY, full trimmed query, filters first,
  // max 1 per article version, suppressed if equal-or-better literal hit exists.
  if (
    input.mode === "default" &&
    input.aliasPayload.libraryId === input.expectedContext.libraryId &&
    input.aliasPayload.scopeId === input.expectedContext.scopeId &&
    input.aliasPayload.buildId === input.expectedContext.buildId
  ) {
    const exactQ = normalizeExact(trimmed);
    const foldedQ = normalizeFolded(trimmed);
    const bestAliasByArticle = new Map<string, SearchHit>();

    for (const entry of input.aliasPayload.entries) {
      // Require article entry from scoped block-map shard so membership + tags are exact.
      const articleRecord = Object.hasOwn(input.articles, entry.articleId)
        ? input.articles[entry.articleId]
        : undefined;
      if (!articleRecord) continue;

      const accentTier = matchAliasAccentTier(entry, exactQ, foldedQ);
      if (accentTier === null) continue;

      const directoryPrefixes =
        articleRecord.directoryPrefixes.length > 0
          ? articleRecord.directoryPrefixes
          : directoryPrefixesFromPath(entry.categoryPath);
      if (
        !articleMatchesFilters(
          {
            tags: articleRecord.tags,
            directoryPrefixes,
            language: entry.language,
          },
          input.filters,
        )
      ) {
        continue;
      }

      const bestLiteral = bestLiteralAccentByArticle.get(entry.articleId);
      if (
        bestLiteral !== undefined &&
        ACCENT_RANK[bestLiteral] <= ACCENT_RANK[accentTier]
      ) {
        continue;
      }

      const candidateHit: SearchHit = {
        articleId: entry.articleId,
        title: entry.title,
        route: entry.route,
        href: entry.route,
        language: entry.language,
        categoryPath: entry.categoryPath,
        directoryPrefixes,
        blockId: undefined,
        blockKind: "alias",
        blockOrder: -1,
        headingAnchor: "top",
        isCollapsed: false,
        accentTier,
        matchTier: "alias",
        matchKind: "alias",
        matchedAlias: entry.displayAlias,
        preview: `${entry.title} (alias: ${entry.displayAlias})`,
      };

      const prevAlias = bestAliasByArticle.get(entry.articleId);
      if (!prevAlias || compareHits(candidateHit, prevAlias) < 0) {
        bestAliasByArticle.set(entry.articleId, candidateHit);
      }
    }

    for (const aliasHit of bestAliasByArticle.values()) {
      deduped.set(`${aliasHit.articleId}::__alias__`, aliasHit);
    }
  }

  const hits = [...deduped.values()].sort(compareHits);
  if (hits.length === 0) {
    return {
      libraryId: input.envelope.libraryId,
      scopeId: input.envelope.scopeId,
      buildId: input.envelope.buildId,
      requestId: input.requestId,
      query: trimmed,
      mode: input.mode,
      hits: [],
      zeroResultsAction: "offer-clear-never-auto-widen",
      discarded: false,
    };
  }
  return {
    libraryId: input.envelope.libraryId,
    scopeId: input.envelope.scopeId,
    buildId: input.envelope.buildId,
    requestId: input.requestId,
    query: trimmed,
    mode: input.mode,
    hits,
    discarded: false,
  };
}

interface PagefindBrowserResultData {
  readonly url: string;
  readonly meta?: Readonly<Record<string, string>>;
}

interface PagefindBrowserSearchResult {
  readonly id: string;
  readonly data: () => Promise<PagefindBrowserResultData>;
}

interface PagefindBrowserSearchResponse {
  readonly results: readonly PagefindBrowserSearchResult[];
}

interface PagefindBrowserModule {
  readonly init: () => Promise<void>;
  readonly search: (
    query: string,
    options?: {
      readonly filters?: Record<string, { all?: string[]; any?: string[] }>;
    },
  ) => Promise<PagefindBrowserSearchResponse>;
}

export interface StaticSearchClientOptions {
  readonly manifestUrl: string;
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly fetchImpl?: typeof fetch;
  readonly importPagefind?: (url: string) => Promise<PagefindBrowserModule>;
}

export interface StaticSearchClient {
  search(input: {
    readonly query: string;
    readonly mode: SearchMode;
    readonly filters?: SearchFilters;
    readonly requestId: number;
    readonly getLatestRequestId: () => number;
    readonly signal?: AbortSignal;
  }): Promise<SearchResponse>;
  invalidate(): void;
}

function generationKey(ctx: {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
}): string {
  return `${ctx.libraryId}::${ctx.scopeId}::${ctx.buildId}`;
}

function defaultImportPagefind(url: string): Promise<PagefindBrowserModule> {
  // Prevent static bundlers from attempting to inline runtime _grove/pagefind/pagefind.js
  // without relying on `new Function` (incompatible with strict CSP without 'unsafe-eval').
  return import(/* @vite-ignore */ url) as Promise<PagefindBrowserModule>;
}

/**
 * Browser-safe static search client backed by unified `forceLanguage: "zh"`
 * Pagefind 1.6.0, generation-keyed `_grove/block-map/{xx}.json` shards, and
 * scoped `_grove/aliases.{hash}.json`.
 */
export function createStaticSearchClient(
  options: StaticSearchClientOptions,
): StaticSearchClient {
  const fetcher = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const loader = options.importPagefind ?? defaultImportPagefind;
  const expectedEnvelope = {
    libraryId: options.libraryId,
    scopeId: options.scopeId,
    buildId: options.buildId,
  };
  const gen = generationKey(expectedEnvelope);

  let cachedGen = gen;
  let manifestPromise: Promise<StaticDiscoveryManifest> | null = null;
  let aliasesPromise: Promise<ScopedAliasesPayload> | null = null;
  let pagefindPromise: Promise<PagefindBrowserModule> | null = null;
  const shardPromises = new Map<string, Promise<ScopedBlockMapShard>>();

  const invalidate = (): void => {
    manifestPromise = null;
    aliasesPromise = null;
    pagefindPromise = null;
    shardPromises.clear();
  };

  const ensureGeneration = (): void => {
    if (cachedGen !== gen) {
      invalidate();
      cachedGen = gen;
    }
  };

  const makeDiscarded = (
    requestId: number,
    query: string,
    mode: SearchMode,
    reason: SearchDiscardReason,
    gotEnvelope?: {
      readonly libraryId: string;
      readonly scopeId: string;
      readonly buildId: string;
    },
  ): SearchResponse => ({
    libraryId: gotEnvelope?.libraryId ?? options.libraryId,
    scopeId: gotEnvelope?.scopeId ?? options.scopeId,
    buildId: gotEnvelope?.buildId ?? options.buildId,
    requestId,
    query: query.trim(),
    mode,
    hits: [],
    discarded: true,
    discardReason: reason,
  });

  const makeError = (
    requestId: number,
    query: string,
    mode: SearchMode,
    message: string,
  ): SearchResponse => ({
    libraryId: options.libraryId,
    scopeId: options.scopeId,
    buildId: options.buildId,
    requestId,
    query: query.trim(),
    mode,
    hits: [],
    discarded: false,
    error: message,
  });

  const ensureManifest = async (): Promise<StaticDiscoveryManifest> => {
    if (!manifestPromise) {
      manifestPromise = (async () => {
        const res = await fetcher(options.manifestUrl, {
          credentials: "omit",
        });
        if (!res.ok) {
          throw new Error(`Discovery manifest HTTP ${String(res.status)}`);
        }
        const parsed: unknown = await res.json();
        if (!validateDiscoveryEnvelope(parsed, expectedEnvelope)) {
          throw new Error("MANIFEST_ENVELOPE_MISMATCH");
        }
        return parsed as StaticDiscoveryManifest;
      })().catch((err: unknown) => {
        manifestPromise = null;
        throw err;
      });
    }
    return manifestPromise;
  };

  const ensureAliases = async (
    manifest: StaticDiscoveryManifest,
  ): Promise<ScopedAliasesPayload> => {
    if (!aliasesPromise) {
      aliasesPromise = (async () => {
        const res = await fetcher(manifest.assets.aliases, {
          credentials: "omit",
        });
        if (!res.ok) {
          throw new Error(`Alias index HTTP ${String(res.status)}`);
        }
        const parsed: unknown = await res.json();
        if (!validateDiscoveryEnvelope(parsed, expectedEnvelope)) {
          throw new Error("ALIASES_ENVELOPE_MISMATCH");
        }
        return parsed as ScopedAliasesPayload;
      })().catch((err: unknown) => {
        aliasesPromise = null;
        throw err;
      });
    }
    return aliasesPromise;
  };

  const ensurePagefind = async (
    manifest: StaticDiscoveryManifest,
  ): Promise<PagefindBrowserModule> => {
    if (!pagefindPromise) {
      const prefix = manifest.assets.pagefindPrefix;
      if (!prefix) {
        throw new Error("Search index prefix missing from build manifest");
      }
      const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
      const scriptUrl = `${normalizedPrefix}pagefind.js`;
      pagefindPromise = (async () => {
        const mod = await loader(scriptUrl);
        await mod.init();
        return mod;
      })().catch((err: unknown) => {
        pagefindPromise = null;
        throw err;
      });
    }
    return pagefindPromise;
  };

  const ensureBlockMapShard = async (
    manifest: StaticDiscoveryManifest,
    bucket: string,
  ): Promise<ScopedBlockMapShard> => {
    const existing = shardPromises.get(bucket);
    if (existing) return existing;
    const prefix = manifest.assets.blockMapPrefix.endsWith("/")
      ? manifest.assets.blockMapPrefix
      : `${manifest.assets.blockMapPrefix}/`;
    const p = (async () => {
      const res = await fetcher(`${prefix}${bucket}.json`, {
        credentials: "omit",
      });
      if (!res.ok) {
        throw new Error(`Block map shard ${bucket} HTTP ${String(res.status)}`);
      }
      const parsed: unknown = await res.json();
      if (!validateDiscoveryEnvelope(parsed, expectedEnvelope)) {
        throw new Error("BLOCK_MAP_ENVELOPE_MISMATCH");
      }
      return parsed as ScopedBlockMapShard;
    })().catch((err: unknown) => {
      shardPromises.delete(bucket);
      throw err;
    });
    shardPromises.set(bucket, p);
    return p;
  };

  const search: StaticSearchClient["search"] = async (input) => {
    ensureGeneration();
    const t0 = performance.now();
    const trimmed = input.query.trim();

    if (input.requestId < input.getLatestRequestId()) {
      return makeDiscarded(
        input.requestId,
        trimmed,
        input.mode,
        "stale-request",
      );
    }

    if (trimmed.length === 0) {
      return {
        libraryId: options.libraryId,
        scopeId: options.scopeId,
        buildId: options.buildId,
        requestId: input.requestId,
        query: "",
        mode: input.mode,
        hits: [],
        zeroResultsAction: "offer-clear-never-auto-widen",
        discarded: false,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
      };
    }

    try {
      const manifest = await ensureManifest();
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }

      const [pf, aliases] = await Promise.all([
        ensurePagefind(manifest),
        ensureAliases(manifest),
      ]);
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }

      const pfFilters = toPagefindFilters(input.filters);
      const queryForms = segmentCjkQuery(trimmed);

      const candidatePages: RawCandidatePage[] = [];
      const seenUrls = new Set<string>();
      const neededBuckets = new Set<string>();

      // Fan out trimmed NFC + segmented CJK queries and fetch ALL candidate URLs (no top-N cap).
      const searchResponses = await Promise.all(
        queryForms.map((qForm) =>
          pf.search(qForm, pfFilters ? { filters: pfFilters } : undefined),
        ),
      );
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }

      const allResultHandles = searchResponses.flatMap((res) => res.results);
      const allData = await Promise.all(allResultHandles.map((r) => r.data()));
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }

      for (const item of allData) {
        if (seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        const articleId =
          item.meta?.["articleId"] ?? extractArticleIdFromUrl(item.url);
        if (!articleId) continue;
        const bucket = getShardBucket(articleId);
        if (manifest.assets.blockMapBuckets.includes(bucket)) {
          neededBuckets.add(bucket);
        }
        candidatePages.push({
          url: item.url,
          libraryId: options.libraryId,
          scopeId: options.scopeId,
          buildId: options.buildId,
        });
      }

      // Include shards for any matching default-mode alias so tags & membership are verified.
      if (input.mode === "default") {
        const exactQ = normalizeExact(trimmed);
        const foldedQ = normalizeFolded(trimmed);
        for (const entry of aliases.entries) {
          if (matchAliasAccentTier(entry, exactQ, foldedQ) === null) continue;
          const bucket = getShardBucket(entry.articleId);
          if (manifest.assets.blockMapBuckets.includes(bucket)) {
            neededBuckets.add(bucket);
          }
        }
      }

      const loadedArticles: Record<string, BlockMapArticleEntry> = {};
      const shards = await Promise.all(
        [...neededBuckets].map((b) => ensureBlockMapShard(manifest, b)),
      );
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }

      for (const shard of shards) {
        Object.assign(loadedArticles, shard.entries);
      }

      const ranked = rankSearchResults({
        query: trimmed,
        mode: input.mode,
        ...(input.filters !== undefined ? { filters: input.filters } : {}),
        candidatePages,
        envelope: expectedEnvelope,
        articles: loadedArticles,
        aliasPayload: aliases,
        requestId: input.requestId,
        expectedContext: {
          ...expectedEnvelope,
          latestRequestId: input.getLatestRequestId(),
        },
      });

      return {
        ...ranked,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
      };
    } catch (err: unknown) {
      if (input.requestId < input.getLatestRequestId()) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "stale-request",
        );
      }
      const msg = err instanceof Error ? err.message : "Search failed";
      if (
        msg === "MANIFEST_ENVELOPE_MISMATCH" ||
        msg === "ALIASES_ENVELOPE_MISMATCH" ||
        msg === "BLOCK_MAP_ENVELOPE_MISMATCH"
      ) {
        return makeDiscarded(
          input.requestId,
          trimmed,
          input.mode,
          "build-mismatch",
        );
      }
      return makeError(
        input.requestId,
        trimmed,
        input.mode,
        "Search index unavailable. Browse via the category tree or use Find in article.",
      );
    }
  };

  return { search, invalidate };
}
