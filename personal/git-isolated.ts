import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";

export interface CommitIsolatedPathsOptions {
  readonly repoDir: string;
  readonly tempIndexDir: string;
  readonly stagePaths: readonly string[];
  readonly removePaths: readonly string[];
  readonly commitMessage: string;
  readonly envOverrides?: Readonly<Record<string, string>>;
}

function buildGitEnv(
  extra?: Readonly<Record<string, string>>,
  withFallbackAuthor = false,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    ...(withFallbackAuthor
      ? {
          GIT_AUTHOR_NAME: process.env["GIT_AUTHOR_NAME"] ?? "Grove Program",
          GIT_AUTHOR_EMAIL:
            process.env["GIT_AUTHOR_EMAIL"] ?? "grove-program@example.invalid",
          GIT_COMMITTER_NAME:
            process.env["GIT_COMMITTER_NAME"] ?? "Grove Program",
          GIT_COMMITTER_EMAIL:
            process.env["GIT_COMMITTER_EMAIL"] ??
            "grove-program@example.invalid",
        }
      : {}),
    ...extra,
  };
  return env;
}

function execGit(
  cwd: string,
  args: readonly string[],
  envExtra?: Readonly<Record<string, string>>,
  withFallbackAuthor = false,
): string {
  try {
    return execFileSync("git", [...args], {
      cwd,
      env: buildGitEnv(envExtra, withFallbackAuthor),
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Git repository operation failed",
    );
  }
}

export function isGitRepository(repoDir: string): boolean {
  try {
    const out = execGit(repoDir, ["rev-parse", "--is-inside-work-tree"]).trim();
    return out === "true";
  } catch {
    return false;
  }
}

export function hasGitHead(repoDir: string): boolean {
  try {
    execGit(repoDir, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

export function getGitHeadSha(repoDir: string): string | undefined {
  if (!hasGitHead(repoDir)) return undefined;
  return execGit(repoDir, ["rev-parse", "HEAD"]).trim();
}

export function hashGitBlobFromFile(
  repoDir: string,
  absFilePath: string,
): string {
  return execGit(repoDir, ["hash-object", "--", absFilePath]).trim();
}

/**
 * Lists tracked blobs under `paths` at `HEAD` as `posixRelPath -> blobOid`.
 * Returns an empty map when `HEAD` is unborn.
 */
export function listGitHeadTreeEntries(
  repoDir: string,
  paths: readonly string[],
): Map<string, string> {
  const entries = new Map<string, string>();
  if (!hasGitHead(repoDir) || paths.length === 0) {
    return entries;
  }
  const raw = execGit(repoDir, ["ls-tree", "-r", "-z", "HEAD", "--", ...paths]);
  for (const record of raw.split("\0")) {
    if (record.length === 0) continue;
    const tabIdx = record.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = record.slice(0, tabIdx).trim().split(/\s+/);
    const relPath = record.slice(tabIdx + 1);
    const objType = meta[1];
    const oid = meta[2];
    if (objType === "blob" && oid && relPath) {
      entries.set(relPath, oid);
    }
  }
  return entries;
}

/**
 * Finds deduplicated commit SHAs matching a knowledge batch ID via either
 * exact commit subject (`knowledge batch <batchId>`) or modifying
 * `records/changes/<batchId>.json`. Used by `resume` to distinguish 0, 1
 * (unique proof), or >=2 (ambiguous) commits without inspecting note bodies.
 */
export function findCommitsMatchingBatch(
  repoDir: string,
  batchId: string,
): readonly string[] {
  if (!hasGitHead(repoDir)) return [];
  const matches = new Set<string>();
  const targetSubject = `knowledge batch ${batchId}`;
  const logSubjects = execGit(repoDir, ["log", "--all", "--format=%H%x09%s"]);
  for (const line of logSubjects.split(/\r?\n/)) {
    if (!line) continue;
    const tabIdx = line.indexOf("\t");
    if (tabIdx === -1) continue;
    const sha = line.slice(0, tabIdx).trim();
    const subject = line.slice(tabIdx + 1).trim();
    if (sha && subject === targetSubject) {
      matches.add(sha);
    }
  }

  const changePath = `records/changes/${batchId}.json`;
  const pathCommits = execGit(repoDir, [
    "log",
    "--all",
    "--format=%H",
    "--",
    changePath,
  ]);
  for (const line of pathCommits.split(/\r?\n/)) {
    const sha = line.trim();
    if (sha) {
      matches.add(sha);
    }
  }

  return [...matches];
}

function resolveAuthorEnvFallback(repoDir: string): boolean {
  let hasName = Boolean(process.env["GIT_AUTHOR_NAME"]);
  let hasEmail = Boolean(process.env["GIT_AUTHOR_EMAIL"]);
  if (!hasName) {
    try {
      hasName =
        execGit(repoDir, ["config", "--get", "user.name"]).trim() !== "";
    } catch {
      hasName = false;
    }
  }
  if (!hasEmail) {
    try {
      hasEmail =
        execGit(repoDir, ["config", "--get", "user.email"]).trim() !== "";
    } catch {
      hasEmail = false;
    }
  }
  return !(hasName && hasEmail);
}

/**
 * Commits ONLY `stagePaths` and `removePaths` using a temporary GIT_INDEX_FILE
 * so unrelated user-staged changes in `.git/index` remain untouched.
 * Never executes `git push`.
 */
export function commitIsolatedPaths(
  options: CommitIsolatedPathsOptions,
): string {
  mkdirSync(options.tempIndexDir, { recursive: true });
  const tempIndexPath = join(
    options.tempIndexDir,
    `.git-index-${process.pid}-${randomBytes(8).toString("hex")}`,
  );
  const indexEnv: Record<string, string> = {
    GIT_INDEX_FILE: tempIndexPath,
    ...options.envOverrides,
  };
  const oldHead = getGitHeadSha(options.repoDir);
  const useFallbackAuthor = resolveAuthorEnvFallback(options.repoDir);
  let commitId: string;

  try {
    if (oldHead !== undefined) {
      execGit(options.repoDir, ["read-tree", oldHead], indexEnv);
    }
    if (options.removePaths.length > 0) {
      execGit(
        options.repoDir,
        ["rm", "--cached", "--ignore-unmatch", "--", ...options.removePaths],
        indexEnv,
      );
    }
    if (options.stagePaths.length > 0) {
      execGit(options.repoDir, ["add", "--", ...options.stagePaths], indexEnv);
    }
    const treeId = execGit(options.repoDir, ["write-tree"], indexEnv).trim();
    const commitArgs =
      oldHead !== undefined
        ? ["commit-tree", treeId, "-p", oldHead, "-m", options.commitMessage]
        : ["commit-tree", treeId, "-m", options.commitMessage];
    commitId = execGit(
      options.repoDir,
      commitArgs,
      indexEnv,
      useFallbackAuthor,
    ).trim();

    if (oldHead !== undefined) {
      execGit(
        options.repoDir,
        ["update-ref", "HEAD", commitId, oldHead],
        options.envOverrides,
      );
    } else {
      execGit(
        options.repoDir,
        ["update-ref", "HEAD", commitId],
        options.envOverrides,
      );
    }

    // Sync ONLY the committed paths in the user's real `.git/index` so unrelated staged work stays intact.
    const touchedPaths = [
      ...new Set([...options.stagePaths, ...options.removePaths]),
    ];
    if (touchedPaths.length > 0) {
      execGit(
        options.repoDir,
        ["reset", "HEAD", "--", ...touchedPaths],
        options.envOverrides,
      );
    }
  } finally {
    try {
      if (existsSync(tempIndexPath)) {
        unlinkSync(tempIndexPath);
      }
    } catch {
      // Ignore cleanup failure for temporary index file.
    }
  }

  return commitId;
}
