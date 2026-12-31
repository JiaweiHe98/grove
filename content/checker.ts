import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  canonicalizeLanguageTag,
  computeAssetDigest,
  computeResourceVersion,
  deriveArticleCategoryPath,
  isGroveError,
  validateArticlePaths,
  validateRelativePosixPath,
  type ArticlePathEntry,
  type GroveErrorCode,
  type LibraryConfig,
  type SectionMappingEntry,
} from "../core/index.js";
import {
  computeVersionsForArticle,
  parseImageDimensions,
  splitFrontmatter,
  type LoadedAssetFile,
  type LoadedKnowledgeLibrary,
  type RawArticleSource,
} from "./loader.js";
import {
  renderMarkdownDocument,
  type RenderedMarkdownResult,
} from "./markdown.js";
import {
  computeCombinedResourceVersion,
  evaluateReadingBudget,
} from "./reading-budget.js";
import {
  ChangeBatchRecordSchema,
  IdentitiesRecordSchema,
  TranslationsRecordSchema,
  parseExceptionRecord,
  parseFrontmatter,
  parseKnowledgeConfig,
  type ChangeBatchRecord,
  type ExceptionRecord,
  type IdentitiesRecord,
  type TranslationsRecord,
} from "./schemas.js";
import { validateSvgSafety } from "./svg-sanitize.js";

export type CheckScope = "published" | "proposed" | "draft";

