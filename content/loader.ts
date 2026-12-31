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
import { parse as parseYaml } from "yaml";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  canonicalizeLanguageTag,
  computeAssetDigest,
  computeContentVersion,
  computeMetaVersion,
  computeResourceVersion,
  deriveArticleCategoryPath,
  validateArticlePaths,
  validateRelativePosixPath,
  type ArticlePathEntry,
  type AssetReference,
  type LibraryConfig,
  type SectionMappingEntry,
} from "../core/index.js";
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
  type ValidatedFrontmatter,
} from "./schemas.js";

export interface RawArticleSource {
  readonly frontmatter: ValidatedFrontmatter;
  readonly bodyMarkdown: string;
  readonly sourceRelativePath: string;
  readonly categoryPath: string;
  readonly isHomeFeature: boolean;
  readonly isCategoryIndex: boolean;
  readonly isMediaDirectoryArticle: boolean;
}

export interface LoadedAssetFile {
  readonly assetId: string;
  readonly sourceRelativePath: string;
  readonly absolutePath: string;
  readonly digest: string;
  readonly resourceVersion: string;
  readonly width?: number;
  readonly height?: number;
}

export interface LoadedKnowledgeLibrary {
  readonly rootDir: string;
  readonly realRootDir: string;
  readonly config: LibraryConfig;
  readonly articles: readonly RawArticleSource[];
  readonly identities: IdentitiesRecord | null;
  readonly translations: TranslationsRecord | null;
  readonly changeBatches: readonly ChangeBatchRecord[];
  readonly exceptionsByArticleId: ReadonlyMap<string, ExceptionRecord>;
  readonly assetByRelativePath: ReadonlyMap<string, LoadedAssetFile>;
  readonly sectionMappingsByArticleId: ReadonlyMap<
    string,
    readonly SectionMappingEntry[]
  >;
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function isInsideRealRoot(realRoot: string, candidateReal: string): boolean {
  const rel = relative(realRoot, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function assertContainedRealPath(
  realRoot: string,
  targetPath: string,
  label: string,
): string {
  let realTarget: string;
  try {
    realTarget = realpathSync(targetPath);
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.MISSING_ASSET,
      `Missing target for ${label}`,
      { field: label, cause: err },
    );
  }
  if (!isInsideRealRoot(realRoot, realTarget)) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      `Path escapes library root for ${label}`,
      { field: label },
    );
  }
  return realTarget;
}

export function parseImageDimensions(
  bytes: Buffer,
  relativePath: string,
): { readonly width?: number; readonly height?: number } {
  const lower = relativePath.toLowerCase();
  if (lower.endsWith(".svg")) {
    const text = bytes.toString("utf8");
    const svgTag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
    const viewBoxMatch =
      /\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(
        svgTag,
      );
    const widthMatch = /\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(
      svgTag,
    );
    const heightMatch = /\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(
      svgTag,
    );
    const w = widthMatch?.[1]
      ? Number(widthMatch[1])
      : viewBoxMatch?.[1]
        ? Number(viewBoxMatch[1])
        : undefined;
    const h = heightMatch?.[1]
      ? Number(heightMatch[1])
      : viewBoxMatch?.[2]
        ? Number(viewBoxMatch[2])
        : undefined;
    if (
      w !== undefined &&
      h !== undefined &&
      Number.isFinite(w) &&
      Number.isFinite(h) &&
      w > 0 &&
      h > 0
    ) {
      return { width: w, height: h };
    }
    return {};
  }

  // PNG IHDR dimensions at byte offsets 16..24.
  if (
    lower.endsWith(".png") &&
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF87a / GIF89a logical screen descriptor at offsets 6..10.
  if (
    lower.endsWith(".gif") &&
    bytes.length >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    const width = bytes.readUInt16LE(6);
    const height = bytes.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG SOF0/SOF1/SOF2/... markers.
  if (
    (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) &&
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8
  ) {
    let offset = 2;
    while (offset + 1 < bytes.length) {
      while (offset < bytes.length && bytes[offset] !== 0xff) offset++;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset]!;
      offset++;
      // EOI or SOS: stop scanning.
      if (marker === 0xd9 || marker === 0xda) break;
      // Standalone markers with no length payload.
      if (
        marker === 0x00 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd8)
      ) {
        continue;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = bytes.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7 && offset + 7 <= bytes.length) {
        const height = bytes.readUInt16BE(offset + 3);
        const width = bytes.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      offset += segLen;
    }
  }

  // WebP RIFF container (VP8 lossy, VP8L lossless, VP8X extended).
  if (
    lower.endsWith(".webp") &&
    bytes.length >= 16 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunkType = bytes.toString("ascii", 12, 16);
    if (
      chunkType === "VP8 " &&
      bytes.length >= 30 &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      const width = bytes.readUInt16LE(26) & 0x3fff;
      const height = bytes.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    } else if (
      chunkType === "VP8L" &&
      bytes.length >= 25 &&
      bytes[20] === 0x2f
    ) {
      const bits = bytes.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height };
    } else if (chunkType === "VP8X" && bytes.length >= 30) {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      if (width > 0 && height > 0) return { width, height };
    }
  }

  return {};
}

