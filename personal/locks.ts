import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  sha256Hex,
  type LockFileRecord,
} from "../core/index.js";
import { getLocksDir } from "./home.js";
import { lockFileSchema } from "./schemas.js";

export interface LockOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly noteId?: string;
  readonly lockKey?: string;
  readonly timeoutMs?: number;
  readonly leaseMs?: number;
  readonly pollIntervalMs?: number;
  readonly now?: () => number;
}

export interface AcquiredLock {
  readonly lockKey: string;
  readonly lockPath: string;
  readonly record: LockFileRecord;
  release(): void;
}

export interface NoteLockTarget {
  readonly libraryId: string;
  readonly noteId: string;
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_LEASE_MS = 30000;
const DEFAULT_POLL_MS = 12;

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function noteLockKey(libraryId: string, noteId: string): string {
  assertEntityId(libraryId, "libraryId");
  assertEntityId(noteId, "noteId");
  return `note:${libraryId}:${noteId}`;
}

export function libraryLockKey(libraryId: string, scope: string): string {
  assertEntityId(libraryId, "libraryId");
  return `library:${libraryId}:${scope}`;
}

export function knowledgeCommitLockKey(libraryId: string): string {
  return libraryLockKey(libraryId, "knowledge-commit");
}

export function deviceBindingsLockKey(): string {
  return "device:bindings";
}

export function operationLockKey(
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(libraryId, "libraryId");
  assertEntityId(operationId, "operationId");
  return `operation:${libraryId}:${operationId}`;
}

export function resolveLockPath(groveHome: string, lockKey: string): string {
  const safePrefix = lockKey
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const digest = sha256Hex(lockKey).slice(0, 16);
  return join(
    getLocksDir(groveHome),
    `${safePrefix || "lock"}-${digest}.lock.json`,
  );
}

export function sortNoteLockTargets(
  targets: readonly NoteLockTarget[],
): NoteLockTarget[] {
  const sorted = [...targets].sort((a, b) => {
    const libCmp = compareCodeUnits(a.libraryId, b.libraryId);
    if (libCmp !== 0) return libCmp;
    return compareCodeUnits(a.noteId, b.noteId);
  });
  const deduped: NoteLockTarget[] = [];
  for (const target of sorted) {
    assertEntityId(target.libraryId, "libraryId");
    assertEntityId(target.noteId, "noteId");
    const prev = deduped[deduped.length - 1];
    if (
      prev === undefined ||
      prev.libraryId !== target.libraryId ||
      prev.noteId !== target.noteId
    ) {
      deduped.push({ libraryId: target.libraryId, noteId: target.noteId });
    }
  }
  return deduped;
}

function isErrnoCode(err: unknown, code: string): boolean {
  return Boolean(
    err &&
    typeof err === "object" &&
    "code" in err &&
    (err as { code?: unknown }).code === code,
  );
}

function isPidDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    // ESRCH means no such process; EPERM means the process exists under another UID.
    return isErrnoCode(err, "ESRCH");
  }
}

function inspectStaleLock(
  lockPath: string,
  nowMs: number,
  leaseMs: number,
):
  | {
      readonly stale: true;
      readonly dev: number;
      readonly ino: number;
      readonly raw: string;
    }
  | { readonly stale: false } {
  try {
    const st = statSync(lockPath);
    const raw = readFileSync(lockPath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      // Only reclaim unreadable/empty lockfiles after a grace window so a live writer mid-write isn't evicted.
      const graceMs = Math.min(leaseMs, 5000);
      return nowMs - st.mtimeMs > graceMs
        ? { stale: true, dev: st.dev, ino: st.ino, raw }
        : { stale: false };
    }
    const check = lockFileSchema.safeParse(parsed);
    if (!check.success) {
      const graceMs = Math.min(leaseMs, 5000);
      return nowMs - st.mtimeMs > graceMs
        ? { stale: true, dev: st.dev, ino: st.ino, raw }
        : { stale: false };
    }
    const expiresMs = Date.parse(check.data.leaseExpiresAt);
    const expired = !Number.isFinite(expiresMs) || expiresMs < nowMs;
    const dead = isPidDead(check.data.pid);
    if (expired || dead) {
      return { stale: true, dev: st.dev, ino: st.ino, raw };
    }
    return { stale: false };
  } catch (err) {
    if (isErrnoCode(err, "ENOENT")) {
      return { stale: false };
    }
    return { stale: false };
  }
}

