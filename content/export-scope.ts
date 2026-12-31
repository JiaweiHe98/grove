import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { inflateSync } from "node:zlib";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  computeScopeId,
  formatCategoryLabel,
  sha256Prefixed,
  type PublicationScopeMode,
} from "../core/index.js";
import {
  buildAssetReference,
  resolveRelativeContentPath,
  splitFrontmatter,
  type LoadedKnowledgeLibrary,
  type RawArticleSource,
} from "./loader.js";
import { renderMarkdownDocument } from "./markdown.js";
import { parseFrontmatter, type ApprovalVariantBinding } from "./schemas.js";

export interface ScopedDependencyLink {
  readonly fromArticleId: string;
  readonly rawHref: string;
  readonly targetArticleId: string | null;
  readonly targetRelativePath: string | null;
  readonly reason:
    "in-scope" | "out-of-scope" | "retired" | "archive-dependency" | "broken";
}

export interface ScopedDependencyAsset {
  readonly assetId: string;
  readonly sourceRelativePath: string;
  readonly digest: string;
  readonly resourceVersion: string;
  readonly referencedByArticleIds: readonly string[];
}

export interface OutOfScopeRelationDependency {
  readonly fromArticleId: string;
  readonly targetArticleId: string;
  readonly kind: string;
  readonly reason?: string;
}

export interface OutOfScopeTranslationDependency {
  readonly translationGroupId: string;
  readonly inScopeArticleId: string;
  readonly outOfScopeArticleId: string;
  readonly outOfScopeLanguage: string;
}

export interface OutOfScopeCategoryIndexDependency {
  readonly categoryPath: string;
  readonly categoryIndexId: string;
}

export interface ExplicitInclusionCandidate {
  readonly articleId: string;
  readonly reasons: readonly string[];
}

export interface LoadedSharingVariant {
  readonly articleId: string;
  readonly scopeId: string;
  readonly revision: string;
  readonly relativePath: string;
  readonly contentDigest: string;
  readonly article: RawArticleSource;
}

export interface ExportScopeAnalysis {
  readonly libraryId: string;
  readonly mode: PublicationScopeMode;
  readonly scopeId: string;
  readonly roots: readonly string[];
  readonly memberArticleIds: readonly string[];
  readonly effectiveArticles: readonly RawArticleSource[];
  readonly articleOverrides: ReadonlyMap<string, RawArticleSource>;
  readonly variantBindings: readonly ApprovalVariantBinding[];
  readonly loadedVariants: readonly LoadedSharingVariant[];
  readonly inScopeLinks: readonly ScopedDependencyLink[];
  readonly outOfScopeLinks: readonly ScopedDependencyLink[];
  readonly brokenLinks: readonly ScopedDependencyLink[];
  readonly assets: readonly ScopedDependencyAsset[];
  readonly outOfScopeRelations: readonly OutOfScopeRelationDependency[];
  readonly outOfScopeTranslations: readonly OutOfScopeTranslationDependency[];
  readonly outOfScopeCategoryIndexes: readonly OutOfScopeCategoryIndexDependency[];
  readonly explicitInclusionCandidates: readonly ExplicitInclusionCandidate[];
}

export interface OutOfScopeIdentifier {
  readonly articleId: string;
  readonly kind: "id" | "route" | "title" | "alias" | "path";
  readonly value: string;
  readonly normalized: string;
  readonly asciiWordLike: boolean;
}

export interface OutOfScopeCatalog {
  readonly excludedArticleIds: ReadonlySet<string>;
  readonly identifiers: readonly OutOfScopeIdentifier[];
}

export interface PartialLeakFinding {
  readonly location: string;
  readonly kind:
    | "out-of-scope-link"
    | "out-of-scope-mention"
    | "out-of-scope-relation-reason"
    | "rendered-out-of-scope-leak"
    | "svg-text-leak"
    | "image-metadata-leak"
    | "forbidden-artifact";
  readonly targetArticleId: string | null;
  readonly matchedIdentifier: string;
  readonly detail: string;
}

