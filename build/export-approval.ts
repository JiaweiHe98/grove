import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  canonicalJson,
  sha256Hex,
  sha256Prefixed,
} from "../core/index.js";
import {
  parseApprovalRecord,
  type ApprovalDeliveredFile,
  type ApprovalRecord,
  type ApprovalVariantBinding,
} from "../content/index.js";
import type { ChangeSequencesObservation } from "./change-sequences.js";

export type ApprovalValidationReason =
  | "valid"
  | "missing-approval"
  | "unconfirmed"
  | "invalid-schema"
  | "library-mismatch"
  | "scope-mismatch"
  | "mode-mismatch"
  | "roots-mismatch"
  | "members-mismatch"
  | "missing-sequence-history"
  | "source-sequence-changed"
  | "image-sequence-changed"
  | "variant-binding-mismatch"
  | "delivered-files-mismatch";

export interface ApprovalVerificationResult {
  readonly valid: boolean;
  readonly reason: ApprovalValidationReason;
  readonly detail: string;
  readonly approvalPath: string;
  readonly record: ApprovalRecord | null;
}

export interface ExportCandidateSnapshot {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly selectionMode: "category" | "selected";
  readonly roots: readonly string[];
  readonly memberArticleIds: readonly string[];
  readonly sourceChangeSequence: number;
  readonly imageChangeSequence: number;
  readonly variantBindings: readonly ApprovalVariantBinding[];
  readonly deliveredFiles: readonly ApprovalDeliveredFile[];
  readonly candidateDigest: string;
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function getApprovalRecordPath(
  libraryRealRoot: string,
  scopeId: string,
): string {
  assertEntityId(scopeId, "scopeId");
  return join(libraryRealRoot, "records", "approvals", `${scopeId}.json`);
}

/**
 * Computes the deterministic sorted list of delivered files (relative POSIX
 * path, byte count, sha256 digest) for a staged static export package.
 * Excludes the internal `.grove-build-marker.json` ownership marker.
 */
export function collectDeliveredFilesManifest(
  stagingDir: string,
  markerFileName: string,
): readonly ApprovalDeliveredFile[] {
  const absStaging = resolve(stagingDir);
  const files: ApprovalDeliveredFile[] = [];

  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(absStaging, full).split(sep).join("/");
        if (rel === markerFileName) continue;
        const bytes = readFileSync(full);
        files.push({
          relativePath: rel,
          byteCount: bytes.length,
          digest: sha256Prefixed(bytes),
        });
      }
    }
  };
  walk(absStaging);
  files.sort((a, b) => compareLex(a.relativePath, b.relativePath));
  return files;
}

export function computeCandidateDigest(
  snapshot: Omit<ExportCandidateSnapshot, "candidateDigest">,
): string {
  return `sha256:${sha256Hex(canonicalJson(snapshot))}`;
}

function stringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function variantBindingsEqual(
  a: readonly ApprovalVariantBinding[],
  b: readonly ApprovalVariantBinding[],
): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort((x, y) => compareLex(x.articleId, y.articleId));
  const sortedB = [...b].sort((x, y) => compareLex(x.articleId, y.articleId));
  for (let i = 0; i < sortedA.length; i++) {
    const x = sortedA[i]!;
    const y = sortedB[i]!;
    if (
      x.articleId !== y.articleId ||
      x.sourceKind !== y.sourceKind ||
      x.variantRevision !== y.variantRevision ||
      x.contentDigest !== y.contentDigest
    ) {
      return false;
    }
  }
  return true;
}