export interface CheckIssue {
  readonly code: GroveErrorCode;
  readonly severity: "warning" | "blocker";
  readonly path?: string;
  readonly articleId?: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface CheckLibraryResult {
  readonly ok: boolean;
  readonly scope: CheckScope;
  readonly libraryId: string | null;
  readonly checkedArticles: number;
  readonly warnings: readonly CheckIssue[];
  readonly blockers: readonly CheckIssue[];
}

export interface CheckKnowledgeLibraryOptions {
  readonly libraryDir: string;
  readonly scope: CheckScope;
}

interface SnapshotEntry {
  readonly relPath: string;
  readonly readBytes: () => Buffer;
}

interface LibrarySnapshot {
  readonly isGitIndex: boolean;
  readonly realRootDir: string | null;
  readonly files: ReadonlyMap<string, SnapshotEntry>;
  readonly pathEscapeIssues: readonly CheckIssue[];
  readonly unmergedPaths: readonly string[];
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function isInsideRealRoot(realRoot: string, candidateReal: string): boolean {
  const rel = relative(realRoot, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function buildDiskSnapshot(libraryDir: string): LibrarySnapshot {
  const absRoot = resolve(libraryDir);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Knowledge library directory does not exist",
      { field: "libraryDir" },
    );
  }
  const realRootDir = realpathSync(absRoot);
  const files = new Map<string, SnapshotEntry>();
  const pathEscapeIssues: CheckIssue[] = [];

  const walk = (dirPath: string): void => {
    if (!existsSync(dirPath)) return;
    const entries = readdirSync(dirPath, { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      const full = join(dirPath, entry.name);
      const rel = toPosix(relative(realRootDir, full));
      let realEntry: string;
      try {
        realEntry = realpathSync(full);
      } catch {
        pathEscapeIssues.push({
          code: GROVE_ERROR_CODES.MISSING_ASSET,
          severity: "blocker",
          path: rel,
          message: `Unresolvable symlink or missing entry at ${rel}`,
        });
        continue;
      }
      if (!isInsideRealRoot(realRootDir, realEntry)) {
        pathEscapeIssues.push({
          code: GROVE_ERROR_CODES.PATH_ESCAPE,
          severity: "blocker",
          path: rel,
          message: `External symlink escapes library root: ${rel}`,
        });
        continue;
      }
      const st = statSync(realEntry);
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        const captured = realEntry;
        files.set(rel, {
          relPath: rel,
          readBytes: () => readFileSync(captured),
        });
      }
    }
  };

  // Only inspect knowledge config, content/, records/, and drafts/.
  const cfgPath = join(realRootDir, "knowledge.config.json");
  if (existsSync(cfgPath)) {
    const realCfg = realpathSync(cfgPath);
    if (!isInsideRealRoot(realRootDir, realCfg)) {
      pathEscapeIssues.push({
        code: GROVE_ERROR_CODES.PATH_ESCAPE,
        severity: "blocker",
        path: "knowledge.config.json",
        message: "knowledge.config.json escapes library root",
      });
    } else {
      files.set("knowledge.config.json", {
        relPath: "knowledge.config.json",
        readBytes: () => readFileSync(realCfg),
      });
    }
  }
  for (const sub of ["content", "records", "drafts"]) {
    const subPath = join(realRootDir, sub);
    if (existsSync(subPath)) {
      let realSub: string;
      try {
        realSub = realpathSync(subPath);
      } catch {
        pathEscapeIssues.push({
          code: GROVE_ERROR_CODES.MISSING_ASSET,
          severity: "blocker",
          path: sub,
          message: `Unresolvable directory entry at ${sub}`,
        });
        continue;
      }
      if (!isInsideRealRoot(realRootDir, realSub)) {
        pathEscapeIssues.push({
          code: GROVE_ERROR_CODES.PATH_ESCAPE,
          severity: "blocker",
          path: sub,
          message: `External symlink escapes library root: ${sub}`,
        });
        continue;
      }
      walk(subPath);
    }
  }

  return {
    isGitIndex: false,
    realRootDir,
    files,
    pathEscapeIssues,
    unmergedPaths: [],
  };
}

function runGit(cwd: string, args: readonly string[]): Buffer {
  return execFileSync("git", [...args], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function hasGitHead(cwd: string): boolean {
  try {
    runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

function buildGitIndexSnapshot(libraryDir: string): LibrarySnapshot {
  const absRoot = resolve(libraryDir);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Knowledge library directory does not exist",
      { field: "libraryDir" },
    );
  }
  const raw = runGit(absRoot, ["ls-files", "--stage", "-z"]);
  const entries = raw.toString("utf8").split("\0").filter(Boolean);
  const files = new Map<string, SnapshotEntry>();
  const unmergedPaths: string[] = [];

  for (const entry of entries) {
    const tabIdx = entry.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = entry.slice(0, tabIdx).trim().split(/\s+/);
    const relPath = entry.slice(tabIdx + 1);
    const stage = meta[2] ?? "0";
    if (stage !== "0") {
      unmergedPaths.push(relPath);
      continue;
    }
    if (
      relPath === "knowledge.config.json" ||
      relPath.startsWith("content/") ||
      relPath.startsWith("records/")
    ) {
      const capturedPath = relPath;
      files.set(relPath, {
        relPath,
        readBytes: () => runGit(absRoot, ["show", `:${capturedPath}`]),
      });
    }
  }

  return {
    isGitIndex: true,
    realRootDir: null,
    files,
    pathEscapeIssues: [],
    unmergedPaths,
  };
}

function buildGitHeadSnapshot(libraryDir: string): LibrarySnapshot {
  const absRoot = resolve(libraryDir);
  const raw = runGit(absRoot, ["ls-tree", "-r", "-z", "HEAD"]);
  const entries = raw.toString("utf8").split("\0").filter(Boolean);
  const files = new Map<string, SnapshotEntry>();
  for (const entry of entries) {
    const tabIdx = entry.indexOf("\t");
    if (tabIdx === -1) continue;
    const relPath = entry.slice(tabIdx + 1);
    if (
      relPath === "knowledge.config.json" ||
      relPath.startsWith("content/") ||
      relPath.startsWith("records/")
    ) {
      const capturedPath = relPath;
      files.set(relPath, {
        relPath,
        readBytes: () => runGit(absRoot, ["show", `HEAD:${capturedPath}`]),
      });
    }
  }
  return {
    isGitIndex: true,
    realRootDir: null,
    files,
    pathEscapeIssues: [],
    unmergedPaths: [],
  };
}

function readJsonFromSnapshot(
  snapshot: LibrarySnapshot,
  relPath: string,
): {
  readonly exists: boolean;
  readonly data?: unknown;
  readonly error?: string;
} {
  const entry = snapshot.files.get(relPath);
  if (!entry) return { exists: false };
  try {
    const text = entry.readBytes().toString("utf8");
    return { exists: true, data: JSON.parse(text) as unknown };
  } catch (err) {
    return {
      exists: true,
      error: `Malformed JSON in ${relPath}: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }
}

function resolveSnapshotRelativePath(
  fromSourceRelativePath: string,
  rawRelativeTarget: string,
): string {
  const cleanTarget = rawRelativeTarget.split("#")[0]?.split("?")[0] ?? "";
  if (cleanTarget.length === 0) return "";
  if (cleanTarget.startsWith("/") || cleanTarget.includes("\\")) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      `Non-relative reference '${cleanTarget}' in ${fromSourceRelativePath}`,
      { field: "relativePath" },
    );
  }
  const fromDir = dirname(fromSourceRelativePath);
  const joined = posix.normalize(posix.join(toPosix(fromDir), cleanTarget));
  if (joined.startsWith("..") || joined.startsWith("/")) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      `Reference '${cleanTarget}' escapes library root from ${fromSourceRelativePath}`,
      { field: "relativePath" },
    );
  }
  return joined.normalize("NFC");
}

function isExternalHref(href: string): boolean {
  return (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:")
  );
}

interface ParsedArticleSummary {
  readonly source: RawArticleSource;
  readonly rendered: RenderedMarkdownResult;
  readonly contentVersion: string;
  readonly metaVersion: string;
  readonly resourceVersion: string;
  readonly resolvedAssetPaths: readonly string[];
  readonly resolvedLinkTargets: readonly {
    readonly rawHref: string;
    readonly targetRelPath: string | null;
    readonly isAnchorOnly: boolean;
    readonly fragment: string | null;
  }[];
}

interface SnapshotAnalysis {
  readonly libraryId: string | null;
  readonly config: LibraryConfig | null;
  readonly identities: IdentitiesRecord | null;
  readonly translations: TranslationsRecord | null;
  readonly changeBatchesByPath: ReadonlyMap<string, ChangeBatchRecord>;
  readonly exceptionsByArticleId: ReadonlyMap<string, ExceptionRecord>;
  readonly assetsByPath: ReadonlyMap<string, LoadedAssetFile>;
  readonly articlesById: ReadonlyMap<string, ParsedArticleSummary>;
  readonly articlesByPath: ReadonlyMap<string, ParsedArticleSummary>;
  readonly assetRefArticlesByPath: ReadonlyMap<string, ReadonlySet<string>>;
  readonly checkedArticles: number;
  readonly warnings: CheckIssue[];
  readonly blockers: CheckIssue[];
}

function analyzeSnapshot(snapshot: LibrarySnapshot): SnapshotAnalysis {
  const warnings: CheckIssue[] = [];
  const blockers: CheckIssue[] = [...snapshot.pathEscapeIssues];

  for (const p of snapshot.unmergedPaths) {
    blockers.push({
      code: GROVE_ERROR_CODES.INVALID_CONFIG,
      severity: "blocker",
      path: p,
      message: `Unmerged Git index conflict entry at ${p}`,
    });
  }

  // 1. knowledge.config.json
  let config: LibraryConfig | null = null;
  const cfgRead = readJsonFromSnapshot(snapshot, "knowledge.config.json");
  if (!cfgRead.exists) {
    blockers.push({
      code: GROVE_ERROR_CODES.INVALID_CONFIG,
      severity: "blocker",
      path: "knowledge.config.json",
      message: "Missing knowledge.config.json",
    });
  } else if (cfgRead.error) {
    blockers.push({
      code: GROVE_ERROR_CODES.INVALID_CONFIG,
      severity: "blocker",
      path: "knowledge.config.json",
      message: cfgRead.error,
    });
  } else {
    try {
      config = parseKnowledgeConfig(cfgRead.data);
    } catch (err) {
      blockers.push({
        code: isGroveError(err) ? err.code : GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: "knowledge.config.json",
        message:
          err instanceof Error ? err.message : "Invalid knowledge.config.json",
      });
    }
  }

  const libraryId = config?.libraryId ?? null;

  // 2. records/identities.json
  let identities: IdentitiesRecord | null = null;
  const idRead = readJsonFromSnapshot(snapshot, "records/identities.json");
  if (idRead.exists) {
    if (idRead.error) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: "records/identities.json",
        message: idRead.error,
      });
    } else {
      const parsed = IdentitiesRecordSchema.safeParse(idRead.data);
      if (!parsed.success) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_CONFIG,
          severity: "blocker",
          path: "records/identities.json",
          message: `Invalid records/identities.json: ${parsed.error.issues[0]?.message ?? "schema violation"}`,
        });
      } else {
        identities = parsed.data;
        if (libraryId && identities.libraryId !== libraryId) {
          blockers.push({
            code: GROVE_ERROR_CODES.INVALID_CONFIG,
            severity: "blocker",
            path: "records/identities.json",
            message: `identities.json libraryId '${identities.libraryId}' does not match '${libraryId}'`,
          });
        }
      }
    }
  }

  // 3. records/translations.json
  let translations: TranslationsRecord | null = null;
  const trRead = readJsonFromSnapshot(snapshot, "records/translations.json");
  if (trRead.exists) {
    if (trRead.error) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: "records/translations.json",
        message: trRead.error,
      });
    } else {
      const parsed = TranslationsRecordSchema.safeParse(trRead.data);
      if (!parsed.success) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_CONFIG,
          severity: "blocker",
          path: "records/translations.json",
          message: `Invalid records/translations.json: ${parsed.error.issues[0]?.message ?? "schema violation"}`,
        });
      } else {
        translations = parsed.data;
        if (libraryId && translations.libraryId !== libraryId) {
          blockers.push({
            code: GROVE_ERROR_CODES.INVALID_CONFIG,
            severity: "blocker",
            path: "records/translations.json",
            message: `translations.json libraryId '${translations.libraryId}' does not match '${libraryId}'`,
          });
        }
      }
    }
  }

  // 4. records/exceptions/*.json
  const exceptionsByArticleId = new Map<string, ExceptionRecord>();
  const exceptionPaths = [...snapshot.files.keys()]
    .filter((p) => p.startsWith("records/exceptions/") && p.endsWith(".json"))
    .sort();
  for (const rel of exceptionPaths) {
    const exRead = readJsonFromSnapshot(snapshot, rel);
    if (exRead.error) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_EXCEPTION,
        severity: "blocker",
        path: rel,
        message: exRead.error,
      });
      continue;
    }
    try {
      const rec = parseExceptionRecord(exRead.data, rel);
      exceptionsByArticleId.set(rec.articleId, rec);
    } catch (err) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_EXCEPTION,
        severity: "blocker",
        path: rel,
        message:
          err instanceof Error ? err.message : `Invalid exception ${rel}`,
      });
    }
  }

  // 5. records/changes/*.json
  const changeBatchesByPath = new Map<string, ChangeBatchRecord>();
  const changePaths = [...snapshot.files.keys()]
    .filter((p) => p.startsWith("records/changes/") && p.endsWith(".json"))
    .sort();
  for (const rel of changePaths) {
    const cbRead = readJsonFromSnapshot(snapshot, rel);
    if (cbRead.error) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: rel,
        message: cbRead.error,
      });
      continue;
    }
    const parsed = ChangeBatchRecordSchema.safeParse(cbRead.data);
    if (!parsed.success) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: rel,
        message: `Invalid change batch ${rel}: ${parsed.error.issues[0]?.message ?? "schema violation"}`,
      });
      continue;
    }
    if (libraryId && parsed.data.libraryId !== libraryId) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: rel,
        message: `Change batch ${rel} libraryId '${parsed.data.libraryId}' does not match '${libraryId}'`,
      });
      continue;
    }
    if (parsed.data.repositoryKind !== "knowledge") {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_CONFIG,
        severity: "blocker",
        path: rel,
        message: `Change batch ${rel} must have repositoryKind 'knowledge'`,
      });
      continue;
    }
    changeBatchesByPath.set(rel, parsed.data);
  }

  // 6. Scan content/ assets & articles
  const contentPaths = [...snapshot.files.keys()]
    .filter((p) => p.startsWith("content/"))
    .sort();

  const knownAssetsByPath = new Map(
    (identities?.assets ?? []).map((a) => [a.relativePath, a]),
  );
  const assetsByPath = new Map<string, LoadedAssetFile>();
  const retiredIds = new Set<string>(
    identities?.retiredArticles.map((r) => r.articleId) ?? [],
  );

  for (const rel of contentPaths) {
    if (rel.toLowerCase().endsWith(".md")) continue;
    const normalized = rel.normalize("NFC");
    try {
      validateRelativePosixPath(normalized, "assetPath");
    } catch (err) {
      blockers.push({
        code: isGroveError(err) ? err.code : GROVE_ERROR_CODES.INVALID_PATH,
        severity: "blocker",
        path: rel,
        message:
          err instanceof Error ? err.message : `Invalid asset path ${rel}`,
      });
      continue;
    }
    const bytes = snapshot.files.get(rel)!.readBytes();
    if (rel.toLowerCase().endsWith(".svg")) {
      const violations = validateSvgSafety(bytes.toString("utf8"), rel);
      for (const v of violations) {
        blockers.push({
          code: GROVE_ERROR_CODES.UNSAFE_CONTENT,
          severity: "blocker",
          path: rel,
          message: v,
        });
      }
    }
    const digest = computeAssetDigest(bytes);
    const resourceVersion = computeResourceVersion({ bytes });
    const dims = parseImageDimensions(bytes, normalized);
    const known = knownAssetsByPath.get(normalized);
    assetsByPath.set(normalized, {
      assetId: known?.assetId ?? `asset-${digest.slice(7, 19)}`,
      sourceRelativePath: normalized,
      absolutePath: normalized,
      digest,
      resourceVersion,
      ...(dims.width !== undefined ? { width: dims.width } : {}),
      ...(dims.height !== undefined ? { height: dims.height } : {}),
    });
  }

  const rawArticles: RawArticleSource[] = [];
  const rawArticleByPath = new Map<string, RawArticleSource>();
  const pathEntries: ArticlePathEntry[] = [];
  const seenIds = new Map<string, string>();
  const mdPaths = contentPaths.filter((p) => p.toLowerCase().endsWith(".md"));

  for (const rel of mdPaths) {
    const relNfc = rel.normalize("NFC");
    try {
      validateRelativePosixPath(relNfc, "articlePath");
    } catch (err) {
      blockers.push({
        code: isGroveError(err) ? err.code : GROVE_ERROR_CODES.INVALID_PATH,
        severity: "blocker",
        path: rel,
        message:
          err instanceof Error ? err.message : `Invalid article path ${rel}`,
      });
      continue;
    }
    const text = snapshot.files.get(rel)!.readBytes().toString("utf8");
    let data: unknown;
    let body: string;
    try {
      const split = splitFrontmatter(text, relNfc);
      data = split.data;
      body = split.body;
    } catch (err) {
      blockers.push({
        code: isGroveError(err)
          ? err.code
          : GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        severity: "blocker",
        path: relNfc,
        message:
          err instanceof Error
            ? err.message
            : `Malformed frontmatter in ${relNfc}`,
      });
      continue;
    }

    let fm;
    try {
      fm = parseFrontmatter(data, relNfc);
    } catch (err) {
      blockers.push({
        code: isGroveError(err)
          ? err.code
          : GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        severity: "blocker",
        path: relNfc,
        message:
          err instanceof Error
            ? err.message
            : `Invalid frontmatter in ${relNfc}`,
      });
      continue;
    }

    if (retiredIds.has(fm.id)) {
      blockers.push({
        code: GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        severity: "blocker",
        path: relNfc,
        articleId: fm.id,
        message: `Article ID '${fm.id}' in ${relNfc} collides with a retired article ID`,
      });
    }
    const prev = seenIds.get(fm.id);
    if (prev !== undefined) {
      blockers.push({
        code: GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        severity: "blocker",
        path: relNfc,
        articleId: fm.id,
        message: `Duplicate article ID '${fm.id}' in ${prev} and ${relNfc}`,
      });
    } else {
      seenIds.set(fm.id, relNfc);
    }

    const fileName = posix.basename(relNfc).toLowerCase();
    const isRootIndex = relNfc.toLowerCase() === "content/index.md";
    const isIndexFile = fileName === "index.md";
    const isHomeFeature = isRootIndex && fm.type === "index";
    const isCategoryIndex = isIndexFile && !isRootIndex && fm.type === "index";
    const isMediaDirectoryArticle =
      isIndexFile && !isRootIndex && fm.type !== "index";
    const categoryPath = deriveArticleCategoryPath(relNfc, fm.type);

    pathEntries.push({
      path: relNfc,
      type: fm.type,
      isMediaDirectoryArticle,
    });
    const src: RawArticleSource = {
      frontmatter: fm,
      bodyMarkdown: body,
      sourceRelativePath: relNfc,
      categoryPath,
      isHomeFeature,
      isCategoryIndex,
      isMediaDirectoryArticle,
    };
    rawArticles.push(src);
    rawArticleByPath.set(relNfc, src);
  }

  for (const issue of validateArticlePaths(pathEntries)) {
    blockers.push({
      code:
        issue.kind === "case-collision" ||
        issue.kind === "duplicate-path" ||
        issue.kind === "nfc-collision"
          ? GROVE_ERROR_CODES.PATH_COLLISION
          : GROVE_ERROR_CODES.INVALID_ARTICLE_LAYOUT,
      severity: "blocker",
      path: issue.paths.join(", "),
      message: issue.detail,
    });
  }

  // 7. Translation groups (D18 / D19 / D20)
  const byGroup = new Map<string, RawArticleSource[]>();
  for (const article of rawArticles) {
    const gid = article.frontmatter.translationGroupId;
    if (!gid) continue;
    const list = byGroup.get(gid) ?? [];
    list.push(article);
    byGroup.set(gid, list);
  }
  for (const [groupId, members] of byGroup) {
    const categories = new Set(members.map((m) => m.categoryPath));
    if (categories.size > 1) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
        severity: "blocker",
        message: `Translation group '${groupId}' spans multiple categories (${[...categories].sort().join(", ")})`,
        suggestion:
          "Keep all translations in one category and add a cross-category index entry instead of auto-moving existing articles.",
      });
    }
    const langs = new Set<string>();
    let primaries = 0;
    for (const m of members) {
      const lang = canonicalizeLanguageTag(m.frontmatter.language);
      if (langs.has(lang)) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
          severity: "blocker",
          path: m.sourceRelativePath,
          articleId: m.frontmatter.id,
          message: `Translation group '${groupId}' contains duplicate language '${lang}'`,
        });
      }
      langs.add(lang);
      if (m.frontmatter.translationPrimary === true) primaries += 1;
    }
    if (primaries !== 1) {
      blockers.push({
        code: GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
        severity: "blocker",
        message: `Translation group '${groupId}' must have exactly one primary version (found ${String(primaries)})`,
      });
    }
  }

  if (translations) {
    for (const grp of translations.groups) {
      const liveMembers = byGroup.get(grp.groupId);
      if (!liveMembers) {
        warnings.push({
          code: GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
          severity: "warning",
          path: "records/translations.json",
          message: `Translation group '${grp.groupId}' in translations.json has no matching published articles`,
        });
        continue;
      }
      const livePrimary = liveMembers.find(
        (m) => m.frontmatter.translationPrimary === true,
      );
      if (livePrimary && livePrimary.frontmatter.id !== grp.primaryArticleId) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
          severity: "blocker",
          path: "records/translations.json",
          message: `translations.json primaryArticleId '${grp.primaryArticleId}' disagrees with frontmatter primary '${livePrimary.frontmatter.id}' in group '${grp.groupId}'`,
        });
      }
    }
  }

  // 8. Pass 1: render every valid article (KaTeX, Mermaid, Shiki, complexFigures, safety, asset & link paths)
  const articlesById = new Map<string, ParsedArticleSummary>();
  const articlesByPath = new Map<string, ParsedArticleSummary>();
  const assetRefArticlesByPath = new Map<string, Set<string>>();

  const sectionMappingsByArticleId = new Map<string, SectionMappingEntry[]>();
  for (const mapping of identities?.sectionMappings ?? []) {
    const list = sectionMappingsByArticleId.get(mapping.articleId) ?? [];
    list.push(mapping);
    sectionMappingsByArticleId.set(mapping.articleId, list);
  }

  if (config) {
    for (const article of rawArticles) {
      const linkedTargetIds: string[] = [];
      const linkedAssets: LoadedAssetFile[] = [];
      const resolvedAssetPaths: string[] = [];
      const assetIdsSet = new Set<string>();
      const linkTargets: Array<{
        rawHref: string;
        targetRelPath: string | null;
        isAnchorOnly: boolean;
        fragment: string | null;
      }> = [];
      const perArticleIssues: CheckIssue[] = [];

      let rendered: RenderedMarkdownResult;
      try {
        rendered = renderMarkdownDocument(article.bodyMarkdown, {
          title: article.frontmatter.title,
          language: article.frontmatter.language,
          sourceRelativePath: article.sourceRelativePath,
          complexFigures: article.frontmatter.complexFigures,
          readingParameters: config.readingParameters,
          resolveHref: (rawHref: string) => {
            if (isExternalHref(rawHref)) {
              return { href: rawHref, isExternal: true };
            }
            const hashIdx = rawHref.indexOf("#");
            const pathPart = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
            const fragment = hashIdx >= 0 ? rawHref.slice(hashIdx + 1) : null;
            if (!pathPart) {
              linkTargets.push({
                rawHref,
                targetRelPath: article.sourceRelativePath,
                isAnchorOnly: true,
                fragment,
              });
              return { href: rawHref, isExternal: false };
            }
            let resolvedRel: string;
            try {
              resolvedRel = resolveSnapshotRelativePath(
                article.sourceRelativePath,
                pathPart,
              );
            } catch (err) {
              perArticleIssues.push({
                code: isGroveError(err)
                  ? err.code
                  : GROVE_ERROR_CODES.PATH_ESCAPE,
                severity: "blocker",
                path: article.sourceRelativePath,
                articleId: article.frontmatter.id,
                message:
                  err instanceof Error
                    ? err.message
                    : `Invalid link '${rawHref}'`,
              });
              return { href: "#invalid", isExternal: false };
            }
            const target = rawArticleByPath.get(resolvedRel);
            if (!target) {
              perArticleIssues.push({
                code: GROVE_ERROR_CODES.BROKEN_LINK,
                severity: "blocker",
                path: article.sourceRelativePath,
                articleId: article.frontmatter.id,
                message: `Broken relative link '${rawHref}' in ${article.sourceRelativePath}`,
              });
              return { href: "#broken", isExternal: false };
            }
            linkedTargetIds.push(target.frontmatter.id);
            linkTargets.push({
              rawHref,
              targetRelPath: resolvedRel,
              isAnchorOnly: false,
              fragment,
            });
            return {
              href: fragment
                ? `/a/${target.frontmatter.id}/#${encodeURIComponent(fragment)}`
                : `/a/${target.frontmatter.id}/`,
              isExternal: false,
            };
          },
          resolveAsset: (rawSrc: string) => {
            if (isExternalHref(rawSrc) || rawSrc.startsWith("data:")) {
              throw new GroveError(
                GROVE_ERROR_CODES.UNSAFE_CONTENT,
                `External or data image '${rawSrc}' is forbidden in ${article.sourceRelativePath}`,
                { field: "image" },
              );
            }
            const resolvedRel = resolveSnapshotRelativePath(
              article.sourceRelativePath,
              rawSrc,
            );
            const loaded = assetsByPath.get(resolvedRel);
            if (!loaded) {
              perArticleIssues.push({
                code: GROVE_ERROR_CODES.MISSING_ASSET,
                severity: "blocker",
                path: article.sourceRelativePath,
                articleId: article.frontmatter.id,
                message: `Missing local asset '${rawSrc}' in ${article.sourceRelativePath}`,
              });
              return { src: rawSrc };
            }
            resolvedAssetPaths.push(resolvedRel);
            const set =
              assetRefArticlesByPath.get(resolvedRel) ?? new Set<string>();
            set.add(article.frontmatter.id);
            assetRefArticlesByPath.set(resolvedRel, set);
            if (!assetIdsSet.has(loaded.assetId)) {
              assetIdsSet.add(loaded.assetId);
              linkedAssets.push(loaded);
            }
            return {
              src: `/_grove/assets/${loaded.sourceRelativePath.replace(/^content\//, "")}`,
              ...(loaded.width !== undefined ? { width: loaded.width } : {}),
              ...(loaded.height !== undefined ? { height: loaded.height } : {}),
            };
          },
        });
      } catch (err) {
        blockers.push({
          code: isGroveError(err) ? err.code : GROVE_ERROR_CODES.UNSAFE_CONTENT,
          severity: "blocker",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message:
            err instanceof Error
              ? err.message
              : `Failed to render ${article.sourceRelativePath}`,
        });
        blockers.push(...perArticleIssues);
        continue;
      }

