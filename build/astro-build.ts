import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build as astroBuild } from "astro";
import {
  GROVE_ERROR_CODES,
  GroveError,
  canonicalJson,
  normalizeBasePath,
  type PublicationScopeMode,
  type SiteModel,
} from "../core/index.js";
import {
  buildScopedSiteModel,
  loadKnowledgeLibrary,
} from "../content/index.js";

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
  readonly categoryCount: number;
  readonly previewBucketCount: number;
  readonly blockMapBucketCount: number;
  readonly copiedAssetCount: number;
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

function assertSafeTargetDir(libraryRealDir: string, outDir: string): string {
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

/**
 * Verifies a staged static site contains zero personal routes, personal API
 * references, personal code paths, or leaked machine paths before publication.
 */
export function verifyStaticOutputHygiene(
  stagingDir: string,
  options: { readonly forbiddenPaths: readonly string[] },
): OutputHygieneReport {
  const files: string[] = [];
  collectScannableFiles(stagingDir, files);
  const violations: { file: string; reason: string }[] = [];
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
    for (const fp of options.forbiddenPaths) {
      if (fp && fp.length >= 4 && text.includes(fp)) {
        violations.push({
          file: rel,
          reason: "Absolute source directory path leaked in static output",
        });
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
  for (const asset of siteModel.assetsToCopy) {
    const src = join(libraryRealDir, asset.sourceRelativePath);
    const dest = join(stagingDir, asset.outputRelativePath);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}

function atomicSwapDirectory(stagingDir: string, outDir: string): void {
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

/**
 * Generates a complete, backend-free static Grove site in an isolated staging
 * directory, verifies zero personal/path leakage, and atomically swaps it into
 * `options.outDir` (preserving prior output on any failure).
 */
export async function buildStaticSite(
  options: BuildStaticSiteOptions,
): Promise<BuildStaticSiteResult> {
  process.env["ASTRO_TELEMETRY_DISABLED"] = "1";

  const library = loadKnowledgeLibrary(options.libraryDir);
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

  const astroRoot = resolve(dirname(fileURLToPath(import.meta.url)), "astro");
  const stagingDir = join(
    parentDir,
    `.grove-build-stage-${randomBytes(6).toString("hex")}`,
  );
  const cacheDir = join(
    parentDir,
    `.grove-build-cache-${randomBytes(6).toString("hex")}`,
  );

  try {
    await astroBuild({
      configFile: false,
      root: astroRoot,
      outDir: stagingDir,
      cacheDir,
      base: normalizedBase || "/",
      trailingSlash: "always",
      output: "static",
      build: { format: "directory" },
      devToolbar: { enabled: false },
      logLevel: "silent",
      vite: {
        plugins: [siteModelVirtualPlugin(siteModel)],
        logLevel: "silent",
      },
    });

    writeDiscoveryAssets(siteModel, library.realRootDir, stagingDir);

    writeFileSync(
      join(stagingDir, BUILD_MARKER_FILE),
      JSON.stringify(
        {
          owner: "grove-engine",
          schemaVersion: 1,
          libraryId: siteModel.config.libraryId,
          scopeId: siteModel.scope.scopeId,
          buildId: siteModel.buildId,
          mode: "static",
          basePath: normalizedBase,
        },
        null,
        2,
      ) + "\n",
    );

    const hygiene = verifyStaticOutputHygiene(stagingDir, {
      forbiddenPaths: [library.rootDir, library.realRootDir],
    });
    if (!hygiene.ok) {
      const first = hygiene.violations[0]!;
      throw new GroveError(
        GROVE_ERROR_CODES.UNSAFE_CONTENT,
        `Static output hygiene check failed at ${first.file}: ${first.reason}`,
        { field: first.file },
      );
    }

    atomicSwapDirectory(stagingDir, targetOut);

    return {
      outDir: targetOut,
      libraryId: siteModel.config.libraryId,
      scopeId: siteModel.scope.scopeId,
      buildId: siteModel.buildId,
      basePath: normalizedBase,
      mode,
      articleCount: siteModel.articles.length,
      categoryCount: siteModel.categories.length,
      previewBucketCount: siteModel.manifest.assets.previewBuckets.length,
      blockMapBucketCount: siteModel.manifest.assets.blockMapBuckets.length,
      copiedAssetCount: siteModel.assetsToCopy.length,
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
