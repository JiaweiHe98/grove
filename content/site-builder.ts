import {
  GROVE_ERROR_CODES,
  GroveError,
  TEXT_VERSION,
  canonicalJson,
  canonicalizeLanguageTag,
  computeBuildId,
  computeScopeId,
  deriveArticleRoute,
  formatCategoryLabel,
  getShardBucket,
  normalizeBasePath,
  resolveGroupEntryArticleId,
  sha256Hex,
  type ArticlePageModel,
  type AssetReference,
  type BlockMapArticleEntry,
  type BreadcrumbItem,
  type CategoryOverviewStat,
  type CategoryPageModel,
  type ChangeEventSummary,
  type HomeFeatureModel,
  type HomePageModel,
  type ListPageModel,
  type PreviewSectionExcerpt,
  type PublicationScopeMode,
  type ResolvedLinkItem,
  type ScopedAliasEntry,
  type ScopedAliasesPayload,
  type ScopedBlockMapShard,
  type ScopedPreviewRecord,
  type ScopedPreviewShard,
  type ScopedTreePayload,
  type SiteModel,
  type StaticDiscoveryManifest,
  type TreeCategoryNode,
  type TreeTopicNode,
  type TreeVersionEntry,
} from "../core/index.js";
import {
  buildAssetReference,
  computeVersionsForArticle,
  resolveRelativeContentPath,
  type LoadedKnowledgeLibrary,
  type RawArticleSource,
} from "./loader.js";
import {
  renderMarkdownDocument,
  type RenderedMarkdownResult,
} from "./markdown.js";

export const PARSER_VERSION = "1.0.0";
export const INDEX_VERSION = "1.0.0";
export const HISTORY_OMITTED_MESSAGE = "History not included in this export";

export interface BuildScopedSiteOptions {
  readonly mode?: PublicationScopeMode;
  readonly roots?: readonly string[];
  readonly memberArticleIds?: readonly string[];
  readonly basePath?: string;
  /**
   * Optional per-article sharing variants used strictly during partial exports
   * (`mode !== "full"`). Ignored in `full` mode per D26.
   */
  readonly articleOverrides?: ReadonlyMap<string, RawArticleSource>;
  /**
   * Optional predicate to omit unsafe single-article public change events in
   * partial exports (e.g. summaries mentioning out-of-scope articles per D27).
   */
  readonly omitPartialEvent?: (event: {
    readonly eventId: string;
    readonly summary: string;
    readonly subjectId: string;
  }) => boolean;
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function directoryPrefixesOf(categoryPath: string): readonly string[] {
  if (!categoryPath) return [];
  const parts = categoryPath.split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    out.push(parts.slice(0, i + 1).join("/"));
  }
  return out;
}

function selectScopeMembers(
  library: LoadedKnowledgeLibrary,
  mode: PublicationScopeMode,
  roots: readonly string[],
  explicitIds: readonly string[],
): {
  readonly members: readonly RawArticleSource[];
  readonly normalizedRoots: readonly string[];
} {
  if (mode === "full") {
    return { members: [...library.articles], normalizedRoots: [] };
  }

  if (mode === "category") {
    const cleanRoots = roots
      .map((r) =>
        r
          .trim()
          .replace(/^content\//, "")
          .replace(/^\/+|\/+$/g, ""),
      )
      .filter(Boolean);
    if (cleanRoots.length === 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_SCOPE,
        "Category scope requires at least one root category path",
        { field: "roots" },
      );
    }
    const members = library.articles.filter((article) => {
      if (article.isHomeFeature) return false;
      return cleanRoots.some(
        (root) =>
          article.categoryPath === root ||
          article.categoryPath.startsWith(`${root}/`),
      );
    });
    return {
      members,
      normalizedRoots: [...new Set(cleanRoots)].sort(compareLex),
    };
  }

  // Selected mode uses EXACT explicit articleIds only (no auto-expansion).
  const idSet = new Set(explicitIds);
  if (idSet.size === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_SCOPE,
      "Selected scope requires at least one explicit articleId",
      { field: "memberArticleIds" },
    );
  }
  const byId = new Map(library.articles.map((a) => [a.frontmatter.id, a]));
  const members: RawArticleSource[] = [];
  for (const id of [...idSet].sort(compareLex)) {
    const found = byId.get(id);
    if (!found) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_SCOPE,
        `Selected articleId '${id}' not found among published articles`,
        { field: "memberArticleIds" },
      );
    }
    members.push(found);
  }
  return { members, normalizedRoots: [...idSet].sort(compareLex) };
}

function isExternalHref(href: string): boolean {
  return (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:")
  );
}

function buildExcerpt(text: string, maxChars = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars - 1).trimEnd() + "…";
}