      blockers.push(...perArticleIssues);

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
        resolvedLinkTargetIds: [...new Set(linkedTargetIds)].sort(),
        resolvedAssetIds: [...assetIdsSet].sort(),
      });
      const resourceVersion = computeCombinedResourceVersion(linkedAssets);

      const summary: ParsedArticleSummary = {
        source: article,
        rendered,
        contentVersion: versions.contentVersion,
        metaVersion: versions.metaVersion,
        resourceVersion,
        resolvedAssetPaths: [...new Set(resolvedAssetPaths)].sort(),
        resolvedLinkTargets: linkTargets,
      };
      articlesById.set(article.frontmatter.id, summary);
      articlesByPath.set(article.sourceRelativePath, summary);

      // Evaluate D17 / D37 reading budgets & exceptions.
      const budget = evaluateReadingBudget({
        articleId: article.frontmatter.id,
        type: article.frontmatter.type,
        language: article.frontmatter.language,
        readSeconds: rendered.readSeconds,
        isUncalibratedLanguage: rendered.isUncalibratedLanguage,
        contentVersion: versions.contentVersion,
        resourceVersion,
        readingParametersVersion: config.readingParameters.version,
        libraryId: config.libraryId,
        indexGroupEntryCounts: rendered.indexGroupEntryCounts,
        referenceSections: rendered.referenceSections,
        glossaryEntryCount: rendered.glossaryEntryCount,
        faqEntryCount: rendered.faqEntryCount,
        exception: exceptionsByArticleId.get(article.frontmatter.id) ?? null,
      });
      for (const w of budget.warnings) {
        warnings.push({
          code: w.code,
          severity: "warning",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message: w.message,
        });
      }
      for (const b of budget.blockers) {
        blockers.push({
          code: b.code,
          severity: "blocker",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message: b.message,
        });
      }
    }
  }

  // Warn on orphan exception records referencing unknown articles.
  for (const [exArticleId] of exceptionsByArticleId) {
    if (!seenIds.has(exArticleId)) {
      warnings.push({
        code: GROVE_ERROR_CODES.INVALID_EXCEPTION,
        severity: "warning",
        path: `records/exceptions/${exArticleId}.json`,
        articleId: exArticleId,
        message: `Exception record references unknown articleId '${exArticleId}'`,
      });
    }
  }

  // Pass 2: validate #fragment references against target headings & sectionMappings (D25)
  for (const summary of articlesByPath.values()) {
    for (const link of summary.resolvedLinkTargets) {
      if (!link.fragment || !link.targetRelPath) continue;
      let decoded: string;
      try {
        decoded = decodeURIComponent(link.fragment);
      } catch {
        blockers.push({
          code: GROVE_ERROR_CODES.BROKEN_LINK,
          severity: "blocker",
          path: summary.source.sourceRelativePath,
          articleId: summary.source.frontmatter.id,
          message: `Malformed fragment '#${link.fragment}' in link '${link.rawHref}'`,
        });
        continue;
      }
      if (!decoded || decoded === "top") continue;
      const target = articlesByPath.get(link.targetRelPath);
      if (!target) continue;
      const anchors = new Set(target.rendered.headings.map((h) => h.anchor));
      if (anchors.has(decoded)) continue;
      const mappings =
        sectionMappingsByArticleId.get(target.source.frontmatter.id) ?? [];
      const mapped = mappings.find((m) => m.oldFragment === decoded);
      if (mapped && anchors.has(mapped.newFragment)) continue;
      blockers.push({
        code: GROVE_ERROR_CODES.BROKEN_LINK,
        severity: "blocker",
        path: summary.source.sourceRelativePath,
        articleId: summary.source.frontmatter.id,
        message: `Unresolved fragment '#${decoded}' in link '${link.rawHref}' (add an explicit sectionMappings entry or fix heading anchor)`,
      });
    }
  }

  // 9. Validate explicit relations (self-links, duplicates, missing targets, prerequisite cycles)
  const prereqAdj = new Map<string, string[]>();
  for (const article of rawArticles) {
    const seenRel = new Set<string>();
    const prereqs: string[] = [];
    for (const rel of article.frontmatter.relations) {
      if (rel.target === article.frontmatter.id) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_RELATION,
          severity: "blocker",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message: `Self-referencing '${rel.kind}' relation in '${article.frontmatter.id}'`,
        });
        continue;
      }
      const key = `${rel.kind}:${rel.target}`;
      if (seenRel.has(key)) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_RELATION,
          severity: "blocker",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message: `Duplicate '${rel.kind}' relation to '${rel.target}' in '${article.frontmatter.id}'`,
        });
        continue;
      }
      seenRel.add(key);
      if (!seenIds.has(rel.target)) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_RELATION,
          severity: "blocker",
          path: article.sourceRelativePath,
          articleId: article.frontmatter.id,
          message: `Relation '${rel.kind}' targets unknown article '${rel.target}' in '${article.frontmatter.id}'`,
        });
        continue;
      }
      if (rel.kind === "prerequisites") prereqs.push(rel.target);
    }
    if (prereqs.length > 0) prereqAdj.set(article.frontmatter.id, prereqs);
  }

  // DFS cycle warning strictly on `prerequisites` graph (ordinary cross-links may cycle).
  const color = new Map<string, 0 | 1 | 2>();
  const reportedCycles = new Set<string>();
  const stack: string[] = [];
  const dfsPrereq = (node: string): void => {
    color.set(node, 1);
    stack.push(node);
    for (const next of prereqAdj.get(node) ?? []) {
      const state = color.get(next) ?? 0;
      if (state === 1) {
        const cycleStart = stack.indexOf(next);
        const cycle = [...stack.slice(cycleStart), next];
        const key = [...cycle].sort().join("->");
        if (!reportedCycles.has(key)) {
          reportedCycles.add(key);
          warnings.push({
            code: GROVE_ERROR_CODES.INVALID_RELATION,
            severity: "warning",
            articleId: node,
            message: `Prerequisite cycle detected: ${cycle.join(" -> ")}`,
          });
        }
      } else if (state === 0) {
        dfsPrereq(next);
      }
    }
    stack.pop();
    color.set(node, 2);
  };
  for (const node of [...prereqAdj.keys()].sort()) {
    if ((color.get(node) ?? 0) === 0) dfsPrereq(node);
  }

  // 10. Validate retired article records
  if (identities) {
    for (const ret of identities.retiredArticles) {
      const expectedUrl = `/a/${ret.articleId}/`;
      if (ret.formerUrl !== expectedUrl) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_CONFIG,
          severity: "blocker",
          path: "records/identities.json",
          articleId: ret.articleId,
          message: `Retired article '${ret.articleId}' formerUrl '${ret.formerUrl}' must equal '${expectedUrl}'`,
        });
      }
      if (ret.replacementArticleId && !seenIds.has(ret.replacementArticleId)) {
        blockers.push({
          code: GROVE_ERROR_CODES.BROKEN_LINK,
          severity: "blocker",
          path: "records/identities.json",
          articleId: ret.articleId,
          message: `Retired article '${ret.articleId}' replacementArticleId '${ret.replacementArticleId}' does not exist among published articles`,
        });
      }
    }
  }

  return {
    libraryId,
    config,
    identities,
    translations,
    changeBatchesByPath,
    exceptionsByArticleId,
    assetsByPath,
    articlesById,
    articlesByPath,
    assetRefArticlesByPath,
    checkedArticles: rawArticles.length,
    warnings,
    blockers,
  };
}