export interface AnalyzeExportScopeOptions {
  readonly mode: PublicationScopeMode;
  readonly roots?: readonly string[];
  readonly memberArticleIds?: readonly string[];
  readonly useVariants?: boolean;
  readonly variantRevisions?: Readonly<Record<string, string>>;
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function isInsideDir(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isExternalHref(href: string): boolean {
  return (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:")
  );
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

function selectExactScopeMembers(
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
        "Category export requires at least one root category path",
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
    if (members.length === 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_SCOPE,
        `Category export matched zero published articles for roots: ${cleanRoots.join(", ")}`,
        { field: "roots" },
      );
    }
    return {
      members,
      normalizedRoots: [...new Set(cleanRoots)].sort(compareLex),
    };
  }

  const idSet = new Set(explicitIds);
  if (idSet.size === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_SCOPE,
      "Selected export requires at least one explicit articleId",
      { field: "memberArticleIds" },
    );
  }
  const byId = new Map(library.articles.map((a) => [a.frontmatter.id, a]));
  const members: RawArticleSource[] = [];
  for (const id of [...idSet].sort(compareLex)) {
    assertEntityId(id, "memberArticleIds");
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

/**
 * Loads independent sharing variants from `sharing/{sourceId}/{scopeId}/{revision}/`
 * strictly for an explicit partial export scope. Full builds and full exports
 * must never call this function.
 */
export function loadSharingVariantsForScope(
  library: LoadedKnowledgeLibrary,
  scopeId: string,
  members: readonly RawArticleSource[],
  variantRevisions?: Readonly<Record<string, string>>,
): readonly LoadedSharingVariant[] {
  const sharingRoot = join(library.realRootDir, "sharing");
  if (!existsSync(sharingRoot)) return [];
  const realSharingRoot = realpathSync(sharingRoot);
  if (!isInsideDir(library.realRootDir, realSharingRoot)) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      "sharing/ directory escapes the knowledge library root",
      { field: "sharing" },
    );
  }

  const loaded: LoadedSharingVariant[] = [];

  for (const member of members) {
    const sourceId = member.frontmatter.id;
    const scopeDir = join(realSharingRoot, sourceId, scopeId);
    if (!existsSync(scopeDir) || !statSync(scopeDir).isDirectory()) {
      continue;
    }
    const realScopeDir = realpathSync(scopeDir);
    if (!isInsideDir(realSharingRoot, realScopeDir)) {
      throw new GroveError(
        GROVE_ERROR_CODES.PATH_ESCAPE,
        `Sharing variant directory for '${sourceId}' escapes sharing/`,
        { field: "sharing" },
      );
    }

    const requestedRev = variantRevisions?.[sourceId];
    let chosenRev: string;
    if (requestedRev !== undefined) {
      const revDir = join(realScopeDir, requestedRev);
      if (!existsSync(revDir) || !statSync(revDir).isDirectory()) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_VARIANT,
          `Requested sharing variant revision '${requestedRev}' not found for '${sourceId}' in scope '${scopeId}'`,
          { field: "variantRevisions" },
        );
      }
      chosenRev = requestedRev;
    } else {
      const revDirs = readdirSync(realScopeDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(compareLex);
      if (revDirs.length === 0) continue;
      chosenRev = revDirs[revDirs.length - 1]!;
    }

    const revPath = join(realScopeDir, chosenRev);
    const realRevPath = realpathSync(revPath);
    if (!isInsideDir(realSharingRoot, realRevPath)) {
      throw new GroveError(
        GROVE_ERROR_CODES.PATH_ESCAPE,
        `Sharing variant revision '${chosenRev}' for '${sourceId}' escapes sharing/`,
        { field: "sharing" },
      );
    }

    const mdFiles = readdirSync(realRevPath, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md"))
      .map((e) => e.name)
      .sort(compareLex);

    if (mdFiles.length !== 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_VARIANT,
        `Sharing variant '${sourceId}/${scopeId}/${chosenRev}' must contain exactly one Markdown file (found ${String(mdFiles.length)})`,
        { field: "sharing" },
      );
    }

    const variantFile = join(realRevPath, mdFiles[0]!);
    const realVariantFile = realpathSync(variantFile);
    if (!isInsideDir(realRevPath, realVariantFile)) {
      throw new GroveError(
        GROVE_ERROR_CODES.PATH_ESCAPE,
        `Sharing variant file for '${sourceId}' escapes its revision directory`,
        { field: "sharing" },
      );
    }

    const rawBytes = readFileSync(realVariantFile);
    const rawUtf8 = rawBytes.toString("utf8");
    const relPath = toPosix(relative(library.realRootDir, realVariantFile));
    let frontmatterData: unknown;
    let bodyMarkdown: string;
    try {
      const split = splitFrontmatter(rawUtf8, relPath);
      frontmatterData = split.data;
      bodyMarkdown = split.body;
    } catch (err) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_VARIANT,
        `Invalid YAML frontmatter in sharing variant ${relPath}`,
        { field: relPath, cause: err },
      );
    }
    const frontmatter = parseFrontmatter(frontmatterData, relPath);
    if (frontmatter.id !== sourceId) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_VARIANT,
        `Sharing variant ${relPath} declares id '${frontmatter.id}' but belongs to source '${sourceId}'`,
        { field: relPath },
      );
    }
    if (frontmatter.type !== member.frontmatter.type) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_VARIANT,
        `Sharing variant ${relPath} must preserve article type '${member.frontmatter.type}'`,
        { field: relPath },
      );
    }

    const variantArticle: RawArticleSource = {
      frontmatter,
      bodyMarkdown,
      sourceRelativePath: member.sourceRelativePath,
      categoryPath: member.categoryPath,
      isHomeFeature: member.isHomeFeature,
      isCategoryIndex: member.isCategoryIndex,
      isMediaDirectoryArticle: member.isMediaDirectoryArticle,
    };

    loaded.push({
      articleId: sourceId,
      scopeId,
      revision: chosenRev,
      relativePath: relPath,
      contentDigest: sha256Prefixed(rawBytes),
      article: variantArticle,
    });
  }

  return loaded.sort((a, b) => compareLex(a.articleId, b.articleId));
}

