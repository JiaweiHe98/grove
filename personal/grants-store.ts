import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
} from "../core/index.js";
import { atomicWriteJson, readJsonFile } from "./fs-atomic.js";
import { getLibraryGrantsPath, getLibraryNoticesPath } from "./home.js";
import { libraryLockKey, withLock } from "./locks.js";
import {
  grantsRegistrySchema,
  userNoticesRegistrySchema,
  type GrantsRegistryRecord,
  type NoteGrantRecord,
  type UserNoticeRecord,
} from "./schemas.js";

function grantsLockKey(libraryId: string): string {
  return libraryLockKey(libraryId, "grants");
}

function noticesLockKey(libraryId: string): string {
  return libraryLockKey(libraryId, "notices");
}

function readGrantsUnsafe(
  groveHome: string,
  libraryId: string,
): GrantsRegistryRecord {
  const path = getLibraryGrantsPath(groveHome, libraryId);
  if (!existsSync(path)) {
    return { schemaVersion: 1, grants: [] };
  }
  const raw = readJsonFile(path);
  const parsed = grantsRegistrySchema.safeParse(raw);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Stored grants registry is invalid",
      { field: "grants" },
    );
  }
  return parsed.data;
}

export async function loadGrantsRegistry(
  groveHome: string,
  libraryId: string,
): Promise<GrantsRegistryRecord> {
  assertEntityId(libraryId, "libraryId");
  return withLock(
    { groveHome, libraryId, lockKey: grantsLockKey(libraryId) },
    () => readGrantsUnsafe(groveHome, libraryId),
  );
}

export async function issueGrant(options: {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly batchId: string;
  readonly noteId: string;
  readonly issuedAtRevision: number;
  readonly scope: "queue" | "individual";
  readonly issuedAt: string;
  readonly grantId?: string;
}): Promise<NoteGrantRecord> {
  assertEntityId(options.libraryId, "libraryId");
  assertEntityId(options.batchId, "batchId");
  assertEntityId(options.noteId, "noteId");
  const grantId = assertEntityId(
    options.grantId ?? `grant-${randomBytes(8).toString("hex")}`,
    "grantId",
  );
  return withLock(
    {
      groveHome: options.groveHome,
      libraryId: options.libraryId,
      lockKey: grantsLockKey(options.libraryId),
    },
    () => {
      const registry = readGrantsUnsafe(options.groveHome, options.libraryId);
      const record: NoteGrantRecord = {
        schemaVersion: 1,
        grantId,
        batchId: options.batchId,
        libraryId: options.libraryId,
        noteId: options.noteId,
        issuedAtRevision: options.issuedAtRevision,
        scope: options.scope,
        valid: true,
        issuedAt: options.issuedAt,
      };
      const next: GrantsRegistryRecord = {
        schemaVersion: 1,
        grants: [...registry.grants, record],
      };
      atomicWriteJson(
        getLibraryGrantsPath(options.groveHome, options.libraryId),
        next,
      );
      return record;
    },
  );
}

export async function lookupGrant(options: {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly grantId: string;
  readonly noteId: string;
}): Promise<NoteGrantRecord | undefined> {
  assertEntityId(options.libraryId, "libraryId");
  assertEntityId(options.grantId, "grantId");
  assertEntityId(options.noteId, "noteId");
  return withLock(
    {
      groveHome: options.groveHome,
      libraryId: options.libraryId,
      lockKey: grantsLockKey(options.libraryId),
    },
    () => {
      const registry = readGrantsUnsafe(options.groveHome, options.libraryId);
      return registry.grants.find(
        (g) =>
          g.grantId === options.grantId &&
          g.libraryId === options.libraryId &&
          g.noteId === options.noteId,
      );
    },
  );
}

export async function invalidateGrant(options: {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly grantId: string;
}): Promise<boolean> {
  assertEntityId(options.libraryId, "libraryId");
  assertEntityId(options.grantId, "grantId");
  return withLock(
    {
      groveHome: options.groveHome,
      libraryId: options.libraryId,
      lockKey: grantsLockKey(options.libraryId),
    },
    () => {
      const registry = readGrantsUnsafe(options.groveHome, options.libraryId);
      let changed = false;
      const grants = registry.grants.map((g) => {
        if (g.grantId === options.grantId && g.valid) {
          changed = true;
          return { ...g, valid: false };
        }
        return g;
      });
      if (changed) {
        atomicWriteJson(
          getLibraryGrantsPath(options.groveHome, options.libraryId),
          { schemaVersion: 1, grants },
        );
      }
      return changed;
    },
  );
}

/**
 * Invalidates all grants for `(libraryId, noteId)`. Safe to invoke while
 * holding `noteLock`, `knowledgeCommitLock`, or `operationLock` because
 * `grantsLock` is always the innermost lock in the ordering hierarchy.
 */
export async function invalidateGrantsForNote(
  groveHome: string,
  libraryId: string,
  noteId: string,
): Promise<number> {
  assertEntityId(libraryId, "libraryId");
  assertEntityId(noteId, "noteId");
  return withLock(
    { groveHome, libraryId, lockKey: grantsLockKey(libraryId) },
    () => {
      const path = getLibraryGrantsPath(groveHome, libraryId);
      if (!existsSync(path)) return 0;
      const registry = readGrantsUnsafe(groveHome, libraryId);
      let count = 0;
      const grants = registry.grants.map((g) => {
        if (g.libraryId === libraryId && g.noteId === noteId && g.valid) {
          count++;
          return { ...g, valid: false };
        }
        return g;
      });
      if (count > 0) {
        atomicWriteJson(path, { schemaVersion: 1, grants });
      }
      return count;
    },
  );
}

function readNoticesUnsafe(
  groveHome: string,
  libraryId: string,
): UserNoticeRecord[] {
  const path = getLibraryNoticesPath(groveHome, libraryId);
  if (!existsSync(path)) return [];
  const raw = readJsonFile(path);
  const parsed = userNoticesRegistrySchema.safeParse(raw);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Stored user notices registry is invalid",
      { field: "notices" },
    );
  }
  return [...parsed.data.notices];
}

export async function loadUserNotices(
  groveHome: string,
  libraryId: string,
): Promise<readonly UserNoticeRecord[]> {
  assertEntityId(libraryId, "libraryId");
  return withLock(
    { groveHome, libraryId, lockKey: noticesLockKey(libraryId) },
    () => readNoticesUnsafe(groveHome, libraryId),
  );
}

export async function appendUserNotice(options: {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly code: UserNoticeRecord["code"];
  readonly operationId: string;
  readonly recordedAt: string;
}): Promise<UserNoticeRecord> {
  assertEntityId(options.libraryId, "libraryId");
  assertEntityId(options.operationId, "operationId");
  return withLock(
    {
      groveHome: options.groveHome,
      libraryId: options.libraryId,
      lockKey: noticesLockKey(options.libraryId),
    },
    () => {
      const notices = readNoticesUnsafe(options.groveHome, options.libraryId);
      const existing = notices.find(
        (n) => n.operationId === options.operationId && n.code === options.code,
      );
      if (existing !== undefined) return existing;
      const notice: UserNoticeRecord = {
        noticeId: `notice-${randomBytes(6).toString("hex")}`,
        libraryId: options.libraryId,
        code: options.code,
        operationId: options.operationId,
        recordedAt: options.recordedAt,
        audience: "user-only",
      };
      atomicWriteJson(
        getLibraryNoticesPath(options.groveHome, options.libraryId),
        { schemaVersion: 1, notices: [...notices, notice] },
      );
      return notice;
    },
  );
}
