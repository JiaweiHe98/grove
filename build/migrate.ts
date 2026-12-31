import { randomBytes } from "node:crypto";
import {
  cpSync,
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
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  sha256Prefixed,
} from "../core/index.js";
import { checkPublishedLibraryForBuild } from "../content/index.js";

export const CURRENT_KNOWLEDGE_SCHEMA_VERSION = 1;
export const CURRENT_ARTICLE_FORMAT_VERSION = 1;

export interface MigrateKnowledgeOptions {
  readonly libraryDir: string;
  readonly targetSchemaVersion?: number;
  readonly targetArticleFormatVersion?: number;
  readonly dryRun?: boolean;
  /**
   * Optional test hook invoked after copy verification and before switching
   * the upgraded copy into place (for interrupted-upgrade recovery tests).
   */
  readonly onBeforeSwitch?: (ctx: {
    readonly stagingCopyDir: string;
    readonly backupDir: string;
  }) => void;
}

export interface MigrateKnowledgeVerification {
  readonly libraryId: string;
  readonly articleCount: number;
  readonly relationCount: number;
  readonly assetCount: number;
  readonly originalSourceFileCount: number;
  readonly originalBytesPreserved: boolean;
}

export interface MigrateKnowledgeResult {
  readonly status: "migrated" | "dry-run" | "up-to-date";
  readonly libraryDir: string;
  readonly libraryId: string;
  readonly fromSchemaVersion: number;
  readonly toSchemaVersion: number;
  readonly fromArticleFormatVersion: number;
  readonly toArticleFormatVersion: number;
  readonly verification: MigrateKnowledgeVerification;
  readonly backupDir: string | null;
}

function collectArchiveSourceDigests(rootDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const archiveDir = join(rootDir, "archive", "sources");
  if (!existsSync(archiveDir)) return out;

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, full).split(sep).join("/");
        out.set(rel, sha256Prefixed(readFileSync(full)));
      }
    }
  };
  walk(archiveDir);
  return out;
}

function mapsEqual(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false;
  }
  return true;
}

/**
 * Validates and executes an authorized knowledge repository format migration
 * strictly on an isolated copy first (docs/02, docs/03, docs/10):
 * - Rejects unknown/unsupported source or target versions read-only without
 *   automatic downgrade or rewrite.
 * - Verifies article counts, identities, relationships, assets, and byte-exact
 *   `archive/sources/` original preservation on the isolated copy.
 * - Switches atomically while preserving original and backup on any failure.
 */