function readPublishedArticleDigest(
  library: LoadedKnowledgeLibrary,
  article: RawArticleSource,
): string {
  const fullPath = join(library.realRootDir, article.sourceRelativePath);
  const rawBytes = readFileSync(fullPath);
  return sha256Prefixed(rawBytes);
}

/**
 * Resolves exact export scope membership, optional partial-scope sharing variants,
 * and enumerates all local dependencies without ever auto-expanding scope.
 */
export function analyzeExportScope(
  library: LoadedKnowledgeLibrary,
  options: AnalyzeExportScopeOptions,
): ExportScopeAnalysis {
  const { members, normalizedRoots } = selectExactScopeMembers(
    library,
    options.mode,
    options.roots ?? [],
    options.memberArticleIds ?? [],
  );

  const memberIds = members.map((m) => m.frontmatter.id).sort(compareLex);
  const memberIdSet = new Set(memberIds);

  const scopeId = computeScopeId({
    libraryId: library.config.libraryId,
    mode: options.mode,
    roots: normalizedRoots,
    memberArticleIds: memberIds,
  });

  // Full mode NEVER uses sharing variants (D26).
  const loadedVariants =
    options.mode !== "full" && options.useVariants !== false
      ? loadSharingVariantsForScope(
          library,
          scopeId,
          members,
          options.variantRevisions,
        )
      : [];

  const variantById = new Map(loadedVariants.map((v) => [v.articleId, v]));
  const articleOverrides = new Map<string, RawArticleSource>();
  const effectiveArticles: RawArticleSource[] = [];
  const variantBindings: ApprovalVariantBinding[] = [];

  for (const member of members) {
    const id = member.frontmatter.id;
    const variant = variantById.get(id);
    if (variant) {
      articleOverrides.set(id, variant.article);
      effectiveArticles.push(variant.article);
      variantBindings.push({
        articleId: id,
        sourceKind: "variant",
        variantRevision: variant.revision,
        contentDigest: variant.contentDigest,
      });
    } else {
      effectiveArticles.push(member);
      variantBindings.push({
        articleId: id,
        sourceKind: "published",
        contentDigest: readPublishedArticleDigest(library, member),
      });
    }
  }
  variantBindings.sort((a, b) => compareLex(a.articleId, b.articleId));

  const allArticleByRelPath = new Map(
    library.articles.map((a) => [a.sourceRelativePath, a]),
  );
  const retiredIds = new Set(
    (library.identities?.retiredArticles ?? []).map((r) => r.articleId),
  );

  const inScopeLinks: ScopedDependencyLink[] = [];
  const outOfScopeLinks: ScopedDependencyLink[] = [];
  const brokenLinks: ScopedDependencyLink[] = [];
  const assetRefsByPath = new Map<
    string,
    {
      assetId: string;
      sourceRelativePath: string;
      digest: string;
      resourceVersion: string;
      referencedBy: Set<string>;
    }
  >();

  const outOfScopeRelations: OutOfScopeRelationDependency[] = [];
  const outOfScopeTranslations: OutOfScopeTranslationDependency[] = [];
  const outOfScopeCategoryIndexes: OutOfScopeCategoryIndexDependency[] = [];
  const inclusionReasonsById = new Map<string, Set<string>>();

  const addInclusionReason = (articleId: string, reason: string): void => {
    if (memberIdSet.has(articleId)) return;
    const set = inclusionReasonsById.get(articleId) ?? new Set<string>();
    set.add(reason);
    inclusionReasonsById.set(articleId, set);
  };

  for (const article of effectiveArticles) {
    const artId = article.frontmatter.id;

    // Collect Markdown body links and asset references using the shared parser.
    renderMarkdownDocument(article.bodyMarkdown, {
      title: article.frontmatter.title,
      sourceRelativePath: article.sourceRelativePath,
      language: article.frontmatter.language,
      readingParameters: library.config.readingParameters,
      complexFigures: article.frontmatter.complexFigures,
      resolveHref: (rawHref: string) => {
        if (isExternalHref(rawHref)) {
          return { href: rawHref, isExternal: true };
        }
        if (rawHref.startsWith("#")) {
          return { href: rawHref, isExternal: false };
        }
        const [pathPart] = rawHref.split("#");
        const cleanPath = pathPart ?? "";
        if (!cleanPath) return { href: rawHref, isExternal: false };

        let resolvedRel: string;
        try {
          resolvedRel = resolveRelativeContentPath(
            article.sourceRelativePath,
            cleanPath,
            library.realRootDir,
          );
        } catch {
          brokenLinks.push({
            fromArticleId: artId,
            rawHref,
            targetArticleId: null,
            targetRelativePath: null,
            reason: "broken",
          });
          return { href: "#broken", isExternal: false };
        }

        if (
          resolvedRel.startsWith("archive/") ||
          resolvedRel.startsWith("drafts/") ||
          resolvedRel.startsWith("drop-off/")
        ) {
          brokenLinks.push({
            fromArticleId: artId,
            rawHref,
            targetArticleId: null,
            targetRelativePath: resolvedRel,
            reason: "archive-dependency",
          });
          return { href: "#forbidden", isExternal: false };
        }

        const target = allArticleByRelPath.get(resolvedRel);
        if (!target) {
          brokenLinks.push({
            fromArticleId: artId,
            rawHref,
            targetArticleId: null,
            targetRelativePath: resolvedRel,
            reason: "broken",
          });
          return { href: "#broken", isExternal: false };
        }

        const targetId = target.frontmatter.id;
        if (memberIdSet.has(targetId)) {
          inScopeLinks.push({
            fromArticleId: artId,
            rawHref,
            targetArticleId: targetId,
            targetRelativePath: resolvedRel,
            reason: "in-scope",
          });
          return {
            href: `/a/${targetId}/`,
            isExternal: false,
            articleId: targetId,
          };
        }

        const reason = retiredIds.has(targetId) ? "retired" : "out-of-scope";
        outOfScopeLinks.push({
          fromArticleId: artId,
          rawHref,
          targetArticleId: targetId,
          targetRelativePath: resolvedRel,
          reason,
        });
        addInclusionReason(targetId, `body-link-from:${artId}`);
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
        if (
          resolvedRel.startsWith("archive/") ||
          resolvedRel.startsWith("drafts/") ||
          resolvedRel.startsWith("drop-off/")
        ) {
          throw new GroveError(
            GROVE_ERROR_CODES.UNSAFE_CONTENT,
            `Direct archive/draft asset dependency '${resolvedRel}' is forbidden in ${article.sourceRelativePath}`,
            { field: "image" },
          );
        }
        const loaded = library.assetByRelativePath.get(resolvedRel);
        if (!loaded) {
          throw new GroveError(
            GROVE_ERROR_CODES.MISSING_ASSET,
            `Missing local asset '${rawSrc}' in ${article.sourceRelativePath}`,
            { field: "image" },
          );
        }
        const ref = buildAssetReference(loaded, "");
        const existing = assetRefsByPath.get(ref.sourceRelativePath);
        if (existing) {
          existing.referencedBy.add(artId);
        } else {
          assetRefsByPath.set(ref.sourceRelativePath, {
            assetId: ref.assetId,
            sourceRelativePath: ref.sourceRelativePath,
            digest: ref.digest,
            resourceVersion: ref.resourceVersion,
            referencedBy: new Set([artId]),
          });
        }
        return {
          src: ref.url,
          ...(ref.width !== undefined ? { width: ref.width } : {}),
          ...(ref.height !== undefined ? { height: ref.height } : {}),
        };
      },
    });

    // Enumerate out-of-scope frontmatter relations (without auto-expanding).
    for (const rel of article.frontmatter.relations) {
      if (rel.target === artId) continue;
      if (!memberIdSet.has(rel.target)) {
        outOfScopeRelations.push({
          fromArticleId: artId,
          targetArticleId: rel.target,
          kind: rel.kind,
          ...(rel.reason !== undefined ? { reason: rel.reason } : {}),
        });
        addInclusionReason(rel.target, `relation(${rel.kind})-from:${artId}`);
      }
    }

    // Enumerate out-of-scope translation siblings (without auto-expanding).
    const gid = article.frontmatter.translationGroupId;
    if (gid) {
      for (const other of library.articles) {
        if (
          other.frontmatter.translationGroupId === gid &&
          !memberIdSet.has(other.frontmatter.id)
        ) {
          outOfScopeTranslations.push({
            translationGroupId: gid,
            inScopeArticleId: artId,
            outOfScopeArticleId: other.frontmatter.id,
            outOfScopeLanguage: other.frontmatter.language,
          });
          addInclusionReason(
            other.frontmatter.id,
            `translation-sibling(${gid})`,
          );
        }
      }
    }
  }

  // Enumerate out-of-scope parent category indexes (D22: never auto-included).
  const seenCatIdx = new Set<string>();
  const categoryIndexByPath = new Map(
    library.articles
      .filter((a) => a.isCategoryIndex)
      .map((a) => [a.categoryPath, a]),
  );
  for (const article of effectiveArticles) {
    if (article.isHomeFeature) continue;
    for (const prefix of directoryPrefixesOf(article.categoryPath)) {
      const idx = categoryIndexByPath.get(prefix);
      if (
        idx &&
        !memberIdSet.has(idx.frontmatter.id) &&
        !seenCatIdx.has(idx.frontmatter.id)
      ) {
        seenCatIdx.add(idx.frontmatter.id);
        outOfScopeCategoryIndexes.push({
          categoryPath: prefix,
          categoryIndexId: idx.frontmatter.id,
        });
        addInclusionReason(
          idx.frontmatter.id,
          `parent-category-index(${prefix})`,
        );
      }
    }
  }

  const assets: ScopedDependencyAsset[] = [...assetRefsByPath.values()]
    .map((a) => ({
      assetId: a.assetId,
      sourceRelativePath: a.sourceRelativePath,
      digest: a.digest,
      resourceVersion: a.resourceVersion,
      referencedByArticleIds: [...a.referencedBy].sort(compareLex),
    }))
    .sort((a, b) => compareLex(a.sourceRelativePath, b.sourceRelativePath));

  const explicitInclusionCandidates: ExplicitInclusionCandidate[] = [
    ...inclusionReasonsById.entries(),
  ]
    .sort(([a], [b]) => compareLex(a, b))
    .map(([articleId, reasons]) => ({
      articleId,
      reasons: [...reasons].sort(compareLex),
    }));

  return {
    libraryId: library.config.libraryId,
    mode: options.mode,
    scopeId,
    roots: normalizedRoots,
    memberArticleIds: memberIds,
    effectiveArticles,
    articleOverrides,
    variantBindings,
    loadedVariants,
    inScopeLinks,
    outOfScopeLinks,
    brokenLinks,
    assets,
    outOfScopeRelations,
    outOfScopeTranslations,
    outOfScopeCategoryIndexes,
    explicitInclusionCandidates,
  };
}

