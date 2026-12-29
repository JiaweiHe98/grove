import type {
  AliasPayload,
  BlockKind,
  BlockMapArticle,
  BlockMapPayload,
  IndexedBlock,
} from "./corpus-builder.js";

export type SearchMode = "default" | "title-only";
export type AccentTier = "exact" | "folded";
export type MatchTier =
  "exact-title" | "title-substring" | "section-heading" | "body" | "alias";

export interface SearchFilters {
  readonly tags?: readonly string[];
  readonly directories?: readonly string[];
  readonly languages?: readonly string[];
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
  readonly blockKind: BlockKind | "alias";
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
  readonly discardReason?:
    "stale-request" | "library-mismatch" | "build-mismatch" | "scope-mismatch";
}

export interface ExpectedContext {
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
 * NFC normalization + Latin lowercase fold, preserving diacritics.
 */
export function normalizeExact(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/**
 * NFC normalization + combining-mark stripping + lowercase fold.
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
  const startNeedsBoundary =
    /[\p{L}\p{N}]/u.test(needle[0]!) && !/\p{Script=Han}/u.test(needle[0]!);
  const endNeedsBoundary =
    /[\p{L}\p{N}]/u.test(needle[needle.length - 1]!) &&
    !/\p{Script=Han}/u.test(needle[needle.length - 1]!);
  const prefix = startNeedsBoundary ? "(?<![\\p{L}\\p{N}])" : "";
  const suffix = endNeedsBoundary ? "(?![\\p{L}\\p{N}])" : "";
  const re = new RegExp(`${prefix}${escapeRegExp(needle)}${suffix}`, "u");
  return re.test(haystack);
}

function classifyLiteralMatch(
  text: string,
  queryTrimmed: string,
  kind: BlockKind,
): { readonly accentTier: AccentTier; readonly matchTier: MatchTier } | null {
  const exactQ = normalizeExact(queryTrimmed);
  const foldedQ = normalizeFolded(queryTrimmed);
  const exactT = normalizeExact(text);
  const foldedT = normalizeFolded(text);

  if (kind === "title") {
    if (exactT === exactQ)
      return { accentTier: "exact", matchTier: "exact-title" };
    if (exactT.includes(exactQ)) {
      return { accentTier: "exact", matchTier: "title-substring" };
    }
    if (foldedT === foldedQ)
      return { accentTier: "folded", matchTier: "exact-title" };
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
    if (!filters.tags.every((t) => tagSet.has(t))) return false;
  }
  if (filters.directories && filters.directories.length > 0) {
    const dirSet = new Set(article.directoryPrefixes);
    if (!filters.directories.some((d) => dirSet.has(d))) return false;
  }
  if (filters.languages && filters.languages.length > 0) {
    const langSet = new Set(filters.languages.map((l) => l.toLowerCase()));
    if (!langSet.has(article.language.toLowerCase())) return false;
  }
  return true;
}

/**
 * Extracts articleId from a Pagefind result URL (stripping any strategy/basePath prefix).
 */
export function extractArticleIdFromUrl(url: string): string | undefined {
  const clean = url.split("#")[0]!.split("?")[0]!;
  const match =
    /(?:^|\/)(?:a|c)\/([a-z0-9][a-z0-9_-]*)\/?(?:index\.html)?$/.exec(clean);
  return match?.[1];
}

function buildPagefindFilterQuery(
  filters?: SearchFilters,
): Record<string, { all?: string[]; any?: string[] }> | undefined {
  if (!filters) return undefined;
  const out: Record<string, { all?: string[]; any?: string[] }> = {};
  if (filters.tags && filters.tags.length > 0) {
    out.tag = { all: [...filters.tags] };
  }
  if (filters.directories && filters.directories.length > 0) {
    out.dir = { any: [...filters.directories] };
  }
  if (filters.languages && filters.languages.length > 0) {
    out.lang = { any: [...filters.languages] };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function toPagefindFilters(
  filters?: SearchFilters,
): Record<string, { all?: string[]; any?: string[] }> | undefined {
  return buildPagefindFilterQuery(filters);
}

function buildBlockHref(article: BlockMapArticle, block: IndexedBlock): string {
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

function validateContext(
  payload: {
    readonly libraryId: string;
    readonly scopeId: string;
    readonly buildId: string;
  },
  requestId: number,
  expected: ExpectedContext,
): SearchResponse["discardReason"] | undefined {
  if (requestId < expected.latestRequestId) return "stale-request";
  if (payload.libraryId !== expected.libraryId) return "library-mismatch";
  if (payload.scopeId !== expected.scopeId) return "scope-mismatch";
  if (payload.buildId !== expected.buildId) return "build-mismatch";
  return undefined;
}

/**
 * Shared Grove search adapter used identically by Strategy A and Strategy B.
 * Evaluates ALL returned candidate pages before accent-tier reranking (no top-N truncation).
 */
export function rankSearchResults(input: {
  readonly query: string;
  readonly mode: SearchMode;
  readonly filters?: SearchFilters;
  readonly candidatePages: readonly RawCandidatePage[];
  readonly blockMap: BlockMapPayload;
  readonly aliasPayload: AliasPayload;
  readonly requestId: number;
  readonly expectedContext: ExpectedContext;
}): SearchResponse {
  const trimmed = input.query.trim();
  const discardReason = validateContext(
    input.blockMap,
    input.requestId,
    input.expectedContext,
  );
  if (discardReason) {
    return {
      libraryId: input.blockMap.libraryId,
      scopeId: input.blockMap.scopeId,
      buildId: input.blockMap.buildId,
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
      libraryId: input.blockMap.libraryId,
      scopeId: input.blockMap.scopeId,
      buildId: input.blockMap.buildId,
      requestId: input.requestId,
      query: "",
      mode: input.mode,
      hits: [],
      zeroResultsAction: "offer-clear-never-auto-widen",
      discarded: false,
    };
  }

  // Deduplicate candidate articleIds while rejecting any candidate tagged with mismatched build/library.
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
    if (id && Object.hasOwn(input.blockMap.articles, id)) {
      candidateIds.add(id);
    }
  }

  const deduped = new Map<string, SearchHit>();
  const bestLiteralAccentByArticle = new Map<string, AccentTier>();

  for (const articleId of candidateIds) {
    const article = input.blockMap.articles[articleId]!;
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

    for (const entry of input.aliasPayload.aliases) {
      if (!Object.hasOwn(input.blockMap.articles, entry.articleId)) continue;
      if (!articleMatchesFilters(entry, input.filters)) continue;

      const exactA = normalizeExact(entry.alias);
      const foldedA = normalizeFolded(entry.alias);
      let accentTier: AccentTier | null = null;
      if (exactA === exactQ) accentTier = "exact";
      else if (foldedA === foldedQ) accentTier = "folded";
      if (accentTier === null) continue;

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
        directoryPrefixes: entry.directoryPrefixes,
        blockId: undefined,
        blockKind: "alias",
        blockOrder: -1,
        headingAnchor: "top",
        isCollapsed: false,
        accentTier,
        matchTier: "alias",
        matchKind: "alias",
        matchedAlias: entry.alias,
        preview: `${entry.title} (alias: ${entry.alias})`,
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
      libraryId: input.blockMap.libraryId,
      scopeId: input.blockMap.scopeId,
      buildId: input.blockMap.buildId,
      requestId: input.requestId,
      query: trimmed,
      mode: input.mode,
      hits: [],
      zeroResultsAction: "offer-clear-never-auto-widen",
      discarded: false,
    };
  }
  return {
    libraryId: input.blockMap.libraryId,
    scopeId: input.blockMap.scopeId,
    buildId: input.blockMap.buildId,
    requestId: input.requestId,
    query: trimmed,
    mode: input.mode,
    hits,
    discarded: false,
  };
}
