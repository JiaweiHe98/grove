import { GroveError, GROVE_ERROR_CODES } from "./errors.js";
import { canonicalJson, sha256Hex } from "./hash.js";

export const ENTITY_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export type ArticleType =
  | "quick-note"
  | "concept"
  | "tutorial"
  | "deep-dive"
  | "index"
  | "overview"
  | "roadmap"
  | "reference"
  | "glossary"
  | "faq";

export type RouteKind = "article" | "category";

export interface PathCollision {
  readonly kind: "duplicate-path" | "case-collision" | "nfc-collision";
  readonly key: string;
  readonly paths: readonly string[];
}

export interface ArticlePathEntry {
  readonly path: string;
  readonly type: ArticleType;
  readonly isMediaDirectoryArticle?: boolean;
}

export interface PathLayoutIssue {
  readonly kind:
    | "invalid-path"
    | "case-collision"
    | "duplicate-path"
    | "nfc-collision"
    | "file-vs-dir-collision"
    | "dir-article-index-type"
    | "nested-child-in-dir-article";
  readonly paths: readonly string[];
  readonly detail: string;
}

export interface ScopeIdInput {
  readonly libraryId: string;
  readonly mode: "full" | "category" | "selected";
  readonly roots: readonly string[];
  readonly memberArticleIds: readonly string[];
}

export interface BuildArticleVersion {
  readonly contentVersion: string;
  readonly metaVersion: string;
}

export interface BuildIdInput {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly articleVersions: Readonly<Record<string, BuildArticleVersion>>;
  readonly assetVersions?: Readonly<Record<string, string>>;
  readonly renderConfig?: Readonly<Record<string, unknown>>;
  readonly parserVersion: string;
  readonly indexVersion: string;
  readonly textVersion: string;
  readonly mode?: "static" | "personal";
  readonly basePath?: string;
}

const SHA256_PREFIXED_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function isValidEntityId(value: string): boolean {
  return ENTITY_ID_PATTERN.test(value);
}

/**
 * Validates a Grove entity ID strictly without rewriting invalid values.
 */
export function assertEntityId(value: string, field = "entityId"): string {
  if (!isValidEntityId(value)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_ENTITY_ID,
      "Entity ID must match /^[a-z0-9][a-z0-9_-]*$/",
      { field },
    );
  }
  return value;
}

/**
 * Validates a canonical NFC relative POSIX path without rewriting or escaping.
 */
export function validateRelativePosixPath(
  path: string,
  field = "path",
): string {
  if (path.length === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Relative path must be non-empty",
      { field },
    );
  }
  if (path.includes("\0")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Relative path must not contain null bytes",
      { field },
    );
  }
  if (path.includes("\\")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Relative path must use '/' separators rather than backslashes",
      { field },
    );
  }
  if (path.startsWith("/")) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      "Relative path must not start with '/'",
      { field },
    );
  }
  if (path.endsWith("/")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Relative file path must not end with '/'",
      { field },
    );
  }
  if (path.normalize("NFC") !== path) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Relative path must be in Unicode NFC form",
      { field },
    );
  }
  const segments = path.split("/");
  for (const seg of segments) {
    if (seg.length === 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_PATH,
        "Relative path must not contain empty segments",
        { field },
      );
    }
    if (seg === "..") {
      throw new GroveError(
        GROVE_ERROR_CODES.PATH_ESCAPE,
        "Relative path must not traverse upward with '..'",
        { field },
      );
    }
    if (seg === ".") {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_PATH,
        "Relative path must not contain '.' segments",
        { field },
      );
    }
  }
  return path;
}

/**
 * Decodes percent-encoded segments and validates the resulting relative POSIX path.
 */
export function validateDecodedRelativePosixPath(
  encodedPath: string,
  field = "path",
): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(encodedPath);
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "Invalid percent-encoding in relative path",
      { field, cause: err },
    );
  }
  return validateRelativePosixPath(decoded, field);
}

/**
 * Detects exact, NFC-equivalent, and case-folded path collisions.
 */