export function splitFrontmatter(
  rawText: string,
  sourcePath: string,
): { readonly data: unknown; readonly body: string } {
  const normalized = rawText.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (!normalized.startsWith("---\n")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_FRONTMATTER,
      `Missing YAML frontmatter in ${sourcePath}`,
      { field: "frontmatter" },
    );
  }
  let endIdx = normalized.indexOf("\n---\n", 4);
  let bodyStart = endIdx + 5;
  if (endIdx === -1 && normalized.endsWith("\n---")) {
    endIdx = normalized.length - 4;
    bodyStart = normalized.length;
  }
  if (endIdx === -1) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_FRONTMATTER,
      `Unclosed YAML frontmatter in ${sourcePath}`,
      { field: "frontmatter" },
    );
  }
  const yamlText = normalized.slice(4, endIdx);
  const body = normalized.slice(bodyStart);
  let data: unknown;
  try {
    data = parseYaml(yamlText);
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_FRONTMATTER,
      `Malformed YAML frontmatter in ${sourcePath}`,
      { field: "frontmatter", cause: err },
    );
  }
  return { data, body };
}

function collectFilesRecursive(
  realRoot: string,
  dirPath: string,
  results: string[],
  visitedRealDirs: Set<string> = new Set(),
): void {
  if (!existsSync(dirPath)) return;
  const realDir = assertContainedRealPath(
    realRoot,
    dirPath,
    toPosix(relative(realRoot, dirPath)),
  );
  if (visitedRealDirs.has(realDir)) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      `Directory symlink cycle detected at ${toPosix(relative(realRoot, dirPath))}`,
      { field: "path" },
    );
  }
  visitedRealDirs.add(realDir);
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      const full = join(dirPath, entry.name);
      const rel = toPosix(relative(realRoot, full));
      const realEntry = assertContainedRealPath(realRoot, full, rel);
      const st = statSync(realEntry);
      if (st.isDirectory()) {
        if (visitedRealDirs.has(realEntry)) {
          throw new GroveError(
            GROVE_ERROR_CODES.PATH_ESCAPE,
            `Directory symlink cycle detected at ${rel}`,
            { field: "path" },
          );
        }
        collectFilesRecursive(realRoot, full, results, visitedRealDirs);
      } else if (st.isFile()) {
        results.push(full);
      }
    }
  } finally {
    visitedRealDirs.delete(realDir);
  }
}