function buildTreeStructure(input: {
  readonly scopeArticles: readonly RawArticleSource[];
  readonly readSecondsById: ReadonlyMap<string, number>;
  readonly routeById: ReadonlyMap<string, string>;
}): {
  readonly categories: readonly TreeCategoryNode[];
  readonly categoryLabelByPath: ReadonlyMap<string, string>;
  readonly categoryIndexByPath: ReadonlyMap<string, RawArticleSource>;
  readonly topicCount: number;
  readonly versionCount: number;
  readonly randomPoolIds: readonly string[];
  readonly topicsByCategoryPath: ReadonlyMap<string, readonly TreeTopicNode[]>;
} {
  const categoryIndexByPath = new Map<string, RawArticleSource>();
  const allCategoryPaths = new Set<string>();
  const nonIndexByCategory = new Map<string, RawArticleSource[]>();

  for (const article of input.scopeArticles) {
    if (article.isHomeFeature) continue;
    if (article.isCategoryIndex) {
      categoryIndexByPath.set(article.categoryPath, article);
      for (const prefix of directoryPrefixesOf(article.categoryPath)) {
        allCategoryPaths.add(prefix);
      }
      continue;
    }
    if (article.categoryPath) {
      for (const prefix of directoryPrefixesOf(article.categoryPath)) {
        allCategoryPaths.add(prefix);
      }
    }
    const list = nonIndexByCategory.get(article.categoryPath) ?? [];
    list.push(article);
    nonIndexByCategory.set(article.categoryPath, list);
  }

  const categoryLabelByPath = new Map<string, string>();
  for (const path of allCategoryPaths) {
    const idx = categoryIndexByPath.get(path);
    categoryLabelByPath.set(
      path,
      idx ? idx.frontmatter.title : formatCategoryLabel(path),
    );
  }

  const topicsByCategoryPath = new Map<string, TreeTopicNode[]>();
  const allTopics: TreeTopicNode[] = [];
  let versionCount = 0;

  for (const [catPath, list] of nonIndexByCategory) {
    const groups = new Map<string, RawArticleSource[]>();
    for (const art of list) {
      const key = art.frontmatter.translationGroupId
        ? `tg:${art.frontmatter.translationGroupId}`
        : `id:${art.frontmatter.id}`;
      const members = groups.get(key) ?? [];
      members.push(art);
      groups.set(key, members);
    }
    const topics: TreeTopicNode[] = [];
    for (const [groupKey, members] of groups) {
      const versions: TreeVersionEntry[] = members
        .map((m) => ({
          articleId: m.frontmatter.id,
          title: m.frontmatter.title,
          language: m.frontmatter.language,
          isPrimary: m.frontmatter.translationPrimary === true,
          route: input.routeById.get(m.frontmatter.id)!,
          type: m.frontmatter.type,
          readSeconds: input.readSecondsById.get(m.frontmatter.id) ?? 0,
        }))
        .sort((a, b) => {
          const la = canonicalizeLanguageTag(a.language);
          const lb = canonicalizeLanguageTag(b.language);
          if (la !== lb) return compareLex(la, lb);
          return compareLex(a.articleId, b.articleId);
        });
      versionCount += versions.length;
      const defaultArticleId =
        resolveGroupEntryArticleId(versions) ?? versions[0]!.articleId;
      const defaultVersion =
        versions.find((v) => v.articleId === defaultArticleId) ?? versions[0]!;
      const node: TreeTopicNode = {
        groupKey,
        translationGroupId: members[0]!.frontmatter.translationGroupId ?? null,
        categoryPath: catPath,
        defaultArticleId,
        defaultTitle: defaultVersion.title,
        defaultRoute: defaultVersion.route,
        versions,
      };
      topics.push(node);
      allTopics.push(node);
    }
    topics.sort((a, b) => compareLex(a.defaultTitle, b.defaultTitle));
    topicsByCategoryPath.set(catPath, topics);
  }

  // Build recursive category tree from allCategoryPaths.
  const childPathsByParent = new Map<string, string[]>();
  for (const path of [...allCategoryPaths].sort(compareLex)) {
    const slash = path.lastIndexOf("/");
    const parent = slash === -1 ? "" : path.slice(0, slash);
    const list = childPathsByParent.get(parent) ?? [];
    list.push(path);
    childPathsByParent.set(parent, list);
  }

  const buildNode = (catPath: string): TreeCategoryNode => {
    const indexArt = categoryIndexByPath.get(catPath);
    const childPaths = childPathsByParent.get(catPath) ?? [];
    return {
      categoryPath: catPath,
      label: categoryLabelByPath.get(catPath) ?? formatCategoryLabel(catPath),
      categoryIndexId: indexArt ? indexArt.frontmatter.id : null,
      categoryRoute: indexArt
        ? (input.routeById.get(indexArt.frontmatter.id) ?? null)
        : null,
      topics: topicsByCategoryPath.get(catPath) ?? [],
      children: childPaths.map(buildNode),
    };
  };

  const categories = (childPathsByParent.get("") ?? []).map(buildNode);
  const randomPoolIds = allTopics
    .map((t) => t.defaultArticleId)
    .sort(compareLex);

  return {
    categories,
    categoryLabelByPath,
    categoryIndexByPath,
    topicCount: allTopics.length,
    versionCount,
    randomPoolIds,
    topicsByCategoryPath,
  };
}

/**
 * Builds a complete, scope-isolated static SiteModel plus external 256-bucket
 * discovery shards (`tree`, `aliases`, `previews`, `block-map`, `manifest.json`).
 */