export function detectPathCollisions(
  paths: readonly string[],
): PathCollision[] {
  const exactMap = new Map<string, string[]>();
  const nfcMap = new Map<string, string[]>();
  const foldMap = new Map<string, string[]>();

  for (const path of paths) {
    const exactBucket = exactMap.get(path) ?? [];
    exactBucket.push(path);
    exactMap.set(path, exactBucket);

    const nfc = path.normalize("NFC");
    const nfcBucket = nfcMap.get(nfc) ?? [];
    nfcBucket.push(path);
    nfcMap.set(nfc, nfcBucket);

    const folded = nfc.toLowerCase();
    const foldBucket = foldMap.get(folded) ?? [];
    foldBucket.push(path);
    foldMap.set(folded, foldBucket);
  }

  const collisions: PathCollision[] = [];
  const reportedExact = new Set<string>();
  const reportedNfc = new Set<string>();

  for (const [key, group] of exactMap) {
    if (group.length > 1) {
      collisions.push({ kind: "duplicate-path", key, paths: group });
      reportedExact.add(key);
    }
  }
  for (const [key, group] of nfcMap) {
    if (group.length > 1) {
      const unique = [...new Set(group)];
      if (unique.length > 1) {
        collisions.push({ kind: "nfc-collision", key, paths: unique });
        reportedNfc.add(key);
      }
    }
  }
  for (const [key, group] of foldMap) {
    if (group.length > 1) {
      const unique = [...new Set(group)];
      const distinctNfc = new Set(unique.map((p) => p.normalize("NFC")));
      if (
        distinctNfc.size > 1 &&
        !reportedExact.has(key) &&
        !reportedNfc.has(key)
      ) {
        collisions.push({ kind: "case-collision", key, paths: unique });
      }
    }
  }
  return collisions;
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

function stripMdExt(path: string): string {
  return path.slice(0, -3);
}

/**
 * Validates path syntax, case/NFC collisions, file-vs-directory collisions,
 * and nested child restrictions for directory-based media articles.
 */
export function validateArticlePaths(
  entries: readonly ArticlePathEntry[],
): PathLayoutIssue[] {
  const issues: PathLayoutIssue[] = [];
  const validEntries: ArticlePathEntry[] = [];

  for (const entry of entries) {
    try {
      validateRelativePosixPath(entry.path, "path");
      validEntries.push(entry);
    } catch (err) {
      const detail =
        err instanceof GroveError ? err.message : "Invalid article path";
      issues.push({
        kind: "invalid-path",
        paths: [entry.path],
        detail,
      });
    }
  }

  for (const col of detectPathCollisions(validEntries.map((e) => e.path))) {
    issues.push({
      kind: col.kind,
      paths: col.paths,
      detail: `Path collision (${col.kind}) detected`,
    });
  }

  const fileStems = new Map<string, string>();
  const dirIndexDirs = new Map<string, ArticlePathEntry>();

  for (const entry of validEntries) {
    if (!isMarkdownPath(entry.path)) continue;
    const file = baseName(entry.path);
    const dir = parentDir(entry.path);
    if (file.toLowerCase() === "index.md") {
      dirIndexDirs.set(dir.toLowerCase(), entry);
      if (entry.isMediaDirectoryArticle === true && entry.type === "index") {
        issues.push({
          kind: "dir-article-index-type",
          paths: [entry.path],
          detail: "Directory-based media article must use a non-'index' type",
        });
      }
    } else {
      fileStems.set(stripMdExt(entry.path).toLowerCase(), entry.path);
    }
  }

  // File-vs-dir collision: foo.md vs foo/index.md (or any foo/...md)
  for (const entry of validEntries) {
    if (!isMarkdownPath(entry.path)) continue;
    const dir = parentDir(entry.path);
    const lowerDir = dir.toLowerCase();
    const collidingFile = fileStems.get(lowerDir);
    if (collidingFile !== undefined) {
      issues.push({
        kind: "file-vs-dir-collision",
        paths: [collidingFile, entry.path],
        detail: "File and directory articles cannot share a logical location",
      });
    }
  }

  // Nested .md inside non-index directory-based media article
  for (const entry of validEntries) {
    if (!isMarkdownPath(entry.path)) continue;
    const dir = parentDir(entry.path);
    let cursor = dir;
    while (cursor.length > 0) {
      const ancestor = dirIndexDirs.get(cursor.toLowerCase());
      if (
        ancestor !== undefined &&
        ancestor.path !== entry.path &&
        ancestor.type !== "index"
      ) {
        issues.push({
          kind: "nested-child-in-dir-article",
          paths: [ancestor.path, entry.path],
          detail:
            "Directory-based media-heavy article cannot contain nested Markdown files",
        });
        break;
      }
      const nextParent = parentDir(cursor);
      if (nextParent === cursor) break;
      cursor = nextParent;
    }
  }

  return issues;
}

/**
 * Derives canonical categoryPath relative to content/ for an article path.
 */
export function deriveCategoryPath(articleRelativePath: string): string {
  const valid = validateRelativePosixPath(articleRelativePath, "path");
  const stripped = valid.startsWith("content/") ? valid.slice(8) : valid;
  const dir = parentDir(stripped);
  const file = baseName(stripped).toLowerCase();
  if (file === "index.md" && dir.length === 0) {
    return "";
  }
  return dir;
}

/**
 * Derives directory-article categoryPath: for a non-index directory article
 * (`content/optics/lens-guide/index.md`), the owning category is `optics`.
 */
export function deriveArticleCategoryPath(
  articleRelativePath: string,
  type: ArticleType,
): string {
  const base = deriveCategoryPath(articleRelativePath);
  if (base.length === 0) return "";
  const file = baseName(articleRelativePath).toLowerCase();
  if (file === "index.md" && type !== "index") {
    return parentDir(base);
  }
  return base;
}

export function normalizeBasePath(basePath?: string): string {
  if (basePath === undefined || basePath === "" || basePath === "/") {
    return "";
  }
  if (!basePath.startsWith("/")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_PATH,
      "basePath must start with '/'",
      { field: "basePath" },
    );
  }
  const trimmed = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  validateRelativePosixPath(trimmed.slice(1), "basePath");
  return trimmed;
}

