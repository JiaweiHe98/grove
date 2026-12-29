import { compareCodeUnits, sha256Hex } from "./hash.js";
import type { ArticleType, RouteKind } from "./identity.js";
import type { BlockKind, CanonicalBlock } from "./coordinates.js";

export type PublicationScopeMode = "full" | "category" | "selected";

export interface ReadingParameters {
  readonly version: number;
  readonly zhCharsPerMin: number;
  readonly enWordsPerMin: number;
  readonly frWordsPerMin: number;
  readonly codeNonBlankLinesPerMin: number;
  readonly displayMathSeconds: number;
  readonly ordinaryFigureSeconds: number;
  readonly complexFigureSeconds: number;
}

export interface LibraryConfig {
  readonly schemaVersion: 1;
  readonly articleFormatVersion: number;
  readonly libraryId: string;
  readonly name: string;
  readonly readingParameters: ReadingParameters;
}

export interface PublicationScope {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly mode: PublicationScopeMode;
  readonly roots: readonly string[];
  readonly memberArticleIds: readonly string[];
  readonly basePath: string;
}

export interface DiscoveryEnvelope {
  readonly schemaVersion: 1;
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
}

export interface StaticDiscoveryManifest extends DiscoveryEnvelope {
  readonly mode: "static";
  readonly assets: {
    readonly tree: string;
    readonly aliases: string;
    readonly previewPrefix: string;
    readonly previewBuckets: readonly string[];
    readonly blockMapPrefix: string;
    readonly blockMapBuckets: readonly string[];
    readonly pagefindPrefix?: string;
  };
}

export type RelationKind =
  | "prerequisites"
  | "related"
  | "further-reading"
  | "applications"
  | "next-steps"
  | "see-also";

export type ContentLabel =
  | "Opinion"
  | "Hypothesis"
  | "Unverified"
  | "Controversial"
  | "Outdated"
  | "Historical";

export interface ArticleRelation {
  readonly kind: RelationKind;
  readonly target: string;
  readonly reason?: string;
}

export interface HeadingEntry {
  readonly level: number;
  readonly text: string;
  readonly anchor: string;
  readonly blockId: string;
}

export interface FootnoteEntry {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly html: string;
}

export interface SectionMappingEntry {
  readonly articleId: string;
  readonly oldFragment: string;
  readonly newFragment: string;
  readonly confirmationBasis: string;
}

export interface AssetReference {
  readonly assetId: string;
  readonly sourceRelativePath: string;
  readonly outputRelativePath: string;
  readonly url: string;
  readonly digest: string;
  readonly resourceVersion: string;
  readonly width?: number;
  readonly height?: number;
}

export interface ResolvedLinkItem {
  readonly articleId: string;
  readonly title: string;
  readonly language: string;
  readonly route: string;
  readonly categoryPath: string;
  readonly summary: string;
  readonly readSeconds: number;
  readonly kind?: RelationKind;
  readonly reason?: string;
}

export interface TreeVersionEntry {
  readonly articleId: string;
  readonly title: string;
  readonly language: string;
  readonly isPrimary: boolean;
  readonly route: string;
  readonly type: ArticleType;
  readonly readSeconds: number;
}

export interface TreeTopicNode {
  readonly groupKey: string;
  readonly translationGroupId: string | null;
  readonly categoryPath: string;
  readonly defaultArticleId: string;
  readonly defaultTitle: string;
  readonly defaultRoute: string;
  readonly versions: readonly TreeVersionEntry[];
}

export interface TreeCategoryNode {
  readonly categoryPath: string;
  readonly label: string;
  readonly categoryIndexId: string | null;
  readonly categoryRoute: string | null;
  readonly topics: readonly TreeTopicNode[];
  readonly children: readonly TreeCategoryNode[];
}

export interface ScopedTreePayload extends DiscoveryEnvelope {
  readonly libraryName: string;
  readonly topicCount: number;
  readonly versionCount: number;
  readonly isEmptyLibrary: boolean;
  readonly randomPoolIds: readonly string[];
  readonly categories: readonly TreeCategoryNode[];
}

export interface ScopedAliasEntry {
  readonly normalizedKey: string;
  readonly displayAlias: string;
  readonly articleId: string;
  readonly title: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly route: string;
}

export interface ScopedAliasesPayload extends DiscoveryEnvelope {
  readonly entries: readonly ScopedAliasEntry[];
}

export interface PreviewSectionExcerpt {
  readonly fragment: string;
  readonly heading: string;
  readonly excerpt: string;
  readonly blockId: string;
}

export interface ScopedPreviewRecord {
  readonly articleId: string;
  readonly title: string;
  readonly summary: string;
  readonly type: ArticleType;
  readonly kind: RouteKind;
  readonly language: string;
  readonly categoryPath: string;
  readonly tags: readonly string[];
  readonly readSeconds: number;
  readonly route: string;
  readonly sections: readonly PreviewSectionExcerpt[];
}

