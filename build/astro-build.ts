import { randomBytes } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build as astroBuild } from "astro";
import {
  GROVE_ERROR_CODES,
  GroveError,
  canonicalJson,
  normalizeBasePath,
  sha256Hex,
  type PublicationScopeMode,
  type SiteModel,
} from "../core/index.js";
import {
  buildScopedSiteModel,
  checkPublishedLibraryForBuild,
  sanitizeSvg,
} from "../content/index.js";
import { buildPagefindIndex } from "../search/index.js";

export const BUILD_MARKER_FILE = ".grove-build-marker.json";

export interface BuildStaticSiteOptions {
  readonly libraryDir: string;
  readonly outDir: string;
  readonly basePath?: string;
  readonly mode?: PublicationScopeMode;
  readonly roots?: readonly string[];
  readonly memberArticleIds?: readonly string[];
}

export interface BuildStaticSiteResult {
  readonly outDir: string;
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly basePath: string;
  readonly mode: PublicationScopeMode;
  readonly articleCount: number;
  readonly retiredCount: number;
  readonly categoryCount: number;
  readonly previewBucketCount: number;
  readonly blockMapBucketCount: number;
  readonly copiedAssetCount: number;
  readonly searchIndexedCount: number;
  readonly searchIndexBytes: number;
}

export interface OutputHygieneReport {
  readonly ok: boolean;
  readonly scannedFiles: number;
  readonly violations: readonly {
    readonly file: string;
    readonly reason: string;
  }[];
}

const VIRTUAL_MODULE_ID = "virtual:grove-site-model";
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;
const SCANNABLE_EXTS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
]);

function isSubPathOrSame(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function resolveRealOrParent(targetPath: string): string {
  const abs = resolve(targetPath);
  if (existsSync(abs)) {
    return realpathSync(abs);
  }
  const parent = dirname(abs);
  if (parent === abs) return abs;
  const leaf = abs.slice(parent.length).replace(/^[/\\]+/, "");
  return join(resolveRealOrParent(parent), leaf);
}

export function assertSafeTargetDir(
  libraryRealDir: string,
  outDir: string,
): string {
  const absOut = resolve(outDir);
  const realOut = resolveRealOrParent(absOut);
  if (
    isSubPathOrSame(libraryRealDir, realOut) ||
    isSubPathOrSame(realOut, libraryRealDir)
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_TARGET_DIR,
      "Output directory must be disjoint from the knowledge library directory",
      { field: "outDir" },
    );
  }
  if (existsSync(absOut)) {
    const st = statSync(absOut);
    if (!st.isDirectory()) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNSAFE_TARGET_DIR,
        "Output path exists and is not a directory",
        { field: "outDir" },
      );
    }
    const entries = readdirSync(absOut);
    if (entries.length > 0 && !existsSync(join(absOut, BUILD_MARKER_FILE))) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNSAFE_TARGET_DIR,
        "Existing non-empty output directory lacks a Grove build marker",
        { field: "outDir" },
      );
    }
  }
  return realOut;
}

function collectScannableFiles(dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectScannableFiles(full, out);
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      for (const ext of SCANNABLE_EXTS) {
        if (lower.endsWith(ext)) {
          out.push(full);
          break;
        }
      }
    }
  }
}

const UNUSED_PAGEFIND_UI_FILES = new Set([
  "pagefind-ui.js",
  "pagefind-ui.css",
  "pagefind-modular-ui.js",
  "pagefind-modular-ui.css",
  "pagefind-component-ui.js",
  "pagefind-component-ui.css",
  "pagefind-highlight.js",
]);

function collectUnusedPagefindBundles(
  stagingDir: string,
  dir: string,
  violations: { file: string; reason: string }[],
): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectUnusedPagefindBundles(stagingDir, full, violations);
    } else if (
      entry.isFile() &&
      UNUSED_PAGEFIND_UI_FILES.has(entry.name.toLowerCase())
    ) {
      const rel = relative(stagingDir, full).split(sep).join("/");
      violations.push({
        file: rel,
        reason: `Unused Pagefind UI bundle '${entry.name}' emitted in static output`,
      });
    }
  }
}