function readJsonIfExists(filePath: string, realRoot: string): unknown | null {
  if (!existsSync(filePath)) return null;
  assertContainedRealPath(
    realRoot,
    filePath,
    toPosix(relative(realRoot, filePath)),
  );
  const raw = readFileSync(filePath, "utf8");
  try {
    return JSON.parse(raw) as unknown;
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Malformed JSON record ${toPosix(relative(realRoot, filePath))}`,
      { cause: err },
    );
  }
}

function validateTranslationGroups(
  articles: readonly RawArticleSource[],
): void {
  const byGroup = new Map<string, RawArticleSource[]>();
  for (const article of articles) {
    const groupId = article.frontmatter.translationGroupId;
    if (!groupId) continue;
    const list = byGroup.get(groupId) ?? [];
    list.push(article);
    byGroup.set(groupId, list);
  }
  for (const [groupId, members] of byGroup) {
    assertEntityId(groupId, "translationGroupId");
    const categories = new Set(members.map((m) => m.categoryPath));
    if (categories.size > 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
        `Translation group '${groupId}' spans multiple categories`,
        { field: "translationGroupId" },
      );
    }
    const langs = new Set<string>();
    let primaries = 0;
    for (const m of members) {
      const lang = canonicalizeLanguageTag(m.frontmatter.language);
      if (langs.has(lang)) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
          `Translation group '${groupId}' contains duplicate language '${lang}'`,
          { field: "language" },
        );
      }
      langs.add(lang);
      if (m.frontmatter.translationPrimary === true) {
        primaries += 1;
      }
    }
    if (primaries !== 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_TRANSLATION_GROUP,
        `Translation group '${groupId}' must have exactly one primary version (found ${String(primaries)})`,
        { field: "translationPrimary" },
      );
    }
  }
}

/**
 * Loads a conforming Grove knowledge repository strictly from `knowledge.config.json`,
 * `content/`, and optional public `records/`. Never reads `drafts/`, `drop-off/`,
 * `archive/`, `sharing/`, or any personal repository.
 */
export function loadKnowledgeLibrary(
  libraryDir: string,
): LoadedKnowledgeLibrary {
  const absRoot = resolve(libraryDir);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Knowledge library directory does not exist",
      { field: "libraryDir" },
    );
  }
  const realRootDir = realpathSync(absRoot);

  const configPath = join(realRootDir, "knowledge.config.json");
  if (!existsSync(configPath)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Missing knowledge.config.json",
      { field: "knowledge.config.json" },
    );
  }
  const rawConfig = readJsonIfExists(configPath, realRootDir);
  const config = parseKnowledgeConfig(rawConfig);

  // Read optional identities.json for retired ID collision checks and section mappings.
  const identitiesRaw = readJsonIfExists(
    join(realRootDir, "records", "identities.json"),
    realRootDir,
  );
  const identities = identitiesRaw
    ? (() => {
        const parsed = IdentitiesRecordSchema.safeParse(identitiesRaw);
        if (!parsed.success) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_CONFIG,
            "Invalid records/identities.json",
            { field: "identities" },
          );
        }
        return parsed.data;
      })()
    : null;

  const retiredIds = new Set<string>(
    identities?.retiredArticles.map((r) => r.articleId) ?? [],
  );

  // Read optional translations.json.
  const translationsRaw = readJsonIfExists(
    join(realRootDir, "records", "translations.json"),
    realRootDir,
  );
  const translations = translationsRaw
    ? (() => {
        const parsed = TranslationsRecordSchema.safeParse(translationsRaw);
        if (!parsed.success) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_CONFIG,
            "Invalid records/translations.json",
            { field: "translations" },
          );
        }
        return parsed.data;
      })()
    : null;

  // Read optional knowledge change batches.
  const changeBatches: ChangeBatchRecord[] = [];
  const changesDir = join(realRootDir, "records", "changes");
  if (existsSync(changesDir) && statSync(changesDir).isDirectory()) {
    const files = readdirSync(changesDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const f of files) {
      const parsed = ChangeBatchRecordSchema.safeParse(
        readJsonIfExists(join(changesDir, f), realRootDir),
      );
      if (parsed.success && parsed.data.repositoryKind === "knowledge") {
        changeBatches.push(parsed.data);
      }
    }
  }

  // Read optional reading-budget / uncalibrated-language exceptions.
  const exceptionsByArticleId = new Map<string, ExceptionRecord>();
  const exceptionsDir = join(realRootDir, "records", "exceptions");
  if (existsSync(exceptionsDir) && statSync(exceptionsDir).isDirectory()) {
    const files = readdirSync(exceptionsDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const f of files) {
      const rel = `records/exceptions/${f}`;
      const raw = readJsonIfExists(join(exceptionsDir, f), realRootDir);
      const record = parseExceptionRecord(raw, rel);
      exceptionsByArticleId.set(record.articleId, record);
    }
  }

  // Scan ONLY content/.
  const contentDir = join(realRootDir, "content");
  const allContentFiles: string[] = [];
  if (existsSync(contentDir) && statSync(contentDir).isDirectory()) {
    collectFilesRecursive(realRootDir, contentDir, allContentFiles);
  }

  const mdFiles = allContentFiles.filter((f) =>
    f.toLowerCase().endsWith(".md"),
  );
  const articles: RawArticleSource[] = [];
  const pathEntries: ArticlePathEntry[] = [];
  const seenIds = new Map<string, string>();

  for (const full of mdFiles) {
    const relPosix = toPosix(relative(realRootDir, full)).normalize("NFC");
    validateRelativePosixPath(relPosix, "articlePath");
    const rawText = readFileSync(full, "utf8");
    const { data, body } = splitFrontmatter(rawText, relPosix);
    const fm = parseFrontmatter(data, relPosix);

    if (retiredIds.has(fm.id)) {
      throw new GroveError(
        GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        `Article ID '${fm.id}' in ${relPosix} collides with a retired article ID`,
        { field: "id" },
      );
    }
    const existing = seenIds.get(fm.id);
    if (existing !== undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.DUPLICATE_ARTICLE_ID,
        `Duplicate article ID '${fm.id}' in ${existing} and ${relPosix}`,
        { field: "id" },
      );
    }
    seenIds.set(fm.id, relPosix);

    const fileName = posix.basename(relPosix).toLowerCase();
    const isRootIndex = relPosix.toLowerCase() === "content/index.md";
    const isIndexFile = fileName === "index.md";
    const isHomeFeature = isRootIndex && fm.type === "index";
    const isCategoryIndex = isIndexFile && !isRootIndex && fm.type === "index";
    const isMediaDirectoryArticle =
      isIndexFile && !isRootIndex && fm.type !== "index";
    const categoryPath = deriveArticleCategoryPath(relPosix, fm.type);

    pathEntries.push({
      path: relPosix,
      type: fm.type,
      isMediaDirectoryArticle,
    });
    articles.push({
      frontmatter: fm,
      bodyMarkdown: body,
      sourceRelativePath: relPosix,
      categoryPath,
      isHomeFeature,
      isCategoryIndex,
      isMediaDirectoryArticle,
    });
  }

  const layoutIssues = validateArticlePaths(pathEntries);
  if (layoutIssues.length > 0) {
    const first = layoutIssues[0]!;
    throw new GroveError(
      first.kind === "case-collision" ||
        first.kind === "duplicate-path" ||
        first.kind === "nfc-collision"
        ? GROVE_ERROR_CODES.PATH_COLLISION
        : GROVE_ERROR_CODES.INVALID_ARTICLE_LAYOUT,
      first.detail,
      { field: first.paths.join(", ") },
    );
  }

  validateTranslationGroups(articles);

  // Build asset lookup map from non-Markdown files under content/.
  const knownAssetsByPath = new Map(
    (identities?.assets ?? []).map((a) => [a.relativePath, a]),
  );
  const assetByRelativePath = new Map<string, LoadedAssetFile>();
  for (const full of allContentFiles) {
    if (full.toLowerCase().endsWith(".md")) continue;
    const relPosix = toPosix(relative(realRootDir, full)).normalize("NFC");
    validateRelativePosixPath(relPosix, "assetPath");
    const bytes = readFileSync(full);
    const digest = computeAssetDigest(bytes);
    const resourceVersion = computeResourceVersion({ bytes });
    const dims = parseImageDimensions(bytes, relPosix);
    const known = knownAssetsByPath.get(relPosix);
    const assetId = known?.assetId ?? `asset-${digest.slice(7, 19)}`;
    assetByRelativePath.set(relPosix, {
      assetId,
      sourceRelativePath: relPosix,
      absolutePath: full,
      digest,
      resourceVersion,
      ...(dims.width !== undefined ? { width: dims.width } : {}),
      ...(dims.height !== undefined ? { height: dims.height } : {}),
    });
  }

  const sectionMappingsByArticleId = new Map<string, SectionMappingEntry[]>();
  for (const mapping of identities?.sectionMappings ?? []) {
    const list = sectionMappingsByArticleId.get(mapping.articleId) ?? [];
    list.push(mapping);
    sectionMappingsByArticleId.set(mapping.articleId, list);
  }

  return {
    rootDir: absRoot,
    realRootDir,
    config,
    articles,
    identities,
    translations,
    changeBatches,
    exceptionsByArticleId,
    assetByRelativePath,
    sectionMappingsByArticleId,
  };
}

export function resolveRelativeContentPath(
  fromSourceRelativePath: string,
  rawRelativeTarget: string,
  realRootDir: string,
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
  const absCandidate = resolve(realRootDir, joined);
  assertContainedRealPath(realRootDir, absCandidate, joined);
  return joined.normalize("NFC");
}

export function computeVersionsForArticle(input: {
  readonly title: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly relations: readonly {
    readonly kind: string;
    readonly target: string;
    readonly reason?: string;
  }[];
  readonly labels: readonly string[];
  readonly canonicalBodyText: string;
  readonly headings: readonly {
    readonly level: number;
    readonly text: string;
    readonly anchor?: string;
  }[];
  readonly footnotes: readonly { readonly id: string; readonly text: string }[];
  readonly codeBlocks: readonly {
    readonly language: string;
    readonly code: string;
  }[];
  readonly mathBlocks: readonly {
    readonly display: boolean;
    readonly tex: string;
  }[];
  readonly resolvedLinkTargetIds: readonly string[];
  readonly resolvedAssetIds: readonly string[];
}): { readonly contentVersion: string; readonly metaVersion: string } {
  const contentVersion = computeContentVersion({
    title: input.title,
    headings: input.headings,
    body: input.canonicalBodyText,
    footnotes: input.footnotes,
    codeBlocks: input.codeBlocks,
    mathBlocks: input.mathBlocks,
    resolvedLinkTargetIds: input.resolvedLinkTargetIds,
    resolvedAssetIds: input.resolvedAssetIds,
  });
  const metaVersion = computeMetaVersion({
    summary: input.summary,
    tags: input.tags,
    aliases: input.aliases,
    relations: input.relations.map((r) => ({
      kind: r.kind,
      target: r.target,
      reason: r.reason ?? "",
    })),
    labels: input.labels,
  });
  return { contentVersion, metaVersion };
}

export function buildAssetReference(
  asset: LoadedAssetFile,
  basePath: string,
): AssetReference {
  const outputRelativePath = `_grove/assets/${asset.sourceRelativePath.replace(/^content\//, "")}`;
  const prefix = basePath ? `${basePath}/` : "/";
  return {
    assetId: asset.assetId,
    sourceRelativePath: asset.sourceRelativePath,
    outputRelativePath,
    url: `${prefix}${outputRelativePath}`,
    digest: asset.digest,
    resourceVersion: asset.resourceVersion,
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
  };
}