export interface ScopedPreviewShard extends DiscoveryEnvelope {
  readonly bucket: string;
  readonly entries: Readonly<Record<string, ScopedPreviewRecord>>;
}

export type BlockMapKind = BlockKind | "title";

export interface BlockMapBlock {
  readonly blockId: string;
  readonly kind: BlockMapKind;
  readonly order: number;
  readonly headingPath: readonly string[];
  readonly headingAnchor: string;
  readonly text: string;
  readonly isCollapsed: boolean;
  readonly codePointLength: number;
}

export interface BlockMapArticleEntry {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly directoryPrefixes: readonly string[];
  readonly tags: readonly string[];
  readonly contentVersion: string;
  readonly textVersion: string;
  readonly blocks: readonly BlockMapBlock[];
}

export interface ScopedBlockMapShard extends DiscoveryEnvelope {
  readonly bucket: string;
  readonly entries: Readonly<Record<string, BlockMapArticleEntry>>;
}

export interface ChangeEventSummary {
  readonly eventId: string;
  readonly kind: "Added" | "Updated" | "Corrected" | "Moved" | "Archived";
  readonly time: string;
  readonly summary: string;
  readonly promotesReaderUpdate: boolean;
  readonly targetArticleId: string;
  readonly targetTitle: string;
  readonly targetRoute: string;
  readonly targetLanguage: string;
  readonly categoryPath: string;
}

export interface HomeFeatureModel {
  readonly articleId: string;
  readonly title: string;
  readonly summary: string;
  readonly html: string;
  readonly route: string;
  readonly readSeconds: number;
}

export interface HomePageModel {
  readonly route: string;
  readonly title: string;
  readonly feature: HomeFeatureModel | null;
  readonly categoryGuide: readonly TreeCategoryNode[];
  readonly recentlyAdded: readonly ChangeEventSummary[];
  readonly recentlyUpdated: readonly ChangeEventSummary[];
  readonly hasArticles: boolean;
  readonly isEmptyLibrary: boolean;
  readonly topicCount: number;
  readonly versionCount: number;
  readonly randomPoolIds: readonly string[];
  readonly historyOmittedReason: string | null;
}

export interface CategoryPageModel {
  readonly articleId: string;
  readonly title: string;
  readonly summary: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly route: string;
  readonly readSeconds: number;
  readonly html: string;
  readonly headings: readonly HeadingEntry[];
  readonly childTopics: readonly TreeTopicNode[];
  readonly childCategories: readonly TreeCategoryNode[];
  readonly breadcrumbs: readonly BreadcrumbItem[];
  readonly contentVersion: string;
  readonly metaVersion: string;
}

export interface BreadcrumbItem {
  readonly label: string;
  readonly route: string | null;
}

export interface ArticlePageModel {
  readonly articleId: string;
  readonly title: string;
  readonly summary: string;
  readonly language: string;
  readonly type: ArticleType;
  readonly categoryPath: string;
  readonly categoryLabel: string;
  readonly categoryIndexId: string | null;
  readonly categoryRoute: string | null;
  readonly route: string;
  readonly sourceRelativePath: string;
  readonly tags: readonly string[];
  readonly labels: readonly ContentLabel[];
  readonly readSeconds: number;
  readonly isUncalibratedLanguage: boolean;
  readonly html: string;
  readonly headings: readonly HeadingEntry[];
  readonly footnotes: readonly FootnoteEntry[];
  readonly blocks: readonly CanonicalBlock[];
  readonly relatedTopics: readonly ResolvedLinkItem[];
  readonly backlinks: readonly ResolvedLinkItem[];
  readonly translationGroupId: string | null;
  readonly translationVersions: readonly TreeVersionEntry[];
  readonly showLanguageSwitcher: boolean;
  readonly historyEntries: readonly ChangeEventSummary[];
  readonly historyOmittedReason: string | null;
  readonly sectionMappings: readonly SectionMappingEntry[];
  readonly breadcrumbs: readonly BreadcrumbItem[];
  readonly assets: readonly AssetReference[];
  readonly contentVersion: string;
  readonly metaVersion: string;
  readonly textVersion: string;
}

export type BuiltInListKind =
  "favorites" | "recent" | "read-later" | "changelog" | "overview";

export interface CategoryOverviewStat {
  readonly categoryPath: string;
  readonly label: string;
  readonly categoryRoute: string | null;
  readonly topicCount: number;
  readonly versionCount: number;
}

