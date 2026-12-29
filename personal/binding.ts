import { randomBytes } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  type BindingsRegistry,
  type DeviceBindingRecord,
} from "../core/index.js";
import {
  atomicWriteJson,
  listJsonFilesInDir,
  listJsonFilesRecursive,
  readJsonFile,
} from "./fs-atomic.js";
import { getBindingsPath, isSubPathOrSame, resolveGroveHome } from "./home.js";
import { deviceBindingsLockKey, withLock } from "./locks.js";
import {
  bindingsRegistrySchema,
  changeBatchSchema,
  favoritesRecordSchema,
  knowledgeConfigSchema,
  noteRecordSchema,
} from "./schemas.js";

export const DEFAULT_PORT = 4317;
const DEVICE_LOCK_LIBRARY_ID = "grove-device";

export interface BindLibraryOptions {
  readonly libraryDir: string;
  readonly personalDir?: string;
  readonly port?: number;
  readonly groveHome?: string;
  readonly now?: () => number;
  readonly generateId?: () => string;
}

function toBindingRecord(input: {
  bindingId: string;
  libraryId: string;
  knowledgeRoot: string;
  personalRoot?: string | undefined;
  mode: "static" | "personal";
  port: number;
  updatedAt: string;
}): DeviceBindingRecord {
  return {
    bindingId: input.bindingId,
    libraryId: input.libraryId,
    knowledgeRoot: input.knowledgeRoot,
    ...(input.personalRoot !== undefined
      ? { personalRoot: input.personalRoot }
      : {}),
    mode: input.mode,
    port: input.port,
    updatedAt: input.updatedAt,
  };
}

function assertExistingDirectory(targetPath: string, field: string): string {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Configured ${field} directory does not exist`,
      { field },
    );
  }
  let real: string;
  try {
    real = realpathSync(abs);
    if (!statSync(real).isDirectory()) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        `Configured ${field} path is not a directory`,
        { field },
      );
    }
  } catch (err) {
    if (err instanceof GroveError) throw err;
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Configured ${field} directory is not accessible`,
      { field },
    );
  }
  return real;
}

function loadKnowledgeConfigReadOnly(knowledgeRoot: string): {
  readonly libraryId: string;
  readonly name: string;
} {
  const configPath = join(knowledgeRoot, "knowledge.config.json");
  if (!existsSync(configPath)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Missing knowledge.config.json in library directory",
      { field: "libraryDir" },
    );
  }
  let raw: unknown;
  try {
    raw = readJsonFile(configPath);
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Malformed or unreadable knowledge.config.json",
      { field: "libraryDir" },
    );
  }
  const parsed = knowledgeConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Unsupported or invalid knowledge.config.json format",
      { field: "libraryDir" },
    );
  }
  return {
    libraryId: parsed.data.libraryId,
    name: parsed.data.name,
  };
}

/**
 * Scans an existing personal store read-only to verify schema versions,
 * library identity, and absence of cross-partition duplicate note IDs.
 * Never exposes note text or modifies any file on failure.
 */
function verifyPersonalDirectoryReadOnly(
  personalRoot: string,
  expectedLibraryId: string,
): void {
  const favoritesPath = join(personalRoot, "favorites.json");
  if (existsSync(favoritesPath)) {
    let raw: unknown;
    try {
      raw = readJsonFile(favoritesPath);
    } catch {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Malformed or unreadable favorites.json in personal store",
        { field: "personalDir" },
      );
    }
    const parsed = favoritesRecordSchema.safeParse(raw);
    if (!parsed.success) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Unsupported or invalid favorites.json schema in personal store",
        { field: "personalDir" },
      );
    }
    if (parsed.data.libraryId !== expectedLibraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Personal favorites.json belongs to a different library",
        { field: "personalDir" },
      );
    }
  }

  const seenNoteIds = new Set<string>();
  for (const partition of ["active", "withdrawn", "archive"] as const) {
    const files = listJsonFilesRecursive(join(personalRoot, partition));
    for (const filePath of files) {
      let raw: unknown;
      try {
        raw = readJsonFile(filePath);
      } catch {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Malformed or unreadable record in personal store",
          { field: "personalDir" },
        );
      }
      const parsed = noteRecordSchema.safeParse(raw);
      if (!parsed.success) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Unsupported or invalid note record schema in personal store",
          { field: "personalDir" },
        );
      }
      if (parsed.data.libraryId !== expectedLibraryId) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Personal note record belongs to a different library",
          { field: "personalDir" },
        );
      }
      if (seenNoteIds.has(parsed.data.noteId)) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Duplicate note record detected across personal partitions",
          { field: "personalDir" },
        );
      }
      seenNoteIds.add(parsed.data.noteId);
    }
  }

  const changeFiles = listJsonFilesInDir(
    join(personalRoot, "records", "changes"),
  );
  for (const filePath of changeFiles) {
    let raw: unknown;
    try {
      raw = readJsonFile(filePath);
    } catch {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Malformed or unreadable change batch record in personal store",
        { field: "personalDir" },
      );
    }
    const parsed = changeBatchSchema.safeParse(raw);
    if (!parsed.success) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Unsupported or invalid change batch schema in personal store",
        { field: "personalDir" },
      );
    }
    if (parsed.data.libraryId !== expectedLibraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Personal change batch record belongs to a different library",
        { field: "personalDir" },
      );
    }
  }
}