function isAsciiWordLike(value: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9 _.-]*[A-Za-z0-9]$/.test(value) ||
    /^[A-Za-z0-9]$/.test(value)
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds the catalog of identifiable out-of-scope strings (IDs, routes, titles,
 * aliases, paths) belonging exclusively to unselected published or retired articles.
 */
export function buildOutOfScopeCatalog(
  library: LoadedKnowledgeLibrary,
  inScopeArticles: readonly RawArticleSource[],
): OutOfScopeCatalog {
  const inScopeIds = new Set(inScopeArticles.map((a) => a.frontmatter.id));
  const inScopeAllowedStrings = new Set<string>();
  inScopeAllowedStrings.add(
    library.config.name.trim().normalize("NFC").toLowerCase(),
  );
  for (const art of inScopeArticles) {
    inScopeAllowedStrings.add(
      art.frontmatter.id.normalize("NFC").toLowerCase(),
    );
    inScopeAllowedStrings.add(
      art.frontmatter.title.trim().normalize("NFC").toLowerCase(),
    );
    for (const prefix of directoryPrefixesOf(art.categoryPath)) {
      inScopeAllowedStrings.add(
        formatCategoryLabel(prefix).trim().normalize("NFC").toLowerCase(),
      );
    }
    for (const alias of art.frontmatter.aliases) {
      inScopeAllowedStrings.add(alias.trim().normalize("NFC").toLowerCase());
    }
    inScopeAllowedStrings.add(
      art.sourceRelativePath.normalize("NFC").toLowerCase(),
    );
  }

  const excludedArticleIds = new Set<string>();
  const identifiers: OutOfScopeIdentifier[] = [];
  const seenKey = new Set<string>();

  const pushIdentifier = (
    articleId: string,
    kind: OutOfScopeIdentifier["kind"],
    rawValue: string,
  ): void => {
    const value = rawValue.trim();
    if (value.length < 2) return;
    const normalized = value.normalize("NFC").toLowerCase();
    if (inScopeAllowedStrings.has(normalized)) return;
    const key = `${kind}:${normalized}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    identifiers.push({
      articleId,
      kind,
      value,
      normalized,
      asciiWordLike: isAsciiWordLike(value),
    });
  };

  for (const art of library.articles) {
    if (inScopeIds.has(art.frontmatter.id)) continue;
    const id = art.frontmatter.id;
    excludedArticleIds.add(id);
    pushIdentifier(id, "id", id);
    pushIdentifier(
      id,
      "route",
      art.isCategoryIndex ? `/c/${id}/` : `/a/${id}/`,
    );
    pushIdentifier(id, "title", art.frontmatter.title);
    for (const alias of art.frontmatter.aliases) {
      pushIdentifier(id, "alias", alias);
    }
    pushIdentifier(id, "path", art.sourceRelativePath);
  }

  for (const ret of library.identities?.retiredArticles ?? []) {
    if (inScopeIds.has(ret.articleId)) continue;
    excludedArticleIds.add(ret.articleId);
    pushIdentifier(ret.articleId, "id", ret.articleId);
    pushIdentifier(ret.articleId, "route", `/a/${ret.articleId}/`);
    if (ret.formerUrl) {
      pushIdentifier(ret.articleId, "route", ret.formerUrl);
    }
  }

  return { excludedArticleIds, identifiers };
}

export function findOutOfScopeMatches(
  text: string,
  catalog: OutOfScopeCatalog,
): readonly OutOfScopeIdentifier[] {
  if (!text || catalog.identifiers.length === 0) return [];
  const normalizedText = text.normalize("NFC");
  const lowerText = normalizedText.toLowerCase();
  const hits: OutOfScopeIdentifier[] = [];

  for (const ident of catalog.identifiers) {
    if (!lowerText.includes(ident.normalized)) continue;
    if (ident.kind === "route" || ident.kind === "path") {
      hits.push(ident);
      continue;
    }
    if (ident.asciiWordLike) {
      const re = new RegExp(
        `(?<![A-Za-z0-9_-])${escapeRegExp(ident.normalized)}(?![A-Za-z0-9_-])`,
        "i",
      );
      if (re.test(normalizedText)) {
        hits.push(ident);
      }
    } else {
      hits.push(ident);
    }
  }
  return hits;
}

/**
 * Scans authored inputs of a partial export (body, captions, alt text, summary,
 * tags, aliases, in-scope relation reasons) for out-of-scope links or identifiable
 * unselected mentions (D01, D27). Never rewrites authored text.
 */
export function scanAuthoredPartialInputs(
  analysis: ExportScopeAnalysis,
  catalog: OutOfScopeCatalog,
): readonly PartialLeakFinding[] {
  const findings: PartialLeakFinding[] = [];
  const memberIdSet = new Set(analysis.memberArticleIds);

  for (const link of analysis.brokenLinks) {
    findings.push({
      location: link.fromArticleId,
      kind: "out-of-scope-link",
      targetArticleId: link.targetArticleId,
      matchedIdentifier: link.rawHref,
      detail: `Article '${link.fromArticleId}' contains ${link.reason} link '${link.rawHref}'`,
    });
  }

  for (const link of analysis.outOfScopeLinks) {
    findings.push({
      location: link.fromArticleId,
      kind: "out-of-scope-link",
      targetArticleId: link.targetArticleId,
      matchedIdentifier: link.targetArticleId ?? link.rawHref,
      detail: `Article '${link.fromArticleId}' links to unselected target '${link.targetArticleId ?? link.rawHref}' (include target or provide a reviewed sharing variant)`,
    });
  }

  for (const art of analysis.effectiveArticles) {
    const id = art.frontmatter.id;
    const textSurfaces: readonly { label: string; text: string }[] = [
      { label: `${id}:title`, text: art.frontmatter.title },
      { label: `${id}:summary`, text: art.frontmatter.summary },
      { label: `${id}:tags`, text: art.frontmatter.tags.join(" ") },
      { label: `${id}:aliases`, text: art.frontmatter.aliases.join(" ") },
      { label: `${id}:body`, text: art.bodyMarkdown },
    ];

    for (const surface of textSurfaces) {
      for (const hit of findOutOfScopeMatches(surface.text, catalog)) {
        findings.push({
          location: surface.label,
          kind: "out-of-scope-mention",
          targetArticleId: hit.articleId,
          matchedIdentifier: hit.value,
          detail: `Authored surface '${surface.label}' identifies unselected item '${hit.articleId}' via ${hit.kind} '${hit.value}'`,
        });
      }
    }

    // D27: Check in-scope relation rationales for mentions of out-of-scope articles.
    for (const rel of art.frontmatter.relations) {
      if (!memberIdSet.has(rel.target)) continue;
      if (!rel.reason) continue;
      for (const hit of findOutOfScopeMatches(rel.reason, catalog)) {
        findings.push({
          location: `${id}:relations[${rel.target}].reason`,
          kind: "out-of-scope-relation-reason",
          targetArticleId: hit.articleId,
          matchedIdentifier: hit.value,
          detail: `Recommendation rationale for '${rel.target}' in '${id}' identifies unselected item '${hit.articleId}' via ${hit.kind} '${hit.value}'`,
        });
      }
    }
  }

  return findings;
}

/**
 * Extracts embedded text metadata from PNG (`tEXt`, `iTXt`, `zTXt`),
 * JPEG (`COM`, `APP1` EXIF/XMP, `APP13` IPTC), and WebP (`EXIF`, `XMP `)
 * buffers without requiring OCR (per 02 Section 4 step 4).
 */
export function extractImageEmbeddedMetadata(
  bytes: Buffer,
  fileName: string,
): readonly string[] {
  const lower = fileName.toLowerCase();
  const out: string[] = [];

  if (
    lower.endsWith(".png") &&
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) break;
      const data = bytes.subarray(dataStart, dataEnd);
      if (type === "tEXt") {
        const nul = data.indexOf(0);
        if (nul >= 0) {
          out.push(
            `${data.subarray(0, nul).toString("latin1")}: ${data.subarray(nul + 1).toString("latin1")}`,
          );
        } else {
          out.push(data.toString("latin1"));
        }
      } else if (type === "iTXt") {
        const nul1 = data.indexOf(0);
        if (nul1 >= 0 && nul1 + 3 <= data.length) {
          const keyword = data.subarray(0, nul1).toString("latin1");
          const compFlag = data[nul1 + 1] ?? 0;
          let pos = nul1 + 3; // skip compFlag + compMethod
          const nul2 = data.indexOf(0, pos);
          if (nul2 >= 0) {
            pos = nul2 + 1;
            const nul3 = data.indexOf(0, pos);
            if (nul3 >= 0) {
              pos = nul3 + 1;
              const textPayload = data.subarray(pos);
              try {
                const decoded =
                  compFlag === 1
                    ? inflateSync(textPayload).toString("utf8")
                    : textPayload.toString("utf8");
                out.push(`${keyword}: ${decoded}`);
              } catch {
                out.push(`${keyword}: ${textPayload.toString("utf8")}`);
              }
            }
          }
        }
      } else if (type === "zTXt") {
        const nul = data.indexOf(0);
        if (nul >= 0 && nul + 2 <= data.length) {
          const keyword = data.subarray(0, nul).toString("latin1");
          const compressed = data.subarray(nul + 2);
          try {
            out.push(`${keyword}: ${inflateSync(compressed).toString("utf8")}`);
          } catch {
            // Ignore malformed zlib payload.
          }
        }
      }
      offset = dataEnd + 4;
      if (type === "IEND") break;
    }
    return out;
  }

  function stripControlChars(input: string): string {
    let out = "";
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      if (
        (code >= 0 && code <= 8) ||
        code === 11 ||
        code === 12 ||
        (code >= 14 && code <= 31)
      ) {
        out += " ";
      } else {
        out += input[i]!;
      }
    }
    return out;
  }

  if (
    (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) &&
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8
  ) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1]!;
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = bytes.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      const payload = bytes.subarray(offset + 2, offset + segLen);
      // COM (0xFE), APP1 EXIF/XMP (0xE1), APP13 IPTC (0xED)
      if (marker === 0xfe || marker === 0xe1 || marker === 0xed) {
        const text = stripControlChars(payload.toString("utf8")).trim();
        if (text.length > 0) out.push(text);
      }
      offset += segLen;
    }
    return out;
  }

  if (
    lower.endsWith(".webp") &&
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const fourcc = bytes.toString("ascii", offset, offset + 4);
      const chunkLen = bytes.readUInt32LE(offset + 4);
      const dataStart = offset + 8;
      const dataEnd = dataStart + chunkLen;
      if (dataEnd > bytes.length) break;
      if (fourcc === "EXIF" || fourcc === "XMP ") {
        const text = stripControlChars(
          bytes.subarray(dataStart, dataEnd).toString("utf8"),
        ).trim();
        if (text.length > 0) out.push(text);
      }
      offset = dataEnd + (chunkLen % 2);
    }
    return out;
  }

  return out;
}

function extractSvgTextContent(svgSource: string): string {
  const parts: string[] = [];
  const tagRe =
    /<(?:text|tspan|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|tspan|title|desc)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(svgSource)) !== null) {
    const inner = (match[1] ?? "").replace(/<[^>]+>/g, " ").trim();
    if (inner) parts.push(inner);
  }
  const attrRe = /\b(?:aria-label|alt|title)=["']([^"']+)["']/gi;
  while ((match = attrRe.exec(svgSource)) !== null) {
    if (match[1]) parts.push(match[1]);
  }
  return parts.join("\n");
}

const TEXT_SCAN_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".xml",
  ".txt",
]);

const RASTER_SCAN_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function walkFiles(dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

/**
 * Scans the entire rendered staging directory of a partial export for:
 * - Any out-of-scope article ID, route, title, alias, or path in HTML/JSON/JS/CSS
 * - Any out-of-scope identifier inside SVG `<text>`/`<title>`/`<desc>` elements
 * - Any out-of-scope identifier inside raster PNG/JPEG/WebP embedded metadata
 * - Any forbidden management/approval/sharing/archive artifacts
 */
export function scanRenderedPartialOutput(
  stagingDir: string,
  catalog: OutOfScopeCatalog,
  markerFileName: string,
): readonly PartialLeakFinding[] {
  const findings: PartialLeakFinding[] = [];
  const absStaging = resolve(stagingDir);
  const files: string[] = [];
  walkFiles(absStaging, files);

  for (const file of files) {
    const rel = toPosix(relative(absStaging, file));
    if (rel === markerFileName) continue;

    // Reject any leaked approval, sharing, archive, or draft directories.
    if (
      rel.startsWith("records/") ||
      rel.startsWith("sharing/") ||
      rel.startsWith("archive/") ||
      rel.startsWith("drafts/") ||
      rel.startsWith("drop-off/")
    ) {
      findings.push({
        location: rel,
        kind: "forbidden-artifact",
        targetArticleId: null,
        matchedIdentifier: rel,
        detail: `Forbidden repository artifact '${rel}' emitted inside static package`,
      });
      continue;
    }

    const lower = rel.toLowerCase();

    // Check file path itself for excluded article IDs (e.g. a/{excludedId}/index.html).
    for (const excludedId of catalog.excludedArticleIds) {
      if (
        rel.startsWith(`a/${excludedId}/`) ||
        rel.startsWith(`c/${excludedId}/`)
      ) {
        findings.push({
          location: rel,
          kind: "rendered-out-of-scope-leak",
          targetArticleId: excludedId,
          matchedIdentifier: rel,
          detail: `Out-of-scope route '${rel}' emitted for excluded article '${excludedId}'`,
        });
      }
    }

    if (lower.endsWith(".svg")) {
      const svgText = readFileSync(file, "utf8");
      const extracted = extractSvgTextContent(svgText);
      for (const hit of findOutOfScopeMatches(extracted, catalog)) {
        findings.push({
          location: rel,
          kind: "svg-text-leak",
          targetArticleId: hit.articleId,
          matchedIdentifier: hit.value,
          detail: `SVG '${rel}' text/title/desc identifies unselected item '${hit.articleId}' via ${hit.kind} '${hit.value}'`,
        });
      }
      continue;
    }

    let isRaster = false;
    for (const ext of RASTER_SCAN_EXTENSIONS) {
      if (lower.endsWith(ext)) {
        isRaster = true;
        break;
      }
    }
    if (isRaster) {
      const rawBytes = readFileSync(file);
      const metaStrings = extractImageEmbeddedMetadata(rawBytes, rel);
      const combined = metaStrings.join("\n");
      for (const hit of findOutOfScopeMatches(combined, catalog)) {
        findings.push({
          location: rel,
          kind: "image-metadata-leak",
          targetArticleId: hit.articleId,
          matchedIdentifier: hit.value,
          detail: `Raster image '${rel}' embedded metadata identifies unselected item '${hit.articleId}' via ${hit.kind} '${hit.value}'`,
        });
      }
      continue;
    }

    let isText = false;
    for (const ext of TEXT_SCAN_EXTENSIONS) {
      if (lower.endsWith(ext)) {
        isText = true;
        break;
      }
    }
    if (isText) {
      const text = readFileSync(file, "utf8");
      for (const hit of findOutOfScopeMatches(text, catalog)) {
        findings.push({
          location: rel,
          kind: "rendered-out-of-scope-leak",
          targetArticleId: hit.articleId,
          matchedIdentifier: hit.value,
          detail: `Rendered file '${rel}' identifies unselected item '${hit.articleId}' via ${hit.kind} '${hit.value}'`,
        });
      }
    }
  }

  return findings;
}