export interface ListPageModel {
  readonly kind: BuiltInListKind;
  readonly title: string;
  readonly route: string;
  readonly topicCount: number;
  readonly versionCount: number;
  readonly categoryStats: readonly CategoryOverviewStat[];
  readonly changelogEvents: readonly ChangeEventSummary[];
  readonly historyOmittedReason: string | null;
  readonly catalogEntries: readonly {
    readonly articleId: string;
    readonly title: string;
    readonly route: string;
    readonly language: string;
    readonly categoryPath: string;
    readonly categoryLabel: string;
    readonly readSeconds: number;
    readonly type: ArticleType;
    readonly contentVersion: string;
    readonly tags: readonly string[];
  }[];
}

export interface NotFoundPageModel {
  readonly route: string;
  readonly title: string;
  readonly homeRoute: string;
}

export interface RetiredArticleNotice {
  readonly articleId: string;
  readonly formerUrl: string;
  readonly route: string;
  readonly retiredAt: string;
  readonly replacementArticleId: string | null;
  readonly replacementTitle: string | null;
  readonly replacementRoute: string | null;
  readonly approvalBasis: string | null;
}

export interface SiteModel {
  readonly config: LibraryConfig;
  readonly scope: PublicationScope;
  readonly buildId: string;
  readonly home: HomePageModel;
  readonly categories: readonly CategoryPageModel[];
  readonly articles: readonly ArticlePageModel[];
  readonly retiredNotices: readonly RetiredArticleNotice[];
  readonly lists: readonly ListPageModel[];
  readonly notFound: NotFoundPageModel;
  readonly tree: ScopedTreePayload;
  readonly aliases: ScopedAliasesPayload;
  readonly previewShards: Readonly<Record<string, ScopedPreviewShard>>;
  readonly blockMapShards: Readonly<Record<string, ScopedBlockMapShard>>;
  readonly manifest: StaticDiscoveryManifest;
  readonly treeFileName: string;
  readonly aliasesFileName: string;
  readonly assetsToCopy: readonly AssetReference[];
}

export const SHARD_BUCKET_COUNT = 256;

/**
 * Computes the deterministic ADR 0003 256-bucket SHA-256 hex prefix ("00".."ff").
 */
export function getShardBucket(articleId: string): string {
  return sha256Hex(articleId).slice(0, 2);
}

/**
 * Validates that a fetched static discovery payload matches the expected
 * library, publication scope, and build generation before rendering.
 */
export function validateDiscoveryEnvelope(
  candidate: unknown,
  expected: {
    readonly libraryId: string;
    readonly scopeId: string;
    readonly buildId: string;
  },
): candidate is DiscoveryEnvelope {
  if (typeof candidate !== "object" || candidate === null) return false;
  const rec = candidate as Record<string, unknown>;
  return (
    rec["schemaVersion"] === 1 &&
    rec["libraryId"] === expected.libraryId &&
    rec["scopeId"] === expected.scopeId &&
    rec["buildId"] === expected.buildId
  );
}

/**
 * Canonicalizes a BCP-47 language tag for deterministic comparison and ordering.
 */
export function canonicalizeLanguageTag(tag: string): string {
  return tag.trim().toLowerCase();
}

/**
 * Resolves the default visible article ID for a translation group (D18 / D20):
 * 1. Last read visible version (when supplied and present in `versions`)
 * 2. Primary version (`isPrimary === true`)
 * 3. First version by ascending canonical language tag (tie-broken by articleId)
 */
export function resolveGroupEntryArticleId(
  versions: readonly TreeVersionEntry[],
  lastReadArticleId?: string | null,
): string | null {
  if (versions.length === 0) return null;
  if (lastReadArticleId) {
    const matched = versions.find((v) => v.articleId === lastReadArticleId);
    if (matched) return matched.articleId;
  }
  const primary = versions.find((v) => v.isPrimary);
  if (primary) return primary.articleId;
  const sorted = [...versions].sort((a, b) => {
    const la = canonicalizeLanguageTag(a.language);
    const lb = canonicalizeLanguageTag(b.language);
    if (la !== lb) return compareCodeUnits(la, lb);
    return compareCodeUnits(a.articleId, b.articleId);
  });
  return sorted[0]?.articleId ?? null;
}

/**
 * Formats a compact reading-time label (e.g. "4 min read", "<1 min read").
 */
export function formatReadMinutes(readSeconds: number): string {
  if (!Number.isFinite(readSeconds) || readSeconds <= 0) return "";
  if (readSeconds < 60) return "<1 min read";
  return `${Math.ceil(readSeconds / 60)} min read`;
}

/**
 * Formats a display label for a category directory segment when no index.md exists.
 */
export function formatCategoryLabel(categoryPath: string): string {
  const segment = categoryPath.split("/").filter(Boolean).at(-1) ?? "";
  if (!segment) return "Library";
  return segment
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}