export function deriveArticleRoute(
  articleId: string,
  kind: RouteKind,
  basePath?: string,
): string {
  assertEntityId(articleId, "articleId");
  const prefix = normalizeBasePath(basePath);
  const seg = kind === "category" ? "c" : "a";
  return `${prefix}/${seg}/${articleId}/`;
}

function sortedUnique(items: readonly string[]): string[] {
  return [...new Set(items)].sort();
}

/**
 * Computes a deterministic entity-ID-safe scopeId.
 * Full libraries identify only the library itself; partial scopes hash
 * selection mode, sorted roots, and sorted final member IDs.
 * Output directory is never part of scope identity.
 */
export function computeScopeId(input: ScopeIdInput): string {
  assertEntityId(input.libraryId, "libraryId");
  if (input.mode === "full") {
    const digest = sha256Hex(
      canonicalJson({
        libraryId: input.libraryId,
        mode: "full",
      }),
    );
    return `scope-full-${digest.slice(0, 16)}`;
  }
  const roots = sortedUnique(input.roots);
  const memberArticleIds = sortedUnique(input.memberArticleIds).map((id) =>
    assertEntityId(id, "memberArticleIds"),
  );
  const digest = sha256Hex(
    canonicalJson({
      libraryId: input.libraryId,
      mode: input.mode,
      roots,
      memberArticleIds,
    }),
  );
  return `scope-${input.mode}-${digest.slice(0, 16)}`;
}

/**
 * Computes a deterministic buildId covering inputs, versions, scope, and
 * rendering/parser/index/text configuration. Output directory is excluded.
 */
export function computeBuildId(input: BuildIdInput): string {
  assertEntityId(input.libraryId, "libraryId");
  assertEntityId(input.scopeId, "scopeId");
  const sortedArticles: Record<string, BuildArticleVersion> = {};
  for (const id of Object.keys(input.articleVersions).sort()) {
    assertEntityId(id, "articleVersions");
    const entry = input.articleVersions[id]!;
    if (
      !SHA256_PREFIXED_PATTERN.test(entry.contentVersion) ||
      !SHA256_PREFIXED_PATTERN.test(entry.metaVersion)
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_VERSION_INPUT,
        "Article contentVersion and metaVersion must be sha256-prefixed digests",
        { field: "articleVersions" },
      );
    }
    sortedArticles[id] = {
      contentVersion: entry.contentVersion,
      metaVersion: entry.metaVersion,
    };
  }
  const sortedAssets: Record<string, string> = {};
  if (input.assetVersions) {
    for (const id of Object.keys(input.assetVersions).sort()) {
      assertEntityId(id, "assetVersions");
      const version = input.assetVersions[id]!;
      if (!SHA256_PREFIXED_PATTERN.test(version)) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_VERSION_INPUT,
          "Asset version must be a sha256-prefixed digest",
          { field: "assetVersions" },
        );
      }
      sortedAssets[id] = version;
    }
  }
  const normalizedBase = normalizeBasePath(input.basePath);
  const digest = sha256Hex(
    canonicalJson({
      libraryId: input.libraryId,
      scopeId: input.scopeId,
      articleVersions: sortedArticles,
      assetVersions: sortedAssets,
      renderConfig: input.renderConfig ?? {},
      parserVersion: input.parserVersion,
      indexVersion: input.indexVersion,
      textVersion: input.textVersion,
      mode: input.mode ?? "static",
      basePath: normalizedBase,
    }),
  );
  return `build-${digest.slice(0, 24)}`;
}