export function buildScopedSiteModel(
  library: LoadedKnowledgeLibrary,
  options: BuildScopedSiteOptions = {},
): SiteModel {
  const mode: PublicationScopeMode = options.mode ?? "full";
  const normalizedBase = normalizeBasePath(options.basePath);
  const homeRoute = `${normalizedBase}/`;

  const { members: selectedMembers, normalizedRoots } = selectScopeMembers(
    library,
    mode,
    options.roots ?? [],
    options.memberArticleIds ?? [],
  );

  // Partial exports may substitute reviewed sharing variants for this run only (D02, D26).
  // Full builds always use published content.
  const members =
    mode !== "full" &&
    options.articleOverrides &&
    options.articleOverrides.size > 0
      ? selectedMembers.map(
          (m) => options.articleOverrides!.get(m.frontmatter.id) ?? m,
        )
      : selectedMembers;

  const memberIds = members.map((m) => m.frontmatter.id).sort(compareLex);
  const memberIdSet = new Set(memberIds);
  const memberBySourcePath = new Map(
    members.map((m) => [m.sourceRelativePath, m]),
  );
  const memberById = new Map(members.map((m) => [m.frontmatter.id, m]));
  const allBySourcePath = new Map(
    library.articles.map((m) => [m.sourceRelativePath, m]),
  );

  const routeById = new Map<string, string>();
  for (const m of members) {
    if (m.isHomeFeature) {
      routeById.set(m.frontmatter.id, homeRoute);
    } else if (m.isCategoryIndex) {
      routeById.set(
        m.frontmatter.id,
        deriveArticleRoute(m.frontmatter.id, "category", normalizedBase),
      );
    } else {
      routeById.set(
        m.frontmatter.id,
        deriveArticleRoute(m.frontmatter.id, "article", normalizedBase),
      );
    }
  }

  const scopeId = computeScopeId({
    libraryId: library.config.libraryId,
    mode,
    roots: normalizedRoots,
    memberArticleIds: memberIds,
  });

  // Render every in-scope article once via the shared unified pipeline.
  const renderedById = new Map<string, RenderedMarkdownResult>();
  const resolvedLinkIdsById = new Map<string, readonly string[]>();
  const bodyCitationTargetIdsById = new Map<string, readonly string[]>();
  const resolvedAssetsById = new Map<string, readonly AssetReference[]>();
  const assetsToCopyMap = new Map<string, AssetReference>();
  const readSecondsById = new Map<string, number>();
  const versionsById = new Map<
    string,
    { readonly contentVersion: string; readonly metaVersion: string }
  >();
  const assetVersions: Record<string, string> = {};

  for (const article of members) {
    const linkedTargetIds: string[] = [];
    const linkedAssets: AssetReference[] = [];
    const assetIdsSet = new Set<string>();

    const rendered = renderMarkdownDocument(article.bodyMarkdown, {
      title: article.frontmatter.title,
      language: article.frontmatter.language,
      sourceRelativePath: article.sourceRelativePath,
      complexFigures: article.frontmatter.complexFigures,
      readingParameters: library.config.readingParameters,
      resolveHref: (rawHref: string) => {
        if (isExternalHref(rawHref)) {
          return { href: rawHref, isExternal: true };
        }
        const [pathPart = "", fragPart] = rawHref.split("#");
        if (!pathPart) {
          return { href: rawHref, isExternal: false };
        }
        const resolvedRel = resolveRelativeContentPath(
          article.sourceRelativePath,
          pathPart,
          library.realRootDir,
        );
        const target = allBySourcePath.get(resolvedRel);
        if (!target) {
          throw new GroveError(
            GROVE_ERROR_CODES.BROKEN_LINK,
            `Broken relative link '${rawHref}' in ${article.sourceRelativePath}`,
            { field: "link" },
          );
        }
        const inScopeTarget = memberBySourcePath.get(resolvedRel);
        if (inScopeTarget) {
          linkedTargetIds.push(inScopeTarget.frontmatter.id);
          const baseHref = routeById.get(inScopeTarget.frontmatter.id)!;
          let decodedFrag: string | null = null;
          if (fragPart) {
            try {
              decodedFrag = decodeURIComponent(fragPart);
            } catch {
              decodedFrag = fragPart;
            }
          }
          return {
            href: fragPart
              ? `${baseHref}#${encodeURIComponent(fragPart)}`
              : baseHref,
            isExternal: false,
            articleId: inScopeTarget.frontmatter.id,
            fragment: decodedFrag,
          };
        }
        // Out-of-scope target in partial build: do NOT leak URL or ID.
        return { href: "#out-of-scope", isExternal: false };
      },
      resolveAsset: (rawSrc: string) => {
        if (isExternalHref(rawSrc) || rawSrc.startsWith("data:")) {
          throw new GroveError(
            GROVE_ERROR_CODES.UNSAFE_CONTENT,
            `External or data image '${rawSrc}' is forbidden in ${article.sourceRelativePath}`,
            { field: "image" },
          );
        }
        const resolvedRel = resolveRelativeContentPath(
          article.sourceRelativePath,
          rawSrc,
          library.realRootDir,
        );
        const loaded = library.assetByRelativePath.get(resolvedRel);
        if (!loaded) {
          throw new GroveError(
            GROVE_ERROR_CODES.MISSING_ASSET,
            `Missing local asset '${rawSrc}' in ${article.sourceRelativePath}`,
            { field: "image" },
          );
        }
        const ref = buildAssetReference(loaded, normalizedBase);
        if (!assetIdsSet.has(ref.assetId)) {
          assetIdsSet.add(ref.assetId);
          linkedAssets.push(ref);
          assetsToCopyMap.set(ref.sourceRelativePath, ref);
          assetVersions[ref.assetId] = ref.resourceVersion;
        }
        return {
          src: ref.url,
          ...(ref.width !== undefined ? { width: ref.width } : {}),
          ...(ref.height !== undefined ? { height: ref.height } : {}),
        };
      },
    });

    const uniqueTargetIds = [...new Set(linkedTargetIds)].sort(compareLex);
    const versions = computeVersionsForArticle({
      title: article.frontmatter.title,
      summary: article.frontmatter.summary,
      tags: article.frontmatter.tags,
      aliases: article.frontmatter.aliases,
      relations: article.frontmatter.relations,
      labels: article.frontmatter.labels,
      canonicalBodyText: rendered.canonicalBodyText,
      headings: rendered.headingVersionEntries,
      footnotes: rendered.footnoteVersionEntries,
      codeBlocks: rendered.codeBlockEntries,
      mathBlocks: rendered.mathBlockEntries,
      resolvedLinkTargetIds: uniqueTargetIds,
      resolvedAssetIds: [...assetIdsSet].sort(compareLex),
    });

    renderedById.set(article.frontmatter.id, rendered);
    resolvedLinkIdsById.set(article.frontmatter.id, uniqueTargetIds);
    if (!article.isHomeFeature && !article.isCategoryIndex) {
      bodyCitationTargetIdsById.set(article.frontmatter.id, uniqueTargetIds);
    }
    resolvedAssetsById.set(article.frontmatter.id, linkedAssets);
    readSecondsById.set(article.frontmatter.id, rendered.readSeconds);
    versionsById.set(article.frontmatter.id, versions);
  }

  const articleVersionsMap: Record<
    string,
    { readonly contentVersion: string; readonly metaVersion: string }
  > = {};
  for (const id of memberIds) {
    articleVersionsMap[id] = versionsById.get(id)!;
  }

  const layoutEntries: Record<string, string> = {};
  for (const id of memberIds) {
    layoutEntries[id] = memberById.get(id)!.sourceRelativePath;
  }
  const layoutDigest = sha256Hex(canonicalJson(layoutEntries));

  const buildId = computeBuildId({
    libraryId: library.config.libraryId,
    scopeId,
    articleVersions: articleVersionsMap,
    assetVersions,
    renderConfig: {
      readingParametersVersion: library.config.readingParameters.version,
      zhCharsPerMin: library.config.readingParameters.zhCharsPerMin,
      enWordsPerMin: library.config.readingParameters.enWordsPerMin,
      frWordsPerMin: library.config.readingParameters.frWordsPerMin,
      layoutDigest,
    },
    parserVersion: PARSER_VERSION,
    indexVersion: INDEX_VERSION,
    textVersion: TEXT_VERSION,
    mode: "static",
    basePath: normalizedBase,
  });

  // Build scoped tree & counts.
  const treeStruct = buildTreeStructure({
    scopeArticles: members,
    readSecondsById,
    routeById,
  });

  // Derive backlinks strictly from published non-index body citations in scope.
  const backlinkSourcesByTarget = new Map<string, Set<string>>();
  for (const [sourceId, targets] of bodyCitationTargetIdsById) {
    for (const targetId of targets) {
      if (targetId === sourceId) continue;
      if (!memberIdSet.has(targetId)) continue;
      const set = backlinkSourcesByTarget.get(targetId) ?? new Set<string>();
      set.add(sourceId);
      backlinkSourcesByTarget.set(targetId, set);
    }
  }

  // Filter public change events strictly to in-scope single-article objects.
  const isPartial = mode !== "full";
  const allPublicEvents: ChangeEventSummary[] = [];
  let omittedPartialEvents = false;
  for (const batch of library.changeBatches) {
    for (const ev of batch.events) {
      if (ev.visibility !== "public") continue;
      if (isPartial) {
        // In partial exports only retain events touching exclusively in-scope objects
        // and free of out-of-scope mentions (D27).
        const allInScope =
          memberIdSet.has(ev.subjectId) &&
          ev.affectedArticleIds.length > 0 &&
          ev.affectedArticleIds.every((id) => memberIdSet.has(id));
        if (
          !allInScope ||
          options.omitPartialEvent?.({
            eventId: ev.eventId,
            summary: ev.summary,
            subjectId: ev.subjectId,
          }) === true
        ) {
          omittedPartialEvents = true;
          continue;
        }
      }
      const targetArt = memberById.get(ev.subjectId);
      if (!targetArt) continue;
      allPublicEvents.push({
        eventId: ev.eventId,
        kind: ev.kind,
        time: ev.time,
        summary: ev.summary,
        promotesReaderUpdate: ev.promotesReaderUpdate === true,
        targetArticleId: targetArt.frontmatter.id,
        targetTitle: targetArt.frontmatter.title,
        targetRoute: routeById.get(targetArt.frontmatter.id)!,
        targetLanguage: targetArt.frontmatter.language,
        categoryPath: targetArt.categoryPath,
      });
    }
  }
  allPublicEvents.sort((a, b) => {
    if (a.time !== b.time) return a.time > b.time ? -1 : 1;
    return compareLex(a.eventId, b.eventId);
  });

  const historyOmittedReason =
    isPartial && (allPublicEvents.length === 0 || omittedPartialEvents)
      ? HISTORY_OMITTED_MESSAGE
      : null;

  // Build home lists (latest qualifying event per visible group).
  const groupKeyByArticleId = new Map<string, string>();
  for (const m of members) {
    groupKeyByArticleId.set(
      m.frontmatter.id,
      m.frontmatter.translationGroupId
        ? `tg:${m.frontmatter.translationGroupId}`
        : `id:${m.frontmatter.id}`,
    );
  }
  const latestPerGroup = (
    events: readonly ChangeEventSummary[],
  ): ChangeEventSummary[] => {
    const seen = new Set<string>();
    const out: ChangeEventSummary[] = [];
    for (const ev of events) {
      const target = memberById.get(ev.targetArticleId);
      if (!target || target.isHomeFeature || target.isCategoryIndex) continue;
      const gKey =
        groupKeyByArticleId.get(ev.targetArticleId) ?? ev.targetArticleId;
      if (seen.has(gKey)) continue;
      seen.add(gKey);
      out.push(ev);
    }
    return out;
  };
  const recentlyAdded = latestPerGroup(
    allPublicEvents.filter((ev) => ev.kind === "Added"),
  ).slice(0, 8);
  const recentlyUpdated = latestPerGroup(
    allPublicEvents.filter(
      (ev) => ev.kind !== "Added" && ev.promotesReaderUpdate,
    ),
  ).slice(0, 8);

  // Build breadcrumbs helper.
  const buildBreadcrumbs = (
    categoryPath: string,
    currentLabel?: string,
  ): BreadcrumbItem[] => {
    const crumbs: BreadcrumbItem[] = [
      { label: library.config.name, route: homeRoute },
    ];
    for (const prefix of directoryPrefixesOf(categoryPath)) {
      const idx = treeStruct.categoryIndexByPath.get(prefix);
      crumbs.push({
        label:
          treeStruct.categoryLabelByPath.get(prefix) ??
          formatCategoryLabel(prefix),
        route: idx ? (routeById.get(idx.frontmatter.id) ?? null) : null,
      });
    }
    if (currentLabel !== undefined) {
      crumbs.push({ label: currentLabel, route: null });
    }
    return crumbs;
  };

  // Build Home feature model (optional content/index.md).
  const homeFeatureArt = members.find((m) => m.isHomeFeature);
  const feature: HomeFeatureModel | null = homeFeatureArt
    ? {
        articleId: homeFeatureArt.frontmatter.id,
        title: homeFeatureArt.frontmatter.title,
        summary: homeFeatureArt.frontmatter.summary,
        html: renderedById.get(homeFeatureArt.frontmatter.id)!.html,
        route: homeRoute,
        readSeconds: readSecondsById.get(homeFeatureArt.frontmatter.id) ?? 0,
      }
    : null;

  const home: HomePageModel = {
    route: homeRoute,
    title: library.config.name,
    feature,
    categoryGuide: treeStruct.categories,
    recentlyAdded,
    recentlyUpdated,
    hasArticles: treeStruct.versionCount > 0,
    isEmptyLibrary: treeStruct.versionCount === 0,
    topicCount: treeStruct.topicCount,
    versionCount: treeStruct.versionCount,
    randomPoolIds: treeStruct.randomPoolIds,
    historyOmittedReason,
  };

  // Helper to resolve in-scope link items.
  const makeLinkItem = (
    target: RawArticleSource,
    rel?: {
      readonly kind: ArticlePageModel["relatedTopics"][number]["kind"];
      readonly reason?: string;
    },
  ): ResolvedLinkItem => ({
    articleId: target.frontmatter.id,
    title: target.frontmatter.title,
    language: target.frontmatter.language,
    route: routeById.get(target.frontmatter.id)!,
    categoryPath: target.categoryPath,
    summary: target.frontmatter.summary,
    readSeconds: readSecondsById.get(target.frontmatter.id) ?? 0,
    ...(rel?.kind !== undefined ? { kind: rel.kind } : {}),
    ...(rel?.reason !== undefined ? { reason: rel.reason } : {}),
  });

  // Build CategoryPageModel[] (only for categories with an in-scope index.md).
  const categories: CategoryPageModel[] = [];
  for (const m of members) {
    if (!m.isCategoryIndex) continue;
    const rendered = renderedById.get(m.frontmatter.id)!;
    const versions = versionsById.get(m.frontmatter.id)!;
    const childCategories = [...treeStruct.categoryIndexByPath.keys()]
      .filter(
        (p) =>
          p.startsWith(`${m.categoryPath}/`) &&
          !p.slice(m.categoryPath.length + 1).includes("/"),
      )
      .sort(compareLex)
      .map((p) => {
        const idx = treeStruct.categoryIndexByPath.get(p);
        return {
          categoryPath: p,
          label:
            treeStruct.categoryLabelByPath.get(p) ?? formatCategoryLabel(p),
          categoryIndexId: idx ? idx.frontmatter.id : null,
          categoryRoute: idx
            ? (routeById.get(idx.frontmatter.id) ?? null)
            : null,
          topics: treeStruct.topicsByCategoryPath.get(p) ?? [],
          children: [],
        };
      });

    categories.push({
      articleId: m.frontmatter.id,
      title: m.frontmatter.title,
      summary: m.frontmatter.summary,
      language: m.frontmatter.language,
      categoryPath: m.categoryPath,
      route: routeById.get(m.frontmatter.id)!,
      readSeconds: rendered.readSeconds,
      html: rendered.html,
      headings: rendered.headings,
      childTopics: treeStruct.topicsByCategoryPath.get(m.categoryPath) ?? [],
      childCategories,
      breadcrumbs: buildBreadcrumbs(m.categoryPath),
      contentVersion: versions.contentVersion,
      metaVersion: versions.metaVersion,
    });
  }
  categories.sort((a, b) => compareLex(a.categoryPath, b.categoryPath));

  // Index visible translation versions by groupId.
  const visibleVersionsByGroup = new Map<string, TreeVersionEntry[]>();
  for (const m of members) {
    if (m.isHomeFeature || m.isCategoryIndex) continue;
    const gid = m.frontmatter.translationGroupId;
    if (!gid) continue;
    const list = visibleVersionsByGroup.get(gid) ?? [];
    list.push({
      articleId: m.frontmatter.id,
      title: m.frontmatter.title,
      language: m.frontmatter.language,
      isPrimary: m.frontmatter.translationPrimary === true,
      route: routeById.get(m.frontmatter.id)!,
      type: m.frontmatter.type,
      readSeconds: readSecondsById.get(m.frontmatter.id) ?? 0,
    });
    visibleVersionsByGroup.set(gid, list);
  }
  for (const list of visibleVersionsByGroup.values()) {
    list.sort((a, b) => {
      const la = canonicalizeLanguageTag(a.language);
      const lb = canonicalizeLanguageTag(b.language);
      if (la !== lb) return compareLex(la, lb);
      return compareLex(a.articleId, b.articleId);
    });
  }

  // Build ArticlePageModel[] for all non-index published articles in scope.
  const articles: ArticlePageModel[] = [];
  for (const m of members) {
    if (m.isHomeFeature || m.isCategoryIndex) continue;
    const rendered = renderedById.get(m.frontmatter.id)!;
    const versions = versionsById.get(m.frontmatter.id)!;
    const catIdx = treeStruct.categoryIndexByPath.get(m.categoryPath);

    const relatedTopics: ResolvedLinkItem[] = [];
    for (const rel of m.frontmatter.relations) {
      if (rel.target === m.frontmatter.id) continue;
      const target = memberById.get(rel.target);
      if (!target || target.isHomeFeature) continue;
      relatedTopics.push(
        makeLinkItem(
          target,
          rel.reason !== undefined
            ? { kind: rel.kind, reason: rel.reason }
            : { kind: rel.kind },
        ),
      );
    }

    const backlinks: ResolvedLinkItem[] = [];
    const sourceIds = backlinkSourcesByTarget.get(m.frontmatter.id);
    if (sourceIds) {
      for (const sid of [...sourceIds].sort(compareLex)) {
        const src = memberById.get(sid);
        if (src) backlinks.push(makeLinkItem(src));
      }
    }

    const gid = m.frontmatter.translationGroupId ?? null;
    const translationVersions = gid
      ? (visibleVersionsByGroup.get(gid) ?? [])
      : [];
    const historyEntries = allPublicEvents.filter(
      (ev) => ev.targetArticleId === m.frontmatter.id,
    );

    articles.push({
      articleId: m.frontmatter.id,
      title: m.frontmatter.title,
      summary: m.frontmatter.summary,
      language: m.frontmatter.language,
      type: m.frontmatter.type,
      categoryPath: m.categoryPath,
      categoryLabel:
        treeStruct.categoryLabelByPath.get(m.categoryPath) ??
        formatCategoryLabel(m.categoryPath),
      categoryIndexId: catIdx ? catIdx.frontmatter.id : null,
      categoryRoute: catIdx
        ? (routeById.get(catIdx.frontmatter.id) ?? null)
        : null,
      route: routeById.get(m.frontmatter.id)!,
      sourceRelativePath: m.sourceRelativePath,
      tags: m.frontmatter.tags,
      labels: m.frontmatter.labels,
      readSeconds: rendered.readSeconds,
      isUncalibratedLanguage: rendered.isUncalibratedLanguage,
      html: rendered.html,
      headings: rendered.headings,
      footnotes: rendered.footnotes,
      blocks: rendered.canonicalBlocks,
      relatedTopics,
      backlinks,
      translationGroupId: gid,
      translationVersions,
      showLanguageSwitcher: translationVersions.length > 1,
      historyEntries,
      historyOmittedReason:
        isPartial && historyEntries.length === 0
          ? HISTORY_OMITTED_MESSAGE
          : null,
      sectionMappings:
        library.sectionMappingsByArticleId.get(m.frontmatter.id) ?? [],
      breadcrumbs: buildBreadcrumbs(m.categoryPath, m.frontmatter.title),
      assets: resolvedAssetsById.get(m.frontmatter.id) ?? [],
      contentVersion: versions.contentVersion,
      metaVersion: versions.metaVersion,
      textVersion: TEXT_VERSION,
    });
  }
  articles.sort((a, b) => compareLex(a.articleId, b.articleId));

  // Build built-in static list pages (NO /notes/* routes in Static Mode!).
  const categoryStats: CategoryOverviewStat[] = [];
  for (const [catPath, topics] of [
    ...treeStruct.topicsByCategoryPath.entries(),
  ].sort(([a], [b]) => compareLex(a, b))) {
    const idx = treeStruct.categoryIndexByPath.get(catPath);
    categoryStats.push({
      categoryPath: catPath,
      label:
        treeStruct.categoryLabelByPath.get(catPath) ??
        formatCategoryLabel(catPath),
      categoryRoute: idx ? (routeById.get(idx.frontmatter.id) ?? null) : null,
      topicCount: topics.length,
      versionCount: topics.reduce((sum, t) => sum + t.versions.length, 0),
    });
  }

  const catalogEntries = articles.map((a) => ({
    articleId: a.articleId,
    title: a.title,
    route: a.route,
    language: a.language,
    categoryPath: a.categoryPath,
    categoryLabel: a.categoryLabel,
    readSeconds: a.readSeconds,
    type: a.type,
    contentVersion: a.contentVersion,
    tags: a.tags,
  }));

  const lists: ListPageModel[] = [
    {
      kind: "favorites",
      title: "Favorites",
      route: `${normalizedBase}/favorites/`,
      topicCount: treeStruct.topicCount,
      versionCount: treeStruct.versionCount,
      categoryStats,
      changelogEvents: [],
      historyOmittedReason: null,
      catalogEntries,
    },
    {
      kind: "recent",
      title: "Recent",
      route: `${normalizedBase}/recent/`,
      topicCount: treeStruct.topicCount,
      versionCount: treeStruct.versionCount,
      categoryStats,
      changelogEvents: [],
      historyOmittedReason: null,
      catalogEntries,
    },
    {
      kind: "read-later",
      title: "Read Later",
      route: `${normalizedBase}/read-later/`,
      topicCount: treeStruct.topicCount,
      versionCount: treeStruct.versionCount,
      categoryStats,
      changelogEvents: [],
      historyOmittedReason: null,
      catalogEntries,
    },
    {
      kind: "changelog",
      title: "Changelog",
      route: `${normalizedBase}/changelog/`,
      topicCount: treeStruct.topicCount,
      versionCount: treeStruct.versionCount,
      categoryStats,
      changelogEvents: allPublicEvents,
      historyOmittedReason,
      catalogEntries: [],
    },
    {
      kind: "overview",
      title: "Library Overview",
      route: `${normalizedBase}/overview/`,
      topicCount: treeStruct.topicCount,
      versionCount: treeStruct.versionCount,
      categoryStats,
      changelogEvents: [],
      historyOmittedReason: null,
      catalogEntries,
    },
  ];

  // Build external sharded static discovery payloads (ADR 0003).
  const envelope = {
    schemaVersion: 1 as const,
    libraryId: library.config.libraryId,
    scopeId,
    buildId,
  };

  const treePayload: ScopedTreePayload = {
    ...envelope,
    libraryName: library.config.name,
    topicCount: treeStruct.topicCount,
    versionCount: treeStruct.versionCount,
    isEmptyLibrary: treeStruct.versionCount === 0,
    randomPoolIds: treeStruct.randomPoolIds,
    categories: treeStruct.categories,
  };

  const aliasEntries: ScopedAliasEntry[] = [];
  for (const m of members) {
    if (m.isHomeFeature) continue;
    for (const alias of m.frontmatter.aliases) {
      aliasEntries.push({
        normalizedKey: alias.trim().normalize("NFC").toLowerCase(),
        displayAlias: alias,
        articleId: m.frontmatter.id,
        title: m.frontmatter.title,
        language: m.frontmatter.language,
        categoryPath: m.categoryPath,
        route: routeById.get(m.frontmatter.id)!,
      });
    }
  }
  aliasEntries.sort((a, b) => {
    if (a.normalizedKey !== b.normalizedKey) {
      return compareLex(a.normalizedKey, b.normalizedKey);
    }
    return compareLex(a.articleId, b.articleId);
  });
  const aliasesPayload: ScopedAliasesPayload = {
    ...envelope,
    entries: aliasEntries,
  };

  const previewBuckets = new Map<string, Record<string, ScopedPreviewRecord>>();
  const blockMapBuckets = new Map<
    string,
    Record<string, BlockMapArticleEntry>
  >();

  for (const m of members) {
    if (m.isHomeFeature) continue;
    const rendered = renderedById.get(m.frontmatter.id)!;
    const versions = versionsById.get(m.frontmatter.id)!;
    const bucket = getShardBucket(m.frontmatter.id);

    const sections: PreviewSectionExcerpt[] = rendered.headings.map((h) => {
      const nextBlock = rendered.canonicalBlocks.find(
        (b) => b.headingPath?.includes(h.text) && b.kind === "paragraph",
      );
      return {
        fragment: h.anchor,
        heading: h.text,
        excerpt: buildExcerpt(nextBlock?.text ?? m.frontmatter.summary),
        blockId: h.blockId,
      };
    });

    const previewMap = previewBuckets.get(bucket) ?? {};
    previewMap[m.frontmatter.id] = {
      articleId: m.frontmatter.id,
      title: m.frontmatter.title,
      summary: m.frontmatter.summary,
      type: m.frontmatter.type,
      kind: m.isCategoryIndex ? "category" : "article",
      language: m.frontmatter.language,
      categoryPath: m.categoryPath,
      tags: m.frontmatter.tags,
      readSeconds: rendered.readSeconds,
      route: routeById.get(m.frontmatter.id)!,
      sections,
    };
    previewBuckets.set(bucket, previewMap);

    const blockMap = blockMapBuckets.get(bucket) ?? {};
    blockMap[m.frontmatter.id] = {
      articleId: m.frontmatter.id,
      title: m.frontmatter.title,
      route: routeById.get(m.frontmatter.id)!,
      language: m.frontmatter.language,
      categoryPath: m.categoryPath,
      directoryPrefixes: directoryPrefixesOf(m.categoryPath),
      tags: m.frontmatter.tags,
      contentVersion: versions.contentVersion,
      textVersion: TEXT_VERSION,
      blocks: rendered.blockMapEntries,
    };
    blockMapBuckets.set(bucket, blockMap);
  }

  const previewShards: Record<string, ScopedPreviewShard> = {};
  const previewBucketKeys = [...previewBuckets.keys()].sort(compareLex);
  for (const bucket of previewBucketKeys) {
    previewShards[bucket] = {
      ...envelope,
      bucket,
      entries: previewBuckets.get(bucket)!,
    };
  }

  const blockMapShards: Record<string, ScopedBlockMapShard> = {};
  const blockMapBucketKeys = [...blockMapBuckets.keys()].sort(compareLex);
  for (const bucket of blockMapBucketKeys) {
    blockMapShards[bucket] = {
      ...envelope,
      bucket,
      entries: blockMapBuckets.get(bucket)!,
    };
  }

  const treeHash = sha256Hex(canonicalJson(treePayload)).slice(0, 12);
  const aliasesHash = sha256Hex(canonicalJson(aliasesPayload)).slice(0, 12);
  const treeFileName = `tree.${treeHash}.json`;
  const aliasesFileName = `aliases.${aliasesHash}.json`;
  const assetPrefix = `${normalizedBase}/_grove`;

  const manifest: StaticDiscoveryManifest = {
    ...envelope,
    mode: "static",
    assets: {
      tree: `${assetPrefix}/${treeFileName}`,
      aliases: `${assetPrefix}/${aliasesFileName}`,
      previewPrefix: `${assetPrefix}/previews/`,
      previewBuckets: previewBucketKeys,
      blockMapPrefix: `${assetPrefix}/block-map/`,
      blockMapBuckets: blockMapBucketKeys,
    },
  };

  // Build D07 retired-article notices strictly in full library builds.
  const retiredNotices =
    mode === "full"
      ? (library.identities?.retiredArticles ?? [])
          .map((ret) => {
            const replacement = ret.replacementArticleId
              ? memberById.get(ret.replacementArticleId)
              : undefined;
            return {
              articleId: ret.articleId,
              formerUrl: ret.formerUrl,
              route: deriveArticleRoute(
                ret.articleId,
                "article",
                normalizedBase,
              ),
              retiredAt: ret.retiredAt,
              replacementArticleId: ret.replacementArticleId ?? null,
              replacementTitle: replacement
                ? replacement.frontmatter.title
                : null,
              replacementRoute: replacement
                ? (routeById.get(replacement.frontmatter.id) ?? null)
                : null,
              approvalBasis: ret.approvalBasis ?? null,
            };
          })
          .sort((a, b) => compareLex(a.articleId, b.articleId))
      : [];

  return {
    config: library.config,
    scope: {
      libraryId: library.config.libraryId,
      scopeId,
      mode,
      roots: normalizedRoots,
      memberArticleIds: memberIds,
      basePath: normalizedBase,
    },
    buildId,
    home,
    categories,
    articles,
    retiredNotices,
    lists,
    notFound: {
      route: `${normalizedBase}/404.html`,
      title: "Page not found",
      homeRoute,
    },
    tree: treePayload,
    aliases: aliasesPayload,
    previewShards,
    blockMapShards,
    manifest,
    treeFileName,
    aliasesFileName,
    assetsToCopy: [...assetsToCopyMap.values()].sort((a, b) =>
      compareLex(a.sourceRelativePath, b.sourceRelativePath),
    ),
  };
}