/**
 * Verifies a staged static site contains zero personal routes, personal API
 * references, personal code paths, unused Pagefind UI bundles, or leaked machine
 * paths before publication.
 */
const ENGINE_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function verifyStaticOutputHygiene(
  stagingDir: string,
  options: {
    readonly forbiddenPaths: readonly string[];
    readonly basePath?: string;
  },
): OutputHygieneReport {
  const files: string[] = [];
  collectScannableFiles(stagingDir, files);
  const violations: { file: string; reason: string }[] = [];
  collectUnusedPagefindBundles(stagingDir, stagingDir, violations);
  const normalizedBase = normalizeBasePath(options.basePath);
  const forbiddenPatterns = [
    {
      needle: "/api/libraries/",
      reason: "Personal API prefix leaked in static output",
    },
    {
      needle: "reader/personal",
      reason: "Personal reader module reference leaked",
    },
    {
      needle: "/notes/highlights/",
      reason: "Personal highlights route leaked",
    },
    { needle: "/notes/updates/", reason: "Personal updates route leaked" },
    { needle: "/notes/withdrawn/", reason: "Personal withdrawn route leaked" },
    { needle: "/notes/archive/", reason: "Personal archive route leaked" },
    { needle: 'href="/notes/"', reason: "Personal notes link leaked" },
  ];
  if (normalizedBase) {
    forbiddenPatterns.push({
      needle: `href="${normalizedBase}/notes/"`,
      reason: "Personal notes link leaked under basePath",
    });
  }
  const subPathNotesHrefRe = /href=["']\/(?:[^"':\s]*\/)?notes\/["']/i;

  const extraMachinePaths = new Set<string>([
    ...options.forbiddenPaths,
    homedir(),
    ENGINE_REPO_ROOT,
  ]);
  try {
    extraMachinePaths.add(realpathSync(ENGINE_REPO_ROOT));
  } catch {
    // Ignore if realpath unavailable.
  }
  const allForbiddenPaths = [...extraMachinePaths].filter(
    (fp) => fp.length >= 4,
  );

  // Reject any emitted notes/ directory or HTML route outright.
  if (existsSync(join(stagingDir, "notes"))) {
    violations.push({
      file: "notes/",
      reason: "Personal notes directory emitted in static output",
    });
  }

  for (const file of files) {
    const rel = relative(stagingDir, file).split(sep).join("/");
    if (rel === BUILD_MARKER_FILE) continue;
    const text = readFileSync(file, "utf8");
    for (const pat of forbiddenPatterns) {
      if (text.includes(pat.needle)) {
        violations.push({ file: rel, reason: pat.reason });
      }
    }
    if (
      subPathNotesHrefRe.test(text) &&
      !violations.some(
        (v) => v.file === rel && v.reason.startsWith("Personal notes link"),
      )
    ) {
      violations.push({
        file: rel,
        reason: "Personal notes link leaked in static output",
      });
    }
    for (const fp of allForbiddenPaths) {
      if (text.includes(fp)) {
        violations.push({
          file: rel,
          reason:
            "Absolute machine or source directory path leaked in static output",
        });
        break;
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  };
}

function siteModelVirtualPlugin(siteModel: SiteModel) {
  const payload = `export const siteModel = ${JSON.stringify(siteModel)};\n`;
  return {
    name: "grove-site-model",
    resolveId(id: string) {
      if (id === VIRTUAL_MODULE_ID) return RESOLVED_VIRTUAL_MODULE_ID;
      return null;
    },
    load(id: string) {
      if (id === RESOLVED_VIRTUAL_MODULE_ID) return payload;
      return null;
    },
  };
}

function writeDiscoveryAssets(
  siteModel: SiteModel,
  libraryRealDir: string,
  stagingDir: string,
): void {
  const groveDir = join(stagingDir, "_grove");
  const previewsDir = join(groveDir, "previews");
  const blockMapDir = join(groveDir, "block-map");
  mkdirSync(previewsDir, { recursive: true });
  mkdirSync(blockMapDir, { recursive: true });

  writeFileSync(
    join(groveDir, "manifest.json"),
    canonicalJson(siteModel.manifest) + "\n",
  );
  writeFileSync(
    join(groveDir, siteModel.treeFileName),
    canonicalJson(siteModel.tree) + "\n",
  );
  writeFileSync(
    join(groveDir, siteModel.aliasesFileName),
    canonicalJson(siteModel.aliases) + "\n",
  );

  for (const [bucket, shard] of Object.entries(siteModel.previewShards)) {
    writeFileSync(
      join(previewsDir, `${bucket}.json`),
      canonicalJson(shard) + "\n",
    );
  }
  for (const [bucket, shard] of Object.entries(siteModel.blockMapShards)) {
    writeFileSync(
      join(blockMapDir, `${bucket}.json`),
      canonicalJson(shard) + "\n",
    );
  }

  // Copy ONLY in-scope assets independently into `_grove/assets/...`.
  // Re-sanitize SVG files so emitted static assets never carry active content or external fetches.
  for (const asset of siteModel.assetsToCopy) {
    const src = join(libraryRealDir, asset.sourceRelativePath);
    const dest = join(stagingDir, asset.outputRelativePath);
    mkdirSync(dirname(dest), { recursive: true });
    if (asset.sourceRelativePath.toLowerCase().endsWith(".svg")) {
      const rawSvg = readFileSync(src, "utf8");
      const sanitized = sanitizeSvg(rawSvg, {
        sourcePath: asset.sourceRelativePath,
      });
      writeFileSync(dest, sanitized, "utf8");
    } else {
      copyFileSync(src, dest);
    }
  }
}

export function atomicSwapDirectory(
  stagingDir: string,
  outDir: string,
  options?: {
    readonly onBeforeSwap?: (ctx: {
      readonly stagingDir: string;
      readonly outDir: string;
      readonly backupDir: string | null;
    }) => void;
  },
): void {
  const absOut = resolve(outDir);
  const parent = dirname(absOut);
  const hadExisting = existsSync(absOut);
  const backupDir = join(
    parent,
    `.grove-build-backup-${randomBytes(6).toString("hex")}`,
  );
  try {
    if (hadExisting) {
      renameSync(absOut, backupDir);
    }
    options?.onBeforeSwap?.({
      stagingDir,
      outDir: absOut,
      backupDir: hadExisting ? backupDir : null,
    });
    renameSync(stagingDir, absOut);
    if (hadExisting) {
      rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (err) {
    // Restore previous output directory on any swap failure.
    if (hadExisting && existsSync(backupDir) && !existsSync(absOut)) {
      renameSync(backupDir, absOut);
    }
    throw err;
  }
}

async function withAstroBuildLock<T>(
  astroRoot: string,
  fn: () => Promise<T>,
): Promise<T> {
  const lockKey = sha256Hex(resolve(astroRoot)).slice(0, 12);
  const lockPath = join(tmpdir(), `grove-astro-build-${lockKey}.lock`);
  const deadline = Date.now() + 120_000;
  let ownRaw = "";
  let ownStat: { readonly dev: number; readonly ino: number } | null = null;

  while (ownStat === null) {
    let fd: number | null = null;
    try {
      const payload = JSON.stringify({
        pid: process.pid,
        at: Date.now(),
        token: randomBytes(8).toString("hex"),
      });
      fd = openSync(lockPath, "wx");
      writeSync(fd, payload, undefined, "utf8");
      const st = statSync(lockPath);
      closeSync(fd);
      fd = null;
      ownRaw = payload;
      ownStat = { dev: st.dev, ino: st.ino };
    } catch (err) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close failure.
        }
      }
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;
      try {
        const beforeStat = statSync(lockPath);
        const beforeRaw = readFileSync(lockPath, "utf8");
        const parsed = JSON.parse(beforeRaw) as {
          pid?: number;
          at?: number;
        };
        let pidAlive = false;
        if (typeof parsed.pid === "number" && parsed.pid > 0) {
          try {
            process.kill(parsed.pid, 0);
            pidAlive = true;
          } catch {
            pidAlive = false;
          }
        }
        if (
          !pidAlive ||
          (typeof parsed.at === "number" && Date.now() - parsed.at > 120_000)
        ) {
          const checkStat = statSync(lockPath);
          const checkRaw = readFileSync(lockPath, "utf8");
          if (
            checkStat.dev === beforeStat.dev &&
            checkStat.ino === beforeStat.ino &&
            checkRaw === beforeRaw
          ) {
            unlinkSync(lockPath);
            continue;
          }
        }
      } catch {
        // Lock disappeared or is mid-write; retry briefly.
      }
      if (Date.now() >= deadline) {
        throw new Error("Timed out waiting for concurrent Astro build lock", {
          cause: err,
        });
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      const curStat = statSync(lockPath);
      const curRaw = readFileSync(lockPath, "utf8");
      if (
        curStat.dev === ownStat.dev &&
        curStat.ino === ownStat.ino &&
        curRaw === ownRaw
      ) {
        unlinkSync(lockPath);
      }
    } catch {
      // Ignore already-removed or replaced lock.
    }
  }
}

export interface StagedSiteRenderResult {
  readonly searchIndexedCount: number;
  readonly searchIndexBytes: number;
  readonly hygiene: OutputHygieneReport;
}

/**
 * Renders a pre-built `SiteModel` into `stagingDir` via Astro 7 + Pagefind,
 * emits `_grove/` shards and sanitized assets, writes the ownership marker,
 * and runs `verifyStaticOutputHygiene`.
 */
export async function renderSiteModelToStaging(input: {
  readonly siteModel: SiteModel;
  readonly libraryRootDir: string;
  readonly libraryRealRootDir: string;
  readonly normalizedBase: string;
  readonly stagingDir: string;
  readonly cacheDir: string;
}): Promise<StagedSiteRenderResult> {
  process.env["ASTRO_TELEMETRY_DISABLED"] = "1";
  const astroRoot = resolve(dirname(fileURLToPath(import.meta.url)), "astro");

  await withAstroBuildLock(astroRoot, () =>
    astroBuild({
      configFile: false,
      root: astroRoot,
      outDir: input.stagingDir,
      cacheDir: input.cacheDir,
      base: input.normalizedBase || "/",
      trailingSlash: "always",
      output: "static",
      build: { format: "directory" },
      devToolbar: { enabled: false },
      logLevel: "silent",
      vite: {
        plugins: [siteModelVirtualPlugin(input.siteModel)],
        logLevel: "silent",
      },
    }),
  );

  writeDiscoveryAssets(
    input.siteModel,
    input.libraryRealRootDir,
    input.stagingDir,
  );

  const searchIndex = await buildPagefindIndex({
    stagingDir: input.stagingDir,
    basePath: input.normalizedBase,
    articles: input.siteModel.articles.map((a) => ({
      articleId: a.articleId,
      route: a.route,
    })),
  });

  const assetPrefix = `${input.normalizedBase}/_grove`;
  const manifestWithSearch = {
    ...input.siteModel.manifest,
    assets: {
      ...input.siteModel.manifest.assets,
      pagefindPrefix: `${assetPrefix}/pagefind/`,
    },
  };
  writeFileSync(
    join(input.stagingDir, "_grove", "manifest.json"),
    canonicalJson(manifestWithSearch) + "\n",
  );

  writeFileSync(
    join(input.stagingDir, BUILD_MARKER_FILE),
    JSON.stringify(
      {
        owner: "grove-engine",
        schemaVersion: 1,
        libraryId: input.siteModel.config.libraryId,
        scopeId: input.siteModel.scope.scopeId,
        buildId: input.siteModel.buildId,
        mode: "static",
        basePath: input.normalizedBase,
      },
      null,
      2,
    ) + "\n",
  );

  const hygiene = verifyStaticOutputHygiene(input.stagingDir, {
    forbiddenPaths: [input.libraryRootDir, input.libraryRealRootDir],
    basePath: input.normalizedBase,
  });
  if (!hygiene.ok) {
    const first = hygiene.violations[0]!;
    throw new GroveError(
      GROVE_ERROR_CODES.UNSAFE_CONTENT,
      `Static output hygiene check failed at ${first.file}: ${first.reason}`,
      { field: first.file },
    );
  }

  return {
    searchIndexedCount: searchIndex.indexedArticleCount,
    searchIndexBytes: searchIndex.totalBytes,
    hygiene,
  };
}

/**
 * Generates a complete, backend-free static Grove site in an isolated staging
 * directory, verifies zero personal/path leakage, and atomically swaps it into
 * `options.outDir` (preserving prior output on any failure).
 */
export async function buildStaticSite(
  options: BuildStaticSiteOptions,
): Promise<BuildStaticSiteResult> {
  process.env["ASTRO_TELEMETRY_DISABLED"] = "1";

  // Enforce full offline published validation once and reuse the loaded library snapshot.
  const { check, library } = checkPublishedLibraryForBuild(options.libraryDir);
  if (!check.ok || library === undefined) {
    const first = check.blockers[0];
    throw new GroveError(
      first?.code ?? GROVE_ERROR_CODES.INVALID_CONFIG,
      first?.message ?? "Published library validation failed",
      first?.path !== undefined ? { field: first.path } : undefined,
    );
  }

  const normalizedBase = normalizeBasePath(options.basePath);
  const mode: PublicationScopeMode = options.mode ?? "full";
  const targetOut = assertSafeTargetDir(library.realRootDir, options.outDir);
  const parentDir = dirname(targetOut);
  mkdirSync(parentDir, { recursive: true });

  const siteModel = buildScopedSiteModel(library, {
    mode,
    ...(options.roots !== undefined ? { roots: options.roots } : {}),
    ...(options.memberArticleIds !== undefined
      ? { memberArticleIds: options.memberArticleIds }
      : {}),
    basePath: normalizedBase,
  });

  const stagingDir = join(
    parentDir,
    `.grove-build-stage-${randomBytes(6).toString("hex")}`,
  );
  const cacheDir = join(
    parentDir,
    `.grove-build-cache-${randomBytes(6).toString("hex")}`,
  );

  try {
    const rendered = await renderSiteModelToStaging({
      siteModel,
      libraryRootDir: library.rootDir,
      libraryRealRootDir: library.realRootDir,
      normalizedBase,
      stagingDir,
      cacheDir,
    });

    atomicSwapDirectory(stagingDir, targetOut);

    return {
      outDir: targetOut,
      libraryId: siteModel.config.libraryId,
      scopeId: siteModel.scope.scopeId,
      buildId: siteModel.buildId,
      basePath: normalizedBase,
      mode,
      articleCount: siteModel.articles.length,
      retiredCount: siteModel.retiredNotices.length,
      categoryCount: siteModel.categories.length,
      previewBucketCount: siteModel.manifest.assets.previewBuckets.length,
      blockMapBucketCount: siteModel.manifest.assets.blockMapBuckets.length,
      copiedAssetCount: siteModel.assetsToCopy.length,
      searchIndexedCount: rendered.searchIndexedCount,
      searchIndexBytes: rendered.searchIndexBytes,
    };
  } finally {
    if (existsSync(stagingDir)) {
      rmSync(stagingDir, { recursive: true, force: true });
    }
    if (existsSync(cacheDir)) {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  }
}
