import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";

export interface AtomicWriteHooks {
  readonly beforeRename?: (ctx: {
    readonly targetPath: string;
    readonly tempPath: string;
  }) => void;
  readonly afterWriteBeforeReply?: (ctx: {
    readonly targetPath: string;
  }) => void;
}

function fsyncDirectoryBestEffort(dirPath: string): void {
  let fd: number | undefined;
  try {
    fd = openSync(dirPath, constants.O_RDONLY);
    fsyncSync(fd);
  } catch {
    // Some platforms/filesystems disallow fsync on directory descriptors.
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors on best-effort directory sync.
      }
    }
  }
}

function writeAllSync(fd: number, data: Buffer): void {
  let offset = 0;
  while (offset < data.length) {
    const written = writeSync(fd, data, offset, data.length - offset);
    if (written <= 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Short write while persisting file",
      );
    }
    offset += written;
  }
}

/**
 * Durably writes content via same-directory temp file, fsync, close, and atomic rename.
 * Error messages never expose absolute filesystem paths or file contents.
 */
export function atomicWriteFile(
  targetPath: string,
  content: string,
  hooks?: AtomicWriteHooks,
): void {
  const dir = dirname(targetPath);
  const tempPath = join(
    dir,
    `.tmp-${process.pid}-${randomBytes(8).toString("hex")}`,
  );
  let fd: number | undefined;
  let renamed = false;

  try {
    mkdirSync(dir, { recursive: true });
    fd = openSync(
      tempPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600,
    );
    const buffer = Buffer.from(content, "utf8");
    writeAllSync(fd, buffer);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure during rollback.
      }
    }
    try {
      if (existsSync(tempPath)) unlinkSync(tempPath);
    } catch {
      // Ignore temp cleanup failure.
    }
    if (err instanceof GroveError) throw err;
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Failed to stage durable file write",
    );
  }

  // Allow deterministic crash injection between durable temp sync and rename.
  if (hooks?.beforeRename !== undefined) {
    hooks.beforeRename({ targetPath, tempPath });
  }

  try {
    renameSync(tempPath, targetPath);
    renamed = true;
    fsyncDirectoryBestEffort(dir);
  } catch {
    if (!renamed) {
      try {
        if (existsSync(tempPath)) unlinkSync(tempPath);
      } catch {
        // Ignore temp cleanup failure.
      }
    }
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Failed to commit durable file write",
    );
  }
}

export function atomicWriteJson(
  targetPath: string,
  value: unknown,
  hooks?: AtomicWriteHooks,
): void {
  const serialized = JSON.stringify(value, null, 2) + "\n";
  atomicWriteFile(targetPath, serialized, hooks);
}

/**
 * Moves a JSON record across partitions by durably writing the destination
 * before removing the source so the record is never absent during a crash.
 */
export function atomicMoveJson(
  sourcePath: string,
  destPath: string,
  value: unknown,
  hooks?: AtomicWriteHooks,
): void {
  atomicWriteJson(destPath, value, hooks);
  if (sourcePath !== destPath) {
    try {
      unlinkSync(sourcePath);
    } catch {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Failed to finalize partition move",
      );
    }
    fsyncDirectoryBestEffort(dirname(sourcePath));
  }
}

export function readJsonFile(filePath: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Failed to read stored JSON record",
    );
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Stored JSON record is malformed",
    );
  }
}

export function listJsonFilesInDir(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const entries = readdirSync(dirPath, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isFile() && entry.name.endsWith(".json")) {
      results.push(join(dirPath, entry.name));
    }
  }
  results.sort();
  return results;
}

export function listJsonFilesRecursive(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const results: string[] = [];
  const walk = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        results.push(full);
      }
    }
  };
  walk(dirPath);
  return results;
}

export function unlinkFileIfExists(filePath: string): boolean {
  try {
    unlinkSync(filePath);
    fsyncDirectoryBestEffort(dirname(filePath));
    return true;
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      err.code === "ENOENT"
    ) {
      return false;
    }
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Failed to remove stored file",
    );
  }
}