interface StagedChangeEntry {
  readonly status: "A" | "M" | "D" | "R" | "C" | "T";
  readonly oldPath?: string;
  readonly path: string;
}

function readStagedChanges(
  libraryDir: string,
  hasHead: boolean,
  stagedSnapshot: LibrarySnapshot,
): readonly StagedChangeEntry[] {
  if (!hasHead) {
    // Unborn HEAD: every staged file in the index is Added.
    return [...stagedSnapshot.files.keys()].sort().map((path) => ({
      status: "A" as const,
      path,
    }));
  }
  const raw = runGit(libraryDir, [
    "diff",
    "--cached",
    "--name-status",
    "-M",
    "-z",
  ]);
  const tokens = raw.toString("utf8").split("\0");
  const out: StagedChangeEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i];
    if (!code) continue;
    const ch = code[0] as StagedChangeEntry["status"];
    if (ch === "R" || ch === "C") {
      const oldPath = tokens[i + 1] ?? "";
      const newPath = tokens[i + 2] ?? "";
      i += 2;
      if (newPath) out.push({ status: ch, oldPath, path: newPath });
    } else {
      const path = tokens[i + 1] ?? "";
      i += 1;
      if (path) out.push({ status: ch, path });
    }
  }
  return out;
}

function collectCurrentBatchEvents(
  stagedChanges: readonly StagedChangeEntry[],
  stagedAnalysis: SnapshotAnalysis,
  headAnalysis: SnapshotAnalysis | null,
): ChangeBatchRecord["events"] {
  const events: ChangeBatchRecord["events"] = [];
  for (const ch of stagedChanges) {
    if (!ch.path.startsWith("records/changes/") || !ch.path.endsWith(".json")) {
      continue;
    }
    if (ch.status === "D") continue;
    const batch = stagedAnalysis.changeBatchesByPath.get(ch.path);
    if (!batch) continue;
    const prevBatch = headAnalysis?.changeBatchesByPath.get(ch.path);
    if (!prevBatch) {
      events.push(...batch.events);
    } else {
      const prevById = new Map(
        prevBatch.events.map((e) => [e.eventId, JSON.stringify(e)]),
      );
      for (const ev of batch.events) {
        if (prevById.get(ev.eventId) !== JSON.stringify(ev)) {
          events.push(ev);
        }
      }
    }
  }
  return events;
}