export function loadBindingsRegistry(groveHome?: string): BindingsRegistry {
  const home = resolveGroveHome(groveHome);
  const bindingsPath = getBindingsPath(home);
  if (!existsSync(bindingsPath)) {
    return { schemaVersion: 1, bindings: [] };
  }
  let raw: unknown;
  try {
    raw = readJsonFile(bindingsPath);
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Malformed or unreadable device bindings registry",
      { field: "groveHome" },
    );
  }
  const parsed = bindingsRegistrySchema.safeParse(raw);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Unsupported or invalid device bindings registry format",
      { field: "groveHome" },
    );
  }
  return {
    schemaVersion: 1,
    bindings: parsed.data.bindings.map((b) => toBindingRecord(b)),
  };
}

export function getActiveBinding(
  libraryId: string,
  groveHome?: string,
): DeviceBindingRecord | undefined {
  assertEntityId(libraryId, "libraryId");
  const registry = loadBindingsRegistry(groveHome);
  return registry.bindings.find((b) => b.libraryId === libraryId);
}

/**
 * Validates library and optional personal directories read-only, then writes a
 * fresh bindingId into $GROVE_HOME/bindings.json under the device bindings lock.
 * Every call generates a brand-new bindingId so A -> B -> A always revokes old sessions.
 */
export async function bindLibrary(
  options: BindLibraryOptions,
): Promise<DeviceBindingRecord> {
  const port = options.port ?? DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Port must be an integer between 1024 and 65535",
      { field: "port" },
    );
  }

  const knowledgeRoot = assertExistingDirectory(
    options.libraryDir,
    "libraryDir",
  );
  const config = loadKnowledgeConfigReadOnly(knowledgeRoot);

  let personalRoot: string | undefined;
  if (options.personalDir !== undefined) {
    personalRoot = assertExistingDirectory(options.personalDir, "personalDir");
    if (
      isSubPathOrSame(knowledgeRoot, personalRoot) ||
      isSubPathOrSame(personalRoot, knowledgeRoot)
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        "Knowledge library and personal directories must be strictly disjoint",
        { field: "personalDir" },
      );
    }
    verifyPersonalDirectoryReadOnly(personalRoot, config.libraryId);
  }

  const groveHome = resolveGroveHome(options.groveHome);
  const now = options.now ?? (() => Date.now());
  const generateId =
    options.generateId ?? (() => `bind-${randomBytes(8).toString("hex")}`);

  return withLock(
    {
      groveHome,
      libraryId: DEVICE_LOCK_LIBRARY_ID,
      lockKey: deviceBindingsLockKey(),
    },
    () => {
      const existing = loadBindingsRegistry(groveHome);
      const bindingId = assertEntityId(generateId(), "bindingId");
      const nextRecord: DeviceBindingRecord = {
        bindingId,
        libraryId: config.libraryId,
        knowledgeRoot,
        ...(personalRoot !== undefined ? { personalRoot } : {}),
        mode: personalRoot !== undefined ? "personal" : "static",
        port,
        updatedAt: new Date(now()).toISOString(),
      };
      const others = existing.bindings.filter(
        (b) => b.libraryId !== config.libraryId,
      );
      const nextRegistry: BindingsRegistry = {
        schemaVersion: 1,
        bindings: [...others, nextRecord],
      };
      atomicWriteJson(getBindingsPath(groveHome), nextRegistry);
      return nextRecord;
    },
  );
}