function deliveredFilesEqual(
  a: readonly ApprovalDeliveredFile[],
  b: readonly ApprovalDeliveredFile[],
): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort((x, y) =>
    compareLex(x.relativePath, y.relativePath),
  );
  const sortedB = [...b].sort((x, y) =>
    compareLex(x.relativePath, y.relativePath),
  );
  for (let i = 0; i < sortedA.length; i++) {
    const x = sortedA[i]!;
    const y = sortedB[i]!;
    if (
      x.relativePath !== y.relativePath ||
      x.byteCount !== y.byteCount ||
      x.digest !== y.digest
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Verifies whether `records/approvals/{scopeId}.json` is an exact, valid,
 * continuous approval for the current staged partial export candidate.
 */
export function verifyExportApproval(input: {
  readonly libraryRealRoot: string;
  readonly candidate: ExportCandidateSnapshot;
  readonly sequenceObservation: ChangeSequencesObservation;
}): ApprovalVerificationResult {
  const { libraryRealRoot, candidate, sequenceObservation } = input;
  const approvalPath = getApprovalRecordPath(
    libraryRealRoot,
    candidate.scopeId,
  );

  if (!existsSync(approvalPath)) {
    return {
      valid: false,
      reason: "missing-approval",
      detail: `No approval record found at records/approvals/${candidate.scopeId}.json`,
      approvalPath,
      record: null,
    };
  }

  let record: ApprovalRecord;
  try {
    const parsed = JSON.parse(readFileSync(approvalPath, "utf8")) as unknown;
    record = parseApprovalRecord(parsed, approvalPath);
  } catch (err) {
    return {
      valid: false,
      reason: "invalid-schema",
      detail:
        err instanceof Error
          ? err.message
          : "Approval record failed schema validation",
      approvalPath,
      record: null,
    };
  }

  if (!record.reviewerConfirmed) {
    return {
      valid: false,
      reason: "unconfirmed",
      detail: "Approval record has reviewerConfirmed=false",
      approvalPath,
      record,
    };
  }

  if (record.libraryId !== candidate.libraryId) {
    return {
      valid: false,
      reason: "library-mismatch",
      detail: `Approval libraryId '${record.libraryId}' does not match '${candidate.libraryId}'`,
      approvalPath,
      record,
    };
  }

  if (record.scopeId !== candidate.scopeId) {
    return {
      valid: false,
      reason: "scope-mismatch",
      detail: `Approval scopeId '${record.scopeId}' does not match '${candidate.scopeId}'`,
      approvalPath,
      record,
    };
  }

  if (record.selectionMode !== candidate.selectionMode) {
    return {
      valid: false,
      reason: "mode-mismatch",
      detail: `Approval selectionMode '${record.selectionMode}' does not match '${candidate.selectionMode}'`,
      approvalPath,
      record,
    };
  }

  if (!stringArraysEqual(record.roots, candidate.roots)) {
    return {
      valid: false,
      reason: "roots-mismatch",
      detail: "Export scope roots changed since approval",
      approvalPath,
      record,
    };
  }

  if (!stringArraysEqual(record.memberArticleIds, candidate.memberArticleIds)) {
    return {
      valid: false,
      reason: "members-mismatch",
      detail: "Export memberArticleIds changed since approval",
      approvalPath,
      record,
    };
  }

  if (!sequenceObservation.hadContinuousHistory) {
    return {
      valid: false,
      reason: "missing-sequence-history",
      detail:
        "Continuous device change-sequences history is absent; re-review is required",
      approvalPath,
      record,
    };
  }

  if (record.sourceChangeSequence !== candidate.sourceChangeSequence) {
    return {
      valid: false,
      reason: "source-sequence-changed",
      detail: `Source change sequence advanced (${String(record.sourceChangeSequence)} -> ${String(candidate.sourceChangeSequence)}); re-review is required even if bytes were restored`,
      approvalPath,
      record,
    };
  }

  if (record.imageChangeSequence !== candidate.imageChangeSequence) {
    return {
      valid: false,
      reason: "image-sequence-changed",
      detail: `Image change sequence advanced (${String(record.imageChangeSequence)} -> ${String(candidate.imageChangeSequence)}); re-review is required`,
      approvalPath,
      record,
    };
  }

  if (
    !variantBindingsEqual(record.variantBindings, candidate.variantBindings)
  ) {
    return {
      valid: false,
      reason: "variant-binding-mismatch",
      detail:
        "Article variant bindings or source digests changed since approval",
      approvalPath,
      record,
    };
  }

  if (!deliveredFilesEqual(record.deliveredFiles, candidate.deliveredFiles)) {
    return {
      valid: false,
      reason: "delivered-files-mismatch",
      detail: "Delivered file paths or byte digests changed since approval",
      approvalPath,
      record,
    };
  }

  return {
    valid: true,
    reason: "valid",
    detail:
      "Approval matches exact scope, sequences, variants, and delivered bytes",
    approvalPath,
    record,
  };
}

/**
 * Writes an external approval record at `records/approvals/{scopeId}.json`
 * strictly outside the delivered static package, after validating against the
 * frozen `record-approval.schema.json` contract.
 */
export function writeExportApprovalRecord(input: {
  readonly libraryRealRoot: string;
  readonly candidate: ExportCandidateSnapshot;
  readonly reviewedAt?: string;
}): { readonly approvalPath: string; readonly record: ApprovalRecord } {
  const approvalPath = getApprovalRecordPath(
    input.libraryRealRoot,
    input.candidate.scopeId,
  );
  const rawRecord: ApprovalRecord = {
    schemaVersion: 1,
    libraryId: input.candidate.libraryId,
    scopeId: input.candidate.scopeId,
    selectionMode: input.candidate.selectionMode,
    roots: [...input.candidate.roots],
    memberArticleIds: [...input.candidate.memberArticleIds],
    sourceChangeSequence: input.candidate.sourceChangeSequence,
    imageChangeSequence: input.candidate.imageChangeSequence,
    variantBindings: input.candidate.variantBindings.map((b) =>
      b.variantRevision !== undefined
        ? {
            articleId: b.articleId,
            sourceKind: b.sourceKind,
            variantRevision: b.variantRevision,
            contentDigest: b.contentDigest,
          }
        : {
            articleId: b.articleId,
            sourceKind: b.sourceKind,
            contentDigest: b.contentDigest,
          },
    ),
    deliveredFiles: input.candidate.deliveredFiles.map((f) => ({
      relativePath: f.relativePath,
      byteCount: f.byteCount,
      digest: f.digest,
    })),
    reviewerConfirmed: true,
    reviewedAt: input.reviewedAt ?? new Date().toISOString(),
  };

  // Validate against strict Zod schema before persisting.
  const validated = parseApprovalRecord(rawRecord, approvalPath);

  try {
    mkdirSync(dirname(approvalPath), { recursive: true });
    const tmpPath = `${approvalPath}.tmp-${String(process.pid)}-${String(Date.now())}`;
    writeFileSync(tmpPath, JSON.stringify(validated, null, 2) + "\n", "utf8");
    renameSync(tmpPath, approvalPath);
  } catch (err) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      `Failed to write approval record at records/approvals/${validated.scopeId}.json`,
      { field: "approval", cause: err },
    );
  }

  return { approvalPath, record: validated };
}