function verifyProposedEventCoverage(
  libraryDir: string,
  hasHead: boolean,
  stagedSnapshot: LibrarySnapshot,
  stagedAnalysis: SnapshotAnalysis,
  headAnalysis: SnapshotAnalysis | null,
): readonly CheckIssue[] {
  const issues: CheckIssue[] = [];
  const changes = readStagedChanges(libraryDir, hasHead, stagedSnapshot);
  const batchEvents = collectCurrentBatchEvents(
    changes,
    stagedAnalysis,
    headAnalysis,
  );

  // Pair deleted/added articles by articleId when Git didn't detect a rename (e.g. rewritten links).
  const headById =
    headAnalysis?.articlesById ?? new Map<string, ParsedArticleSummary>();
  const stagedById = stagedAnalysis.articlesById;
  const changedMdPaths = new Set(
    changes
      .filter(
        (ch) =>
          ch.path.startsWith("content/") &&
          ch.path.toLowerCase().endsWith(".md"),
      )
      .flatMap((ch) => (ch.oldPath ? [ch.oldPath, ch.path] : [ch.path])),
  );

  // Check staged asset replacements / modifications FIRST (D36: resolve ALL referring articles!).
  const coveredByAssetEvent = new Set<string>();
  for (const ch of changes) {
    if (
      !ch.path.startsWith("content/") ||
      ch.path.toLowerCase().endsWith(".md")
    ) {
      continue;
    }
    const stagedAsset = stagedAnalysis.assetsByPath.get(ch.path);
    const headAsset = headAnalysis?.assetsByPath.get(ch.oldPath ?? ch.path);

    if (
      ch.status === "M" ||
      (headAsset && stagedAsset && headAsset.digest !== stagedAsset.digest)
    ) {
      const affected = new Set<string>();
      for (const id of stagedAnalysis.assetRefArticlesByPath.get(ch.path) ??
        []) {
        affected.add(id);
      }
      for (const id of headAnalysis?.assetRefArticlesByPath.get(
        ch.oldPath ?? ch.path,
      ) ?? []) {
        affected.add(id);
      }
      for (const rec of stagedAnalysis.identities?.assets ?? []) {
        if (rec.relativePath === ch.path) {
          for (const id of rec.referringArticleIds) affected.add(id);
        }
      }
      const affectedList = [...affected].sort();
      const assetId = stagedAsset?.assetId ?? headAsset?.assetId;
      const assetEvents = batchEvents.filter(
        (ev) =>
          ev.subjectType === "asset" &&
          (assetId ? ev.subjectId === assetId : true) &&
          ev.promotesReaderUpdate === true,
      );
      const covered = new Set<string>();
      for (const ev of assetEvents) {
        for (const id of ev.affectedArticleIds) {
          covered.add(id);
          coveredByAssetEvent.add(id);
        }
      }
      // Also allow per-article Updated/Corrected events with promotesReaderUpdate: true.
      for (const id of affectedList) {
        if (
          batchEvents.some(
            (ev) =>
              ev.subjectId === id &&
              (ev.kind === "Updated" || ev.kind === "Corrected") &&
              ev.promotesReaderUpdate === true &&
              ev.affectedArticleIds.includes(id),
          )
        ) {
          covered.add(id);
        }
      }
      const missingIds = affectedList.filter((id) => !covered.has(id));
      if (
        assetEvents.length === 0 &&
        missingIds.length === affectedList.length
      ) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: ch.path,
          message: `Replaced asset '${ch.path}' lacks a current-batch event with promotesReaderUpdate: true covering [${affectedList.join(", ")}]`,
        });
      } else if (missingIds.length > 0) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: ch.path,
          message: `Replaced asset '${ch.path}' event omits affected article(s): ${missingIds.join(", ")}`,
        });
      }
    }
  }

  // Check staged articles against HEAD baseline.
  for (const [articleId, stagedArt] of stagedById) {
    const headArt = headById.get(articleId);
    if (!headArt) {
      const matching = batchEvents.filter(
        (ev) =>
          (ev.subjectType === "article" || ev.subjectType === "index") &&
          ev.subjectId === articleId &&
          ev.kind === "Added" &&
          ev.affectedArticleIds.includes(articleId),
      );
      if (matching.length === 0) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: stagedArt.source.sourceRelativePath,
          articleId,
          message: `Added article '${articleId}' lacks a current-batch 'Added' event in records/changes/`,
        });
      }
      continue;
    }

    const pathChanged =
      headArt.source.sourceRelativePath !== stagedArt.source.sourceRelativePath;
    const contentChanged = headArt.contentVersion !== stagedArt.contentVersion;
    const metaChanged = headArt.metaVersion !== stagedArt.metaVersion;
    if (!pathChanged && !contentChanged && !metaChanged) continue;

    // If the Markdown file itself was untouched and its derived contentVersion changed
    // solely due to a replaced shared asset already covered by an asset event, do not
    // require a duplicate per-article event.
    if (
      !pathChanged &&
      !metaChanged &&
      !changedMdPaths.has(stagedArt.source.sourceRelativePath) &&
      coveredByAssetEvent.has(articleId)
    ) {
      continue;
    }

    const matching = batchEvents.filter(
      (ev) =>
        (ev.subjectType === "article" || ev.subjectType === "index") &&
        ev.subjectId === articleId &&
        ev.affectedArticleIds.includes(articleId),
    );
    if (matching.length === 0) {
      issues.push({
        code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
        severity: "blocker",
        path: stagedArt.source.sourceRelativePath,
        articleId,
        message: `Changed article '${articleId}' lacks a current-batch change event in records/changes/`,
      });
      continue;
    }

    if (contentChanged) {
      const promotes = matching.some(
        (ev) =>
          (ev.kind === "Updated" || ev.kind === "Corrected") &&
          ev.promotesReaderUpdate === true,
      );
      if (!promotes) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: stagedArt.source.sourceRelativePath,
          articleId,
          message: `Body edit for '${articleId}' must record an Updated/Corrected event with promotesReaderUpdate: true`,
        });
      }
    } else if (pathChanged && !metaChanged) {
      const hasMove = matching.some((ev) => ev.kind === "Moved");
      const wronglyPromotes = matching.some(
        (ev) => ev.promotesReaderUpdate === true,
      );
      if (!hasMove) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: stagedArt.source.sourceRelativePath,
          articleId,
          message: `Move-only change for '${articleId}' must record a 'Moved' event`,
        });
      }
      if (wronglyPromotes) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: stagedArt.source.sourceRelativePath,
          articleId,
          message: `Move-only change for '${articleId}' must keep promotesReaderUpdate: false`,
        });
      }
    } else if (metaChanged && !contentChanged) {
      const wronglyPromotes = matching.some(
        (ev) => ev.promotesReaderUpdate === true,
      );
      if (wronglyPromotes) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: stagedArt.source.sourceRelativePath,
          articleId,
          message: `Metadata/recommendation-only edit for '${articleId}' must keep promotesReaderUpdate: false`,
        });
      }
    }
  }

  // Deleted / retired articles.
  for (const [articleId, headArt] of headById) {
    if (stagedById.has(articleId)) continue;
    const matching = batchEvents.filter(
      (ev) =>
        (ev.subjectType === "article" || ev.subjectType === "index") &&
        ev.subjectId === articleId &&
        ev.kind === "Archived",
    );
    if (matching.length === 0) {
      issues.push({
        code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
        severity: "blocker",
        path: headArt.source.sourceRelativePath,
        articleId,
        message: `Removed article '${articleId}' lacks a current-batch 'Archived' event in records/changes/`,
      });
    }
  }

  // Config & exception changes.
  for (const ch of changes) {
    if (ch.path === "knowledge.config.json" && hasHead) {
      const ok = batchEvents.some((ev) => ev.subjectType === "config");
      if (!ok) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: ch.path,
          message:
            "Modified knowledge.config.json lacks a current-batch 'config' event in records/changes/",
        });
      }
    } else if (
      ch.path.startsWith("records/exceptions/") &&
      ch.path.endsWith(".json")
    ) {
      const exId = posix.basename(ch.path, ".json");
      const ok = batchEvents.some(
        (ev) =>
          ev.subjectType === "exception" &&
          (ev.subjectId === exId || ev.affectedArticleIds.includes(exId)),
      );
      if (!ok) {
        issues.push({
          code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
          severity: "blocker",
          path: ch.path,
          message: `Changed exception '${ch.path}' lacks a current-batch 'exception' event in records/changes/`,
        });
      }
    }
  }

  return issues;
}

