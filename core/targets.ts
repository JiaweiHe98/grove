import {
  assertEntityId,
  deriveArticleRoute,
  normalizeBasePath,
  type RouteKind,
} from "./identity.js";

export interface CitationTargetInput {
  readonly articleId: string;
  readonly title: string;
  readonly basePath?: string;
  readonly kind?: RouteKind;
  readonly heading?: string;
  readonly headingFragment?: string;
  readonly verifiedFragments: readonly string[];
  readonly quote?: string;
}

export interface CitationTargetResult {
  readonly articleUrl: string;
  readonly url: string;
  readonly fragment: string | null;
  readonly fallbackKind: "exact" | "article-fallback";
  readonly fallbackLabel: string | null;
  readonly markdownCitation: string;
}

export interface SectionPreviewTarget {
  readonly articleId: string;
  readonly route: string;
  readonly fragment: string | null;
  readonly isFallback: boolean;
}

/**
 * Escapes Markdown link-label and inline bracket delimiters so generated
 * citations remain syntactically valid even when titles or quotes contain `[` or `]`.
 */
export function escapeMarkdownText(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
}

/**
 * Normalizes a citation URL path by stripping query strings, credentials,
 * private state, and temporary build-local block IDs (`blk-*`).
 */
export function stripTransientUrlParts(rawUrl: string): string {
  const withoutQuery = rawUrl.split("?")[0] ?? rawUrl;
  const hashIdx = withoutQuery.indexOf("#");
  if (hashIdx === -1) return withoutQuery;
  const base = withoutQuery.slice(0, hashIdx);
  const frag = withoutQuery.slice(hashIdx + 1);
  if (!frag || /^blk-\d+$/.test(frag)) {
    return base;
  }
  return `${base}#${frag}`;
}

/**
 * Builds canonical article/section copy URLs and escaped Markdown citations (RT-02).
 * Falls back cleanly to the article-level URL with an explicit fallback label
 * whenever a requested fragment is absent from `verifiedFragments`.
 */
export function buildCitationTarget(
  input: CitationTargetInput,
): CitationTargetResult {
  assertEntityId(input.articleId, "articleId");
  const normalizedBase = normalizeBasePath(input.basePath);
  const articleUrl = deriveArticleRoute(
    input.articleId,
    input.kind ?? "article",
    normalizedBase,
  );

  const rawFragment = input.headingFragment?.trim() ?? "";
  const hasFragmentRequest = rawFragment.length > 0;
  const isVerified =
    hasFragmentRequest &&
    !/^blk-\d+$/.test(rawFragment) &&
    input.verifiedFragments.includes(rawFragment);

  let url = articleUrl;
  let fragment: string | null = null;
  let fallbackKind: "exact" | "article-fallback" = "exact";
  let fallbackLabel: string | null = null;

  if (hasFragmentRequest) {
    if (isVerified) {
      fragment = rawFragment;
      url = `${articleUrl}#${encodeURIComponent(rawFragment)}`;
    } else {
      fallbackKind = "article-fallback";
      fallbackLabel = "Article fallback (section unavailable)";
    }
  }

  const labelBase =
    fragment !== null && input.heading && input.heading.trim().length > 0
      ? `${input.title} — ${input.heading.trim()}`
      : input.title;
  const escapedLabel = escapeMarkdownText(labelBase);
  const linkPart = `[${escapedLabel}](${stripTransientUrlParts(url)})`;

  const quoteLines =
    input.quote && input.quote.trim().length > 0
      ? input.quote
          .replaceAll("\r\n", "\n")
          .replaceAll("\r", "\n")
          .split("\n")
          .map((line) => `> ${escapeMarkdownText(line)}`)
          .join("\n")
      : "";

  const markdownCitation = quoteLines
    ? `${linkPart}\n\n${quoteLines}`
    : linkPart;

  return {
    articleUrl,
    url: stripTransientUrlParts(url),
    fragment,
    fallbackKind,
    fallbackLabel,
    markdownCitation,
  };
}

/**
 * Resolves a preview target URL while rejecting temporary block IDs and
 * labeling missing section fragments as article-level fallbacks.
 */
export function resolvePreviewTarget(input: {
  readonly articleId: string;
  readonly basePath?: string;
  readonly kind?: RouteKind;
  readonly fragment?: string;
  readonly verifiedFragments: readonly string[];
}): SectionPreviewTarget {
  const articleUrl = deriveArticleRoute(
    input.articleId,
    input.kind ?? "article",
    input.basePath,
  );
  const frag = input.fragment?.trim() ?? "";
  if (!frag) {
    return {
      articleId: input.articleId,
      route: articleUrl,
      fragment: null,
      isFallback: false,
    };
  }
  if (!/^blk-\d+$/.test(frag) && input.verifiedFragments.includes(frag)) {
    return {
      articleId: input.articleId,
      route: `${articleUrl}#${encodeURIComponent(frag)}`,
      fragment: frag,
      isFallback: false,
    };
  }
  return {
    articleId: input.articleId,
    route: articleUrl,
    fragment: null,
    isFallback: true,
  };
}