export function migrateKnowledgeLibrary(
  options: MigrateKnowledgeOptions,
): MigrateKnowledgeResult {
  const targetSchema =
    options.targetSchemaVersion ?? CURRENT_KNOWLEDGE_SCHEMA_VERSION;
  const targetArticleFormat =
    options.targetArticleFormatVersion ?? CURRENT_ARTICLE_FORMAT_VERSION;

  if (
    targetSchema !== CURRENT_KNOWLEDGE_SCHEMA_VERSION ||
    targetArticleFormat !== CURRENT_ARTICLE_FORMAT_VERSION
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Unsupported target migration version (schemaVersion=${String(targetSchema)}, articleFormatVersion=${String(targetArticleFormat)}); supported version is 1`,
      { field: "targetVersion" },
    );
  }

  const absLib = resolve(options.libraryDir);
  if (!existsSync(absLib) || !statSync(absLib).isDirectory()) {
    throw new GroveError(
      GROVE_ERROR_CODES.NOT_FOUND,
      "Knowledge library directory does not exist",
      { field: "libraryDir" },
    );
  }
  const realLib = realpathSync(absLib);

  // Read raw knowledge.config.json first to report unknown schema versions read-only.
  const configPath = join(realLib, "knowledge.config.json");
  if (!existsSync(configPath)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Missing knowledge.config.json",
      { field: "knowledge.config.json" },
    );
  }
  let rawConfig: Record<string, unknown>;
  try {
    rawConfig = JSON.parse(readFileSync(configPath, "utf8")) as Record<
      string,
      unknown
    >;
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      "Malformed knowledge.config.json",
      { field: "knowledge.config.json", cause: err },
    );
  }

  const fromSchema =
    typeof rawConfig["schemaVersion"] === "number"
      ? rawConfig["schemaVersion"]
      : -1;
  const fromArticleFormat =
    typeof rawConfig["articleFormatVersion"] === "number"
      ? rawConfig["articleFormatVersion"]
      : -1;

  if (fromSchema !== CURRENT_KNOWLEDGE_SCHEMA_VERSION) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Unknown knowledge schemaVersion '${String(rawConfig["schemaVersion"])}'; refusing automatic downgrade or rewrite`,
      { field: "schemaVersion" },
    );
  }
  if (fromArticleFormat !== CURRENT_ARTICLE_FORMAT_VERSION) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Unknown articleFormatVersion '${String(rawConfig["articleFormatVersion"])}'; refusing automatic downgrade or rewrite`,
      { field: "articleFormatVersion" },
    );
  }

  // Validate source library before copying.
  const beforeCheck = checkPublishedLibraryForBuild(realLib);
  if (!beforeCheck.check.ok || !beforeCheck.library) {
    const first = beforeCheck.check.blockers[0];
    throw new GroveError(
      first?.code ?? GROVE_ERROR_CODES.INVALID_CONFIG,
      first?.message ?? "Source knowledge library validation failed",
      first?.path !== undefined ? { field: first.path } : undefined,
    );
  }
  const beforeLib = beforeCheck.library;
  const beforeOriginals = collectArchiveSourceDigests(realLib);
  const beforeRelationCount = beforeLib.articles.reduce(
    (sum, a) => sum + a.frontmatter.relations.length,
    0,
  );

  // Perform migration and verification strictly on an isolated copy.
  const parent = dirname(realLib);
  const suffix = randomBytes(6).toString("hex");
  const stagingCopyDir = join(parent, `.grove-migrate-stage-${suffix}`);
  const backupDir = join(parent, `.grove-migrate-backup-${suffix}`);

  try {
    mkdirSync(parent, { recursive: true });
    cpSync(realLib, stagingCopyDir, { recursive: true });

    // Normalize config JSON canonically on the copy (v1 -> v1 verified pass).
    const stagedConfigPath = join(stagingCopyDir, "knowledge.config.json");
    const nextConfig = {
      ...rawConfig,
      schemaVersion: targetSchema,
      articleFormatVersion: targetArticleFormat,
    };
    writeFileSync(
      stagedConfigPath,
      JSON.stringify(nextConfig, null, 2) + "\n",
      "utf8",
    );

    // Re-validate the isolated copy thoroughly before switching.
    const afterCheck = checkPublishedLibraryForBuild(stagingCopyDir);
    if (!afterCheck.check.ok || !afterCheck.library) {
      const first = afterCheck.check.blockers[0];
      throw new GroveError(
        first?.code ?? GROVE_ERROR_CODES.INVALID_CONFIG,
        `Upgraded copy failed verification: ${first?.message ?? "invalid library"}`,
        first?.path !== undefined ? { field: first.path } : undefined,
      );
    }
    const afterLib = afterCheck.library;
    const afterOriginals = collectArchiveSourceDigests(stagingCopyDir);
    const afterRelationCount = afterLib.articles.reduce(
      (sum, a) => sum + a.frontmatter.relations.length,
      0,
    );

    const originalBytesPreserved = mapsEqual(beforeOriginals, afterOriginals);
    if (
      afterLib.config.libraryId !== beforeLib.config.libraryId ||
      afterLib.articles.length !== beforeLib.articles.length ||
      afterRelationCount !== beforeRelationCount ||
      afterLib.assetByRelativePath.size !==
        beforeLib.assetByRelativePath.size ||
      !originalBytesPreserved
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNCERTAIN_STATE,
        "Upgraded copy verification mismatch in counts, identities, or original source bytes",
        { field: "migrate" },
      );
    }

    const verification: MigrateKnowledgeVerification = {
      libraryId: afterLib.config.libraryId,
      articleCount: afterLib.articles.length,
      relationCount: afterRelationCount,
      assetCount: afterLib.assetByRelativePath.size,
      originalSourceFileCount: afterOriginals.size,
      originalBytesPreserved,
    };

    if (options.dryRun) {
      return {
        status: "dry-run",
        libraryDir: realLib,
        libraryId: afterLib.config.libraryId,
        fromSchemaVersion: fromSchema,
        toSchemaVersion: targetSchema,
        fromArticleFormatVersion: fromArticleFormat,
        toArticleFormatVersion: targetArticleFormat,
        verification,
        backupDir: null,
      };
    }

    // Switch atomically with rollback preservation on interruption.
    let movedOriginal = false;
    try {
      renameSync(realLib, backupDir);
      movedOriginal = true;
      options.onBeforeSwitch?.({ stagingCopyDir, backupDir });
      renameSync(stagingCopyDir, realLib);
      rmSync(backupDir, { recursive: true, force: true });
    } catch (err) {
      if (movedOriginal && existsSync(backupDir) && !existsSync(realLib)) {
        renameSync(backupDir, realLib);
      }
      throw err;
    }

    return {
      status:
        fromSchema === targetSchema && fromArticleFormat === targetArticleFormat
          ? "up-to-date"
          : "migrated",
      libraryDir: realLib,
      libraryId: afterLib.config.libraryId,
      fromSchemaVersion: fromSchema,
      toSchemaVersion: targetSchema,
      fromArticleFormatVersion: fromArticleFormat,
      toArticleFormatVersion: targetArticleFormat,
      verification,
      backupDir: null,
    };
  } finally {
    if (existsSync(stagingCopyDir)) {
      rmSync(stagingCopyDir, { recursive: true, force: true });
    }
  }
}