function checkDraftsAgainstPublished(
  snapshot: LibrarySnapshot,
  published: SnapshotAnalysis,
): CheckLibraryResult {
  const warnings: CheckIssue[] = [];
  const blockers: CheckIssue[] = [];
  const draftPaths = [...snapshot.files.keys()]
    .filter((p) => p.startsWith("drafts/") && p.toLowerCase().endsWith(".md"))
    .sort();

  const publishedIds = new Set(published.articlesById.keys());
  const retiredIds = new Set(
    published.identities?.retiredArticles.map((r) => r.articleId) ?? [],
  );
  const config = published.config;
  if (!config) {
    return {
      ok: false,
      scope: "draft",
      libraryId: null,
      checkedArticles: 0,
      warnings,
      blockers: published.blockers,
    };
  }

  // Collect all known draft IDs so cross-draft links/relations can be checked cleanly.
  const draftIds = new Set<string>();
  const draftParsed: Array<{
    readonly rel: string;
    readonly fm: ReturnType<typeof parseFrontmatter>;
    readonly body: string;
  }> = [];

  for (const rel of draftPaths) {
    const relNfc = rel.normalize("NFC");
    const text = snapshot.files.get(rel)!.readBytes().toString("utf8");
    try {
      const { data, body } = splitFrontmatter(text, relNfc);
      const fm = parseFrontmatter(data, relNfc);
      draftParsed.push({ rel: relNfc, fm, body });
      draftIds.add(fm.id);
    } catch (err) {
      blockers.push({
        code: isGroveError(err)
          ? err.code
          : GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        severity: "blocker",
        path: relNfc,
        message:
          err instanceof Error
            ? err.message
            : `Invalid draft frontmatter in ${relNfc}`,
      });
    }
  }

  for (const draft of draftParsed) {
    const { rel, fm, body } = draft;
    if (publishedIds.has(fm.id) || retiredIds.has(fm.id)) {
      blockers.push({
        code: GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        severity: "blocker",
        path: rel,
        articleId: fm.id,
        message: `Draft ID '${fm.id}' collides with an existing published or retired article ID`,
      });
    }

    const perIssues: CheckIssue[] = [];
    const linkedAssets: LoadedAssetFile[] = [];
    const assetIds = new Set<string>();
    const linkedTargets: string[] = [];

    let rendered: RenderedMarkdownResult;
    try {
      rendered = renderMarkdownDocument(body, {
        title: fm.title,
        language: fm.language,
        sourceRelativePath: rel,
        complexFigures: fm.complexFigures,
        readingParameters: config.readingParameters,
        resolveHref: (rawHref: string) => {
          if (isExternalHref(rawHref)) {
            return { href: rawHref, isExternal: true };
          }
          const pathPart = rawHref.split("#")[0] ?? "";
          if (!pathPart) return { href: rawHref, isExternal: false };
          let resolvedRel: string;
          try {
            resolvedRel = resolveSnapshotRelativePath(rel, pathPart);
          } catch (err) {
            perIssues.push({
              code: isGroveError(err)
                ? err.code
                : GROVE_ERROR_CODES.PATH_ESCAPE,
              severity: "blocker",
              path: rel,
              articleId: fm.id,
              message:
                err instanceof Error
                  ? err.message
                  : `Invalid link '${rawHref}'`,
            });
            return { href: "#invalid", isExternal: false };
          }
          const targetPub = published.articlesByPath.get(resolvedRel);
          const targetDraft = draftPaths.includes(resolvedRel);
          if (!targetPub && !targetDraft) {
            perIssues.push({
              code: GROVE_ERROR_CODES.BROKEN_LINK,
              severity: "blocker",
              path: rel,
              articleId: fm.id,
              message: `Broken relative link '${rawHref}' in draft ${rel}`,
            });
            return { href: "#broken", isExternal: false };
          }
          if (targetPub) linkedTargets.push(targetPub.source.frontmatter.id);
          return { href: "#draft-link", isExternal: false };
        },
        resolveAsset: (rawSrc: string) => {
          if (isExternalHref(rawSrc) || rawSrc.startsWith("data:")) {
            throw new GroveError(
              GROVE_ERROR_CODES.UNSAFE_CONTENT,
              `External or data image '${rawSrc}' is forbidden in draft ${rel}`,
              { field: "image" },
            );
          }
          const resolvedRel = resolveSnapshotRelativePath(rel, rawSrc);
          const fileEntry = snapshot.files.get(resolvedRel);
          const pubAsset = published.assetsByPath.get(resolvedRel);
          if (!fileEntry && !pubAsset) {
            perIssues.push({
              code: GROVE_ERROR_CODES.MISSING_ASSET,
              severity: "blocker",
              path: rel,
              articleId: fm.id,
              message: `Missing local asset '${rawSrc}' in draft ${rel}`,
            });
            return { src: rawSrc };
          }
          if (pubAsset && !assetIds.has(pubAsset.assetId)) {
            assetIds.add(pubAsset.assetId);
            linkedAssets.push(pubAsset);
          } else if (fileEntry) {
            const bytes = fileEntry.readBytes();
            const digest = computeAssetDigest(bytes);
            const loaded: LoadedAssetFile = {
              assetId: `asset-${digest.slice(7, 19)}`,
              sourceRelativePath: resolvedRel,
              absolutePath: resolvedRel,
              digest,
              resourceVersion: computeResourceVersion({ bytes }),
            };
            if (!assetIds.has(loaded.assetId)) {
              assetIds.add(loaded.assetId);
              linkedAssets.push(loaded);
            }
          }
          return { src: rawSrc };
        },
      });
    } catch (err) {
      blockers.push({
        code: isGroveError(err) ? err.code : GROVE_ERROR_CODES.UNSAFE_CONTENT,
        severity: "blocker",
        path: rel,
        articleId: fm.id,
        message:
          err instanceof Error ? err.message : `Failed to render draft ${rel}`,
      });
      blockers.push(...perIssues);
      continue;
    }

    blockers.push(...perIssues);

    const versions = computeVersionsForArticle({
      title: fm.title,
      summary: fm.summary,
      tags: fm.tags,
      aliases: fm.aliases,
      relations: fm.relations,
      labels: fm.labels,
      canonicalBodyText: rendered.canonicalBodyText,
      headings: rendered.headingVersionEntries,
      footnotes: rendered.footnoteVersionEntries,
      codeBlocks: rendered.codeBlockEntries,
      mathBlocks: rendered.mathBlockEntries,
      resolvedLinkTargetIds: [...new Set(linkedTargets)].sort(),
      resolvedAssetIds: [...assetIds].sort(),
    });
    const resourceVersion = computeCombinedResourceVersion(linkedAssets);

    const budget = evaluateReadingBudget({
      articleId: fm.id,
      type: fm.type,
      language: fm.language,
      readSeconds: rendered.readSeconds,
      isUncalibratedLanguage: rendered.isUncalibratedLanguage,
      contentVersion: versions.contentVersion,
      resourceVersion,
      readingParametersVersion: config.readingParameters.version,
      libraryId: config.libraryId,
      indexGroupEntryCounts: rendered.indexGroupEntryCounts,
      referenceSections: rendered.referenceSections,
      glossaryEntryCount: rendered.glossaryEntryCount,
      faqEntryCount: rendered.faqEntryCount,
      exception: published.exceptionsByArticleId.get(fm.id) ?? null,
    });
    for (const w of budget.warnings) {
      warnings.push({
        code: w.code,
        severity: "warning",
        path: rel,
        articleId: fm.id,
        message: w.message,
      });
    }
    for (const b of budget.blockers) {
      blockers.push({
        code: b.code,
        severity: "blocker",
        path: rel,
        articleId: fm.id,
        message: b.message,
      });
    }

    for (const r of fm.relations) {
      if (r.target === fm.id) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_RELATION,
          severity: "blocker",
          path: rel,
          articleId: fm.id,
          message: `Self-referencing relation '${r.kind}' in draft '${fm.id}'`,
        });
      } else if (!publishedIds.has(r.target) && !draftIds.has(r.target)) {
        blockers.push({
          code: GROVE_ERROR_CODES.INVALID_RELATION,
          severity: "blocker",
          path: rel,
          articleId: fm.id,
          message: `Relation '${r.kind}' in draft '${fm.id}' targets unknown article '${r.target}'`,
        });
      }
    }
  }

  return {
    ok: blockers.length === 0,
    scope: "draft",
    libraryId: config.libraryId,
    checkedArticles: draftPaths.length,
    warnings,
    blockers,
  };
}