export function unlinkIfSameIdentity(
  filePath: string,
  expected: {
    readonly dev: number;
    readonly ino: number;
    readonly raw?: string;
  },
): boolean {
  try {
    const curStat = statSync(filePath);
    if (curStat.dev !== expected.dev || curStat.ino !== expected.ino) {
      return false;
    }
    if (expected.raw !== undefined) {
      const curRaw = readFileSync(filePath, "utf8");
      if (curRaw !== expected.raw) {
        return false;
      }
    }
    unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function tryReclaimStaleLock(
  lockPath: string,
  nowMs: number,
  leaseMs: number,
): boolean {
  const candidate = inspectStaleLock(lockPath, nowMs, leaseMs);
  if (!candidate.stale) return false;

  const reclaimPath = `${lockPath}.reclaim`;
  const ownGuardPayload = `${process.pid}:${nowMs}:${randomBytes(6).toString("hex")}`;
  let reclaimFd: number | undefined;
  let ownGuardIdentity: {
    readonly dev: number;
    readonly ino: number;
    readonly raw: string;
  };
  try {
    reclaimFd = openSync(
      reclaimPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600,
    );
    writeSync(reclaimFd, ownGuardPayload);
    const guardStat = statSync(reclaimPath);
    closeSync(reclaimFd);
    reclaimFd = undefined;
    ownGuardIdentity = {
      dev: guardStat.dev,
      ino: guardStat.ino,
      raw: ownGuardPayload,
    };
  } catch (err) {
    if (reclaimFd !== undefined) {
      try {
        closeSync(reclaimFd);
      } catch {
        // Ignore close failure.
      }
    }
    if (isErrnoCode(err, "EEXIST")) {
      // Clear an abandoned reclaim guard after a brief grace period, verifying dev/ino identity
      // immediately before unlink so a concurrently created fresh guard is never deleted.
      try {
        const guardStat = statSync(reclaimPath);
        const guardRaw = readFileSync(reclaimPath, "utf8");
        if (nowMs - guardStat.mtimeMs > Math.min(leaseMs, 5000)) {
          unlinkIfSameIdentity(reclaimPath, {
            dev: guardStat.dev,
            ino: guardStat.ino,
            raw: guardRaw,
          });
        }
      } catch {
        // Ignore guard inspection race.
      }
    }
    return false;
  }

  try {
    // Re-verify file identity and exact contents inside the reclaim guard to avoid unlinking a fresh lock.
    const curStat = statSync(lockPath);
    const curRaw = readFileSync(lockPath, "utf8");
    if (
      curStat.dev === candidate.dev &&
      curStat.ino === candidate.ino &&
      curRaw === candidate.raw
    ) {
      unlinkSync(lockPath);
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    unlinkIfSameIdentity(reclaimPath, ownGuardIdentity);
  }
}

export async function acquireLock(options: LockOptions): Promise<AcquiredLock> {
  assertEntityId(options.libraryId, "libraryId");
  if (options.noteId !== undefined) {
    assertEntityId(options.noteId, "noteId");
  }
  const lockKey =
    options.lockKey ??
    (options.noteId !== undefined
      ? noteLockKey(options.libraryId, options.noteId)
      : libraryLockKey(options.libraryId, "library"));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  const now = options.now ?? (() => Date.now());

  const locksDir = getLocksDir(options.groveHome);
  mkdirSync(locksDir, { recursive: true });
  const lockPath = resolveLockPath(options.groveHome, lockKey);

  const startedAt = now();
  const deadline = startedAt + timeoutMs;

  while (true) {
    const nowMs = now();
    const record: LockFileRecord = {
      schemaVersion: 1,
      lockKey,
      libraryId: options.libraryId,
      ...(options.noteId !== undefined ? { noteId: options.noteId } : {}),
      pid: process.pid,
      acquiredAt: new Date(nowMs).toISOString(),
      leaseExpiresAt: new Date(nowMs + leaseMs).toISOString(),
    };
    const serialized = JSON.stringify(record, null, 2) + "\n";

    let fd: number | undefined;
    try {
      fd = openSync(
        lockPath,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
        0o600,
      );
      writeSync(fd, serialized, undefined, "utf8");
      const ownStat = statSync(lockPath);
      closeSync(fd);
      fd = undefined;

      let released = false;
      return {
        lockKey,
        lockPath,
        record,
        release(): void {
          if (released) return;
          released = true;
          try {
            const st = statSync(lockPath);
            const raw = readFileSync(lockPath, "utf8");
            if (
              st.dev === ownStat.dev &&
              st.ino === ownStat.ino &&
              raw === serialized
            ) {
              unlinkSync(lockPath);
            }
          } catch {
            // Lock already gone or replaced after lease expiry.
          }
        },
      };
    } catch (err) {
      if (fd !== undefined) {
        try {
          closeSync(fd);
          unlinkSync(lockPath);
        } catch {
          // Ignore rollback failure.
        }
      }
      if (!isErrnoCode(err, "EEXIST")) {
        throw new GroveError(
          GROVE_ERROR_CODES.PERSISTENCE_ERROR,
          "Failed to acquire cross-process lockfile",
          { field: "lockKey" },
        );
      }
      if (tryReclaimStaleLock(lockPath, nowMs, leaseMs)) {
        continue;
      }
      if (now() >= deadline) {
        throw new GroveError(
          GROVE_ERROR_CODES.LOCK_TIMEOUT,
          "Timed out acquiring cross-process lock",
          { field: "lockKey" },
        );
      }
      const jitter = Math.floor(
        Math.random() * Math.max(1, Math.floor(pollIntervalMs / 2)),
      );
      await delay(pollIntervalMs + jitter);
    }
  }
}

export async function withLock<T>(
  options: LockOptions,
  fn: (lock: AcquiredLock) => Promise<T> | T,
): Promise<T> {
  const lock = await acquireLock(options);
  try {
    return await fn(lock);
  } finally {
    lock.release();
  }
}

/**
 * Acquires note locks strictly sorted by (libraryId, noteId) BEFORE any
 * library knowledge-commit lock to guarantee deadlock-free cross-process ordering.
 */
export async function withOrderedLocks<T>(
  options: {
    readonly groveHome: string;
    readonly noteTargets: readonly NoteLockTarget[];
    readonly knowledgeCommitLibraryId?: string;
    readonly timeoutMs?: number;
    readonly leaseMs?: number;
    readonly pollIntervalMs?: number;
    readonly now?: () => number;
  },
  fn: (locks: readonly AcquiredLock[]) => Promise<T> | T,
): Promise<T> {
  const sortedTargets = sortNoteLockTargets(options.noteTargets);
  const acquired: AcquiredLock[] = [];
  try {
    for (const target of sortedTargets) {
      const lock = await acquireLock({
        groveHome: options.groveHome,
        libraryId: target.libraryId,
        noteId: target.noteId,
        lockKey: noteLockKey(target.libraryId, target.noteId),
        ...(options.timeoutMs !== undefined
          ? { timeoutMs: options.timeoutMs }
          : {}),
        ...(options.leaseMs !== undefined ? { leaseMs: options.leaseMs } : {}),
        ...(options.pollIntervalMs !== undefined
          ? { pollIntervalMs: options.pollIntervalMs }
          : {}),
        ...(options.now !== undefined ? { now: options.now } : {}),
      });
      acquired.push(lock);
    }
    if (options.knowledgeCommitLibraryId !== undefined) {
      const commitLock = await acquireLock({
        groveHome: options.groveHome,
        libraryId: options.knowledgeCommitLibraryId,
        lockKey: knowledgeCommitLockKey(options.knowledgeCommitLibraryId),
        ...(options.timeoutMs !== undefined
          ? { timeoutMs: options.timeoutMs }
          : {}),
        ...(options.leaseMs !== undefined ? { leaseMs: options.leaseMs } : {}),
        ...(options.pollIntervalMs !== undefined
          ? { pollIntervalMs: options.pollIntervalMs }
          : {}),
        ...(options.now !== undefined ? { now: options.now } : {}),
      });
      acquired.push(commitLock);
    }
    return await fn(acquired);
  } finally {
    for (let i = acquired.length - 1; i >= 0; i--) {
      acquired[i]!.release();
    }
  }
}
