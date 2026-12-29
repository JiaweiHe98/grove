import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  canonicalJson,
  sha256Prefixed,
  type OperationJournalRecord,
} from "../core/index.js";
import {
  atomicWriteJson,
  readJsonFile,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import {
  getLibraryOperationReceiptsDir,
  getLibraryOperationsDir,
} from "./home.js";
import { operationJournalSchema } from "./schemas.js";

export interface OperationReceipt<T = unknown> {
  readonly schemaVersion: 1;
  readonly operationId: string;
  readonly libraryId: string;
  readonly requestFingerprint: string;
  readonly statusCode: number;
  readonly body: T;
  readonly recordedAt: string;
}

export interface IdempotentResult<T> {
  readonly replayed: boolean;
  readonly statusCode: number;
  readonly body: T;
}

export function computeRequestFingerprint(payload: unknown): string {
  return sha256Prefixed(canonicalJson(payload));
}

function getJournalPath(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(libraryId, "libraryId");
  assertEntityId(operationId, "operationId");
  return join(
    getLibraryOperationsDir(groveHome, libraryId),
    `${operationId}.json`,
  );
}

function getReceiptPath(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(libraryId, "libraryId");
  assertEntityId(operationId, "operationId");
  return join(
    getLibraryOperationReceiptsDir(groveHome, libraryId),
    `${operationId}.json`,
  );
}

function readJournalIfExists(
  journalPath: string,
  libraryId: string,
): OperationJournalRecord | undefined {
  if (!existsSync(journalPath)) return undefined;
  const raw = readJsonFile(journalPath);
  const parsed = operationJournalSchema.safeParse(raw);
  if (!parsed.success || parsed.data.libraryId !== libraryId) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Stored operation journal record is invalid or mismatched",
      { field: "operationId" },
    );
  }
  const d = parsed.data;
  return {
    schemaVersion: 1,
    operationId: d.operationId,
    libraryId: d.libraryId,
    targetId: d.targetId,
    expectedRevision: d.expectedRevision,
    requestFingerprint: d.requestFingerprint,
    stage: d.stage,
    ...(d.batchId !== undefined ? { batchId: d.batchId } : {}),
    ...(d.resultRef !== undefined ? { resultRef: d.resultRef } : {}),
    updatedAt: d.updatedAt,
  };
}

function readReceiptIfExists<T>(
  receiptPath: string,
  expectedFingerprint: string,
  libraryId: string,
  operationId: string,
): OperationReceipt<T> | undefined {
  if (!existsSync(receiptPath)) return undefined;
  const raw = readJsonFile(receiptPath);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GroveError(
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      "Stored operation receipt is invalid",
      { field: "operationId" },
    );
  }
  const rec = raw as Record<string, unknown>;
  if (
    rec["schemaVersion"] !== 1 ||
    rec["operationId"] !== operationId ||
    rec["libraryId"] !== libraryId ||
    rec["requestFingerprint"] !== expectedFingerprint ||
    typeof rec["statusCode"] !== "number" ||
    typeof rec["recordedAt"] !== "string"
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.OPERATION_CONFLICT,
      "Stored operation receipt conflicts with request",
      { field: "operationId" },
    );
  }
  return {
    schemaVersion: 1,
    operationId,
    libraryId,
    requestFingerprint: expectedFingerprint,
    statusCode: rec["statusCode"],
    body: rec["body"] as T,
    recordedAt: rec["recordedAt"],
  };
}

/**
 * Executes a mutation with durable idempotency inside the caller's lock.
 * Must be called only AFTER auth, binding, permission, and input schema checks.
 */
export async function executeIdempotentOperation<T>(options: {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly operationId: string;
  readonly targetId: string;
  readonly expectedRevision: number;
  readonly requestFingerprint: string;
  readonly nowIso: string;
  readonly hooks?: AtomicWriteHooks;
  readonly execute: () =>
    | Promise<{ readonly statusCode: number; readonly body: T }>
    | { readonly statusCode: number; readonly body: T };
  readonly onReplay?: (body: T) => Promise<void> | void;
}): Promise<IdempotentResult<T>> {
  const journalPath = getJournalPath(
    options.groveHome,
    options.libraryId,
    options.operationId,
  );
  const receiptPath = getReceiptPath(
    options.groveHome,
    options.libraryId,
    options.operationId,
  );

  const existing = readJournalIfExists(journalPath, options.libraryId);
  if (existing !== undefined) {
    if (existing.requestFingerprint !== options.requestFingerprint) {
      throw new GroveError(
        GROVE_ERROR_CODES.OPERATION_CONFLICT,
        "Operation ID was already used with a different request payload",
        { field: "operationId" },
      );
    }
    const receipt = readReceiptIfExists<T>(
      receiptPath,
      options.requestFingerprint,
      options.libraryId,
      options.operationId,
    );
    if (receipt !== undefined) {
      if (options.onReplay !== undefined) {
        await options.onReplay(receipt.body);
      }
      return {
        replayed: true,
        statusCode: receipt.statusCode,
        body: receipt.body,
      };
    }
    if (existing.stage !== "registered" && existing.stage !== "preparing") {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Operation completed earlier without a replay receipt",
        { field: "operationId" },
      );
    }
  }

  const outcome = await options.execute();

  const receipt: OperationReceipt<T> = {
    schemaVersion: 1,
    operationId: options.operationId,
    libraryId: options.libraryId,
    requestFingerprint: options.requestFingerprint,
    statusCode: outcome.statusCode,
    body: outcome.body,
    recordedAt: options.nowIso,
  };
  const journal: OperationJournalRecord = {
    schemaVersion: 1,
    operationId: options.operationId,
    libraryId: options.libraryId,
    targetId: options.targetId,
    expectedRevision: options.expectedRevision,
    requestFingerprint: options.requestFingerprint,
    stage: "result-recorded",
    resultRef: `receipts/${options.operationId}.json`,
    updatedAt: options.nowIso,
  };

  atomicWriteJson(receiptPath, receipt);
  atomicWriteJson(journalPath, journal);

  if (options.hooks?.afterWriteBeforeReply !== undefined) {
    options.hooks.afterWriteBeforeReply({ targetPath: journalPath });
  }

  return {
    replayed: false,
    statusCode: outcome.statusCode,
    body: outcome.body,
  };
}