/**
 * Offline Grove library checker supporting:
 * - `published`: full validation of `knowledge.config.json`, `content/`, and `records/`
 * - `proposed`: validates EXACT staged Git index bytes (supports unborn `HEAD`) plus D36/F02 current-batch event coverage
 * - `draft`: read-only preflight of `drafts/` against published `content/` without leaking drafts into published builds
 */
export function checkKnowledgeLibrary(
  options: CheckKnowledgeLibraryOptions,
): CheckLibraryResult {
  const { libraryDir, scope } = options;

  if (scope === "proposed") {
    const absRoot = resolve(libraryDir);
    const hasHead = hasGitHead(absRoot);
    const stagedSnapshot = buildGitIndexSnapshot(absRoot);
    const stagedAnalysis = analyzeSnapshot(stagedSnapshot);
    const headAnalysis = hasHead
      ? analyzeSnapshot(buildGitHeadSnapshot(absRoot))
      : null;

    const eventIssues = verifyProposedEventCoverage(
      absRoot,
      hasHead,
      stagedSnapshot,
      stagedAnalysis,
      headAnalysis,
    );
    const blockers = [...stagedAnalysis.blockers, ...eventIssues];
    return {
      ok: blockers.length === 0,
      scope,
      libraryId: stagedAnalysis.libraryId,
      checkedArticles: stagedAnalysis.checkedArticles,
      warnings: stagedAnalysis.warnings,
      blockers,
    };
  }

  const diskSnapshot = buildDiskSnapshot(libraryDir);
  const publishedAnalysis = analyzeSnapshot(diskSnapshot);

  if (scope === "draft") {
    return checkDraftsAgainstPublished(diskSnapshot, publishedAnalysis);
  }

  return {
    ok: publishedAnalysis.blockers.length === 0,
    scope: "published",
    libraryId: publishedAnalysis.libraryId,
    checkedArticles: publishedAnalysis.checkedArticles,
    warnings: publishedAnalysis.warnings,
    blockers: publishedAnalysis.blockers,
  };
}

