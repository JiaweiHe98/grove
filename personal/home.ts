import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
} from "../core/index.js";

export function resolveGroveHome(override?: string): string {
  if (override !== undefined && override.length > 0) {
    return resolve(override);
  }
  const envHome = process.env["GROVE_HOME"];
  if (envHome !== undefined && envHome.length > 0) {
    return resolve(envHome);
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "grove");
  }
  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"];
    return join(
      localAppData && localAppData.length > 0
        ? localAppData
        : join(homedir(), "AppData", "Local"),
      "grove",
    );
  }
  const xdgState = process.env["XDG_STATE_HOME"];
  return join(
    xdgState && xdgState.length > 0
      ? xdgState
      : join(homedir(), ".local", "state"),
    "grove",
  );
}

export function getBindingsPath(groveHome: string): string {
  return join(groveHome, "bindings.json");
}

export function getLocksDir(groveHome: string): string {
  return join(groveHome, "locks");
}

export function getLibraryStateDir(
  groveHome: string,
  libraryId: string,
): string {
  assertEntityId(libraryId, "libraryId");
  return join(groveHome, "libraries", libraryId);
}

export function getLibraryPreviewDir(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryStateDir(groveHome, libraryId), "preview");
}

export function getLibraryOperationsDir(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryStateDir(groveHome, libraryId), "operations");
}

export function getLibraryOperationReceiptsDir(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryOperationsDir(groveHome, libraryId), "receipts");
}

export function getLibraryDraftsDir(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryStateDir(groveHome, libraryId), "note-drafts");
}

export function getLibraryReadingStatePath(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryStateDir(groveHome, libraryId), "reading-state.json");
}

export function getLibraryGrantsPath(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryOperationsDir(groveHome, libraryId), "grants.json");
}

export function getLibraryIsolatedDir(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(operationId, "operationId");
  return join(
    getLibraryStateDir(groveHome, libraryId),
    "isolated",
    operationId,
  );
}

export function getLibraryParkedDir(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(operationId, "operationId");
  return join(getLibraryStateDir(groveHome, libraryId), "parked", operationId);
}

export function getLibraryNoticesPath(
  groveHome: string,
  libraryId: string,
): string {
  return join(
    getLibraryStateDir(groveHome, libraryId),
    "notices",
    "user-notices.json",
  );
}

export function getLibraryArchiveTargetPath(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(operationId, "operationId");
  return join(
    getLibraryOperationsDir(groveHome, libraryId),
    `${operationId}.archive-target.json`,
  );
}

export function isSubPathOrSame(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function resolveRealOrParent(targetPath: string): string {
  const abs = resolve(targetPath);
  if (existsSync(abs)) {
    return realpathSync(abs);
  }
  const parent = dirname(abs);
  if (parent === abs) {
    return abs;
  }
  const leaf = abs.slice(parent.length).replace(/^[/\\]+/, "");
  return join(resolveRealOrParent(parent), leaf);
}

export function assertContainedPath(
  rootDir: string,
  candidatePath: string,
  field = "path",
): string {
  const realRoot = resolveRealOrParent(rootDir);
  const realCandidate = resolveRealOrParent(candidatePath);
  if (!isSubPathOrSame(realRoot, realCandidate)) {
    throw new GroveError(
      GROVE_ERROR_CODES.PATH_ESCAPE,
      "Resolved path escapes allowed directory",
      { field },
    );
  }
  return realCandidate;
}
