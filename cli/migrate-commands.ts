import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { GROVE_ERROR_CODES, GroveError, isGroveError } from "../core/index.js";
import {
  CURRENT_ARTICLE_FORMAT_VERSION,
  CURRENT_KNOWLEDGE_SCHEMA_VERSION,
  migrateKnowledgeLibrary,
} from "../build/index.js";
import { favoritesRecordSchema, noteRecordSchema } from "../personal/index.js";

export interface MigrateCliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface PersonalTextFreeSummary {
  readonly libraryId: string;
  readonly schemaVersion: number;
  readonly activeCount: number;
  readonly withdrawnCount: number;
  readonly archivedCount: number;
  readonly protectedCount: number;
  readonly favoritesCount: number;
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error(`Missing value for flag ${flag}`);
  }
  return next;
}

/**
 * Program-only, text-free personal store verification for `grove migrate`.
 * Validates every note JSON and favorites.json against strict v1 schemas and
 * checks libraryId match, returning ONLY aggregate counts (never private note bodies).
 */
export function verifyPersonalStoreTextFree(
  personalDir: string,
  expectedLibraryId: string,
): PersonalTextFreeSummary {
  const abs = resolve(personalDir);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new GroveError(
      GROVE_ERROR_CODES.NOT_FOUND,
      "Personal repository directory does not exist",
      { field: "personalDir" },
    );
  }
  const realRoot = realpathSync(abs);
  let activeCount = 0;
  let withdrawnCount = 0;
  let archivedCount = 0;
  let protectedCount = 0;
  let favoritesCount = 0;
  const seenNoteIds = new Set<string>();

  const scanPartition = (
    partition: "active" | "withdrawn" | "archive",
  ): void => {
    const dir = join(realRoot, partition);
    if (!existsSync(dir)) return;
    const walk = (cur: string): void => {
      for (const entry of readdirSync(cur, { withFileTypes: true })) {
        const full = join(cur, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith(".json")) {
          let raw: Record<string, unknown>;
          try {
            raw = JSON.parse(readFileSync(full, "utf8")) as Record<
              string,
              unknown
            >;
          } catch {
            throw new GroveError(
              GROVE_ERROR_CODES.INVALID_NOTE,
              `Malformed personal note JSON in ${partition} partition`,
              { field: partition },
            );
          }
          if (raw["schemaVersion"] !== 1) {
            throw new GroveError(
              GROVE_ERROR_CODES.INVALID_CONFIG,
              `Unknown personal note schemaVersion '${String(raw["schemaVersion"])}'; refusing automatic downgrade or rewrite`,
              { field: "schemaVersion" },
            );
          }
          const parsed = noteRecordSchema.safeParse(raw);
          if (!parsed.success) {
            throw new GroveError(
              GROVE_ERROR_CODES.INVALID_NOTE,
              `Invalid personal note schema in ${partition} partition`,
              { field: partition },
            );
          }
          const note = parsed.data;
          if (note.libraryId !== expectedLibraryId) {
            throw new GroveError(
              GROVE_ERROR_CODES.INVALID_BINDING,
              "Personal note libraryId does not match knowledge libraryId",
              { field: "libraryId" },
            );
          }
          if (seenNoteIds.has(note.noteId)) {
            throw new GroveError(
              GROVE_ERROR_CODES.INVALID_NOTE,
              "Duplicate noteId detected across personal partitions",
              { field: "noteId" },
            );
          }
          seenNoteIds.add(note.noteId);
          if (partition === "active") activeCount++;
          else if (partition === "withdrawn") withdrawnCount++;
          else archivedCount++;
          if (note.agentKeepOut) protectedCount++;
        }
      }
    };
    walk(dir);
  };

  scanPartition("active");
  scanPartition("withdrawn");
  scanPartition("archive");

  const favPath = join(realRoot, "favorites.json");
  if (existsSync(favPath)) {
    let rawFav: Record<string, unknown>;
    try {
      rawFav = JSON.parse(readFileSync(favPath, "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_CONFIG,
        "Malformed favorites.json in personal store",
        { field: "favorites.json" },
      );
    }
    if (rawFav["schemaVersion"] !== 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_CONFIG,
        `Unknown favorites schemaVersion '${String(rawFav["schemaVersion"])}'; refusing automatic downgrade or rewrite`,
        { field: "schemaVersion" },
      );
    }
    const parsedFav = favoritesRecordSchema.safeParse(rawFav);
    if (!parsedFav.success) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_CONFIG,
        "Invalid favorites.json schema in personal store",
        { field: "favorites.json" },
      );
    }
    if (parsedFav.data.libraryId !== expectedLibraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "favorites.json libraryId does not match knowledge libraryId",
        { field: "libraryId" },
      );
    }
    favoritesCount = parsedFav.data.items.length;
  }

  return {
    libraryId: expectedLibraryId,
    schemaVersion: 1,
    activeCount,
    withdrawnCount,
    archivedCount,
    protectedCount,
    favoritesCount,
  };
}

export async function runMigrateCommand(
  argv: readonly string[],
): Promise<MigrateCliResult> {
  if (argv.includes("--help") || argv.includes("-h")) {
    return {
      exitCode: 0,
      stdout:
        [
          "Usage:",
          "  grove migrate --library <dir> [--personal <dir>] [--target-version <int>] [--dry-run] [--json]",
        ].join("\n") + "\n",
      stderr: "",
    };
  }

  let libraryDir = "";
  let personalDir: string | undefined;
  let targetVersion = CURRENT_KNOWLEDGE_SCHEMA_VERSION;
  let dryRun = false;
  let json = false;

  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--library") {
        libraryDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--personal") {
        personalDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--target-version") {
        const raw = readFlagValue(argv, i, arg);
        const parsed = Number.parseInt(raw, 10);
        if (!Number.isInteger(parsed) || String(parsed) !== raw) {
          throw new Error(`Invalid --target-version '${raw}'`);
        }
        targetVersion = parsed;
        i++;
      } else if (arg === "--dry-run") {
        dryRun = true;
      } else if (arg === "--json") {
        json = true;
      } else {
        throw new Error(`Unknown flag '${arg}'`);
      }
    }

    if (!libraryDir) {
      throw new Error("Flag --library <dir> is required");
    }

    const knowledgeResult = migrateKnowledgeLibrary({
      libraryDir,
      targetSchemaVersion: targetVersion,
      targetArticleFormatVersion:
        targetVersion === CURRENT_KNOWLEDGE_SCHEMA_VERSION
          ? CURRENT_ARTICLE_FORMAT_VERSION
          : targetVersion,
      dryRun,
    });

    const personalSummary =
      personalDir !== undefined
        ? verifyPersonalStoreTextFree(personalDir, knowledgeResult.libraryId)
        : null;

    const payload = {
      ...knowledgeResult,
      personalSummary,
    };

    if (json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(payload, null, 2) + "\n",
        stderr: "",
      };
    }

    return {
      exitCode: 0,
      stdout: `Migrated ${knowledgeResult.libraryId} (${knowledgeResult.status}, schema v${String(knowledgeResult.toSchemaVersion)}, ${String(knowledgeResult.verification.articleCount)} articles${personalSummary ? `, personal: ${String(personalSummary.activeCount)} active / ${String(personalSummary.withdrawnCount)} withdrawn / ${String(personalSummary.archivedCount)} archived` : ""})\n`,
      stderr: "",
    };
  } catch (err) {
    const message = isGroveError(err)
      ? `${err.code}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
    if (json) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: JSON.stringify({ error: message }) + "\n",
      };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${message}\n`,
    };
  }
}