export interface PublishedBuildCheckResult {
  readonly check: CheckLibraryResult;
  readonly library?: LoadedKnowledgeLibrary;
}

/**
 * Validates the published library once and builds a reusable `LoadedKnowledgeLibrary`
 * from the same snapshot analysis so `buildStaticSite` avoids re-traversing disk,
 * re-parsing frontmatter/JSON records, and re-hashing assets.
 */
export function checkPublishedLibraryForBuild(
  libraryDir: string,
): PublishedBuildCheckResult {
  const absRoot = resolve(libraryDir);
  const diskSnapshot = buildDiskSnapshot(libraryDir);
  const publishedAnalysis = analyzeSnapshot(diskSnapshot);
  const check: CheckLibraryResult = {
    ok: publishedAnalysis.blockers.length === 0,
    scope: "published",
    libraryId: publishedAnalysis.libraryId,
    checkedArticles: publishedAnalysis.checkedArticles,
    warnings: publishedAnalysis.warnings,
    blockers: publishedAnalysis.blockers,
  };

  if (
    !check.ok ||
    publishedAnalysis.config === null ||
    diskSnapshot.realRootDir === null
  ) {
    return { check };
  }

  const articles = [...publishedAnalysis.articlesByPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, summary]) => summary.source);

  const changeBatches = [...publishedAnalysis.changeBatchesByPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, batch]) => batch);

  const sectionMappingsByArticleId = new Map<string, SectionMappingEntry[]>();
  for (const mapping of publishedAnalysis.identities?.sectionMappings ?? []) {
    const list = sectionMappingsByArticleId.get(mapping.articleId) ?? [];
    list.push(mapping);
    sectionMappingsByArticleId.set(mapping.articleId, list);
  }

  const library: LoadedKnowledgeLibrary = {
    rootDir: absRoot,
    realRootDir: diskSnapshot.realRootDir,
    config: publishedAnalysis.config,
    articles,
    identities: publishedAnalysis.identities,
    translations: publishedAnalysis.translations,
    changeBatches,
    exceptionsByArticleId: publishedAnalysis.exceptionsByArticleId,
    assetByRelativePath: publishedAnalysis.assetsByPath,
    sectionMappingsByArticleId,
  };

  return { check, library };
}
