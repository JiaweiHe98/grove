import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  sha256Hex,
  validateRelativePosixPath,
  type Anchor,
  type NoteCategory,
  type NoteRecord,
  type NoteResolution,
  type OperationJournalRecord,
  type OperationStage,
  type ProcessingState,
} from "../core/index.js";
import {
  atomicMoveJson,
  atomicWriteJson,
  listJsonFilesInDir,
  listJsonFilesRecursive,
  readJsonFile,
  unlinkFileIfExists,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import {
  commitIsolatedPaths,
  findCommitsMatchingBatch,
  hashGitBlobFromFile,
  isGitRepository,
  listGitHeadTreeEntries,
} from "./git-isolated.js";
import {
  appendUserNotice,
  invalidateGrant,
  invalidateGrantsForNote,
  issueGrant,
  loadGrantsRegistry,
  lookupGrant,
} from "./grants-store.js";
import {
  assertContainedPath,
  getLibraryArchiveTargetPath,
  getLibraryIsolatedDir,
  getLibraryOperationsDir,
  getLibraryParkedDir,
} from "./home.js";
import {
  libraryLockKey,
  operationLockKey,
  withLock,
  withOrderedLocks,
} from "./locks.js";
import { computeRequestFingerprint } from "./operations.js";
import {
  FEEDBACK_CATEGORIES,
  archiveTargetSchema,
  changeBatchSchema,
  favoritesRecordSchema,
  isolatedEditManifestSchema,
  noteRecordSchema,
  operationJournalSchema,
  type ArchiveTargetRecord,
  type IsolatedEditManifest,
} from "./schemas.js";

export type WorkflowChannel =
  | "queueResponse"
  | "readResponse"
  | "errorResponse"
  | "logs"
  | "traces"
  | "snapshotReceipt";

export interface WorkflowFaultHooks {
  readonly beforeKnowledgeCommit?: (ctx: {
    readonly operationId: string;
    readonly batchId: string;
  }) => void;
  readonly afterKnowledgeCommitBeforeJournal?: (ctx: {
    readonly operationId: string;
    readonly batchId: string;
    readonly commitRef: string;
  }) => void;
  readonly beforeArchiveMove?: (ctx: {
    readonly operationId: string;
    readonly noteId: string;
    readonly archiveYear: string;
  }) => void;
  readonly afterArchiveWriteBeforeUnlink?: (ctx: {
    readonly operationId: string;
    readonly noteId: string;
    readonly destPath: string;
  }) => void;
  readonly afterArchiveBeforeJournal?: (ctx: {
    readonly operationId: string;
    readonly noteId: string;
    readonly archiveYear: string;
  }) => void;
  readonly beforeSnapshotCommit?: (ctx: { readonly batchId: string }) => void;
}

export interface NotesWorkflowServiceOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly knowledgeRoot: string;
  readonly personalRoot: string;
  readonly now?: () => number;
  readonly generateId?: (prefix: string) => string;
  readonly hooks?: WorkflowFaultHooks;
  readonly onEvent?: (channel: WorkflowChannel, payload: unknown) => void;
}

export interface QueueItemSummary {
  readonly noteId: string;
  readonly category: NoteCategory;
  readonly revision: number;
  readonly attachmentState: NoteRecord["attachmentState"];
  readonly grantId: string;
}

export interface QueueWorkflowResult {
  readonly status: 200;
  readonly batchId: string;
  readonly libraryId: string;
  readonly items: readonly QueueItemSummary[];
}

export interface ReadableNoteSummary {
  readonly noteId: string;
  readonly libraryId: string;
  readonly articleId: string;
  readonly revision: number;
  readonly category: NoteCategory;
  readonly attachmentState: NoteRecord["attachmentState"];
  readonly body: string;
  readonly anchor: Anchor;
  readonly parentNoteId?: string;
}

export interface ReadWorkflowResult {
  readonly status: 200;
  readonly note: ReadableNoteSummary;
}

export interface BeginWorkflowResult {
  readonly status: 200;
  readonly operationId: string;
  readonly noteId: string;
  readonly batchId: string;
  readonly stage: OperationStage;
  readonly replayed: boolean;
}

export interface CommitWorkflowResult {
  readonly status: 200;
  readonly operationId: string;
  readonly noteId: string;
  readonly batchId: string;
  readonly commitRef: string;
  readonly disposition: "committed";
  readonly replayed: boolean;
}

export interface ArchiveWorkflowResult {
  readonly status: 200;
  readonly archived: true;
  readonly operationId: string;
  readonly noteId: string;
  readonly batchId?: string;
  readonly archiveYear?: string;
  readonly revision?: number;
  readonly knowledgeCommitRef?: string;
  readonly replayed: boolean;
}

export interface ResumeWorkflowResult {
  readonly status: 200;
  readonly operationId: string;
  readonly noteId: string;
  readonly stage: OperationStage;
  readonly commitRef?: string;
  readonly completedSteps: readonly string[];
}

export interface SnapshotReceipt {
  readonly added: number;
  readonly updated: number;
  readonly archived: number;
  readonly commitId: string;
}

export interface WorkflowErrorDetail {
  readonly status: 400 | 403 | 409 | 500;
  readonly code: GroveError["code"];
  readonly message: string;
  readonly disposition?: "parked-for-user-only";
  readonly stage?: OperationStage | "missing";
}

export class WorkflowError extends GroveError {
  readonly status: 400 | 403 | 409 | 500;
  readonly disposition: "parked-for-user-only" | undefined;
  readonly stage: OperationStage | "missing" | undefined;

  constructor(detail: WorkflowErrorDetail) {
    super(detail.code, detail.message);
    this.name = "WorkflowError";
    this.status = detail.status;
    this.disposition = detail.disposition;
    this.stage = detail.stage;
  }

  toSafeDetail(): WorkflowErrorDetail {
    return {
      status: this.status,
      code: this.code,
      message: this.message,
      ...(this.disposition !== undefined
        ? { disposition: this.disposition }
        : {}),
      ...(this.stage !== undefined ? { stage: this.stage } : {}),
    };
  }
}

interface LocatedPartitionFile {
  readonly partition: "active" | "withdrawn" | "archive";
  readonly filePath: string;
}

type ValidatedNoteRead =
  | {
      readonly ok: true;
      readonly record: NoteRecord;
      readonly filePath: string;
    }
  | { readonly ok: false };

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toPosixRelative(rootDir: string, absPath: string): string {
  return relative(rootDir, absPath).split(sep).join("/");
}

function partitionMatchesState(
  partition: "active" | "withdrawn" | "archive",
  state: ProcessingState,
): boolean {
  return (
    (partition === "active" && state === "Active") ||
    (partition === "withdrawn" && state === "Withdrawn") ||
    (partition === "archive" && state === "Archived")
  );
}

function toAnchor(input: {
  scope: Anchor["scope"];
  contentVersion: string;
  textVersion: string;
  headingPath?: readonly string[] | undefined;
  startBlockId?: string | undefined;
  endBlockId?: string | undefined;
  startOffset?: number | undefined;
  endOffset?: number | undefined;
  selectedText?: string | undefined;
  prefixContext?: string | undefined;
  suffixContext?: string | undefined;
}): Anchor {
  return {
    scope: input.scope,
    contentVersion: input.contentVersion,
    textVersion: input.textVersion,
    ...(input.headingPath !== undefined
      ? { headingPath: [...input.headingPath] }
      : {}),
    ...(input.startBlockId !== undefined
      ? { startBlockId: input.startBlockId }
      : {}),
    ...(input.endBlockId !== undefined ? { endBlockId: input.endBlockId } : {}),
    ...(input.startOffset !== undefined
      ? { startOffset: input.startOffset }
      : {}),
    ...(input.endOffset !== undefined ? { endOffset: input.endOffset } : {}),
    ...(input.selectedText !== undefined
      ? { selectedText: input.selectedText }
      : {}),
    ...(input.prefixContext !== undefined
      ? { prefixContext: input.prefixContext }
      : {}),
    ...(input.suffixContext !== undefined
      ? { suffixContext: input.suffixContext }
      : {}),
  };
}

function toResolution(input: {
  noteId: string;
  batchId: string;
  processedAt: string;
  resultSummary: string;
  knowledgeCommitRef?: string | undefined;
}): NoteResolution {
  return {
    noteId: input.noteId,
    batchId: input.batchId,
    processedAt: input.processedAt,
    resultSummary: input.resultSummary,
    ...(input.knowledgeCommitRef !== undefined
      ? { knowledgeCommitRef: input.knowledgeCommitRef }
      : {}),
  };
}

function toNoteRecord(input: {
  noteId: string;
  libraryId: string;
  articleId: string;
  revision: number;
  category: NoteCategory;
  agentKeepOut: boolean;
  body: string;
  highlightColor?: NoteRecord["highlightColor"] | undefined;
  parentNoteId?: string | undefined;
  initialAnchor: Parameters<typeof toAnchor>[0];
  anchor: Parameters<typeof toAnchor>[0];
  processingState: ProcessingState;
  attachmentState: NoteRecord["attachmentState"];
  createdAt: string;
  updatedAt: string;
  archiveYear?: string | undefined;
  resolution?: Parameters<typeof toResolution>[0] | undefined;
}): NoteRecord {
  return {
    schemaVersion: 1,
    noteId: input.noteId,
    libraryId: input.libraryId,
    articleId: input.articleId,
    revision: input.revision,
    category: input.category,
    agentKeepOut: input.agentKeepOut,
    body: input.body,
    ...(input.highlightColor !== undefined
      ? { highlightColor: input.highlightColor }
      : {}),
    ...(input.parentNoteId !== undefined
      ? { parentNoteId: input.parentNoteId }
      : {}),
    initialAnchor: toAnchor(input.initialAnchor),
    anchor: toAnchor(input.anchor),
    processingState: input.processingState,
    attachmentState: input.attachmentState,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    ...(input.archiveYear !== undefined
      ? { archiveYear: input.archiveYear }
      : {}),
    ...(input.resolution !== undefined
      ? { resolution: toResolution(input.resolution) }
      : {}),
  };
}

function normalizeAllowedIsolatedPath(rawRelPath: string): string {
  const normalized = validateRelativePosixPath(rawRelPath, "isolatedFiles");
  const lower = normalized.toLowerCase();
  if (
    lower === ".git" ||
    lower.startsWith(".git/") ||
    lower.includes("/.git/")
  ) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.PATH_ESCAPE,
      message: "Isolated edits must never target Git metadata",
    });
  }
  if (
    !normalized.startsWith("content/") &&
    !normalized.startsWith("records/changes/")
  ) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_PATH,
      message:
        "Isolated edits may only touch paths under content/ or records/changes/",
    });
  }
  return normalized;
}

function getJournalPath(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  assertEntityId(operationId, "operationId");
  return join(
    getLibraryOperationsDir(groveHome, libraryId),
    `${operationId}.json`,
  );
}

function getIsolatedFilesDir(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  return join(
    getLibraryIsolatedDir(groveHome, libraryId, operationId),
    "files",
  );
}

function getIsolatedManifestPath(
  groveHome: string,
  libraryId: string,
  operationId: string,
): string {
  return join(
    getLibraryIsolatedDir(groveHome, libraryId, operationId),
    "manifest.json",
  );
}

/**
 * Restricted program-only workflow service implementing `queue`, `read`,
 * `begin`, `stageIsolatedEdit`, `commit`, `archive`, `resume`, and `snapshot`.
 *
 * Lock ordering invariant:
 *   noteLock(libraryId, noteId)
 *     -> knowledgeCommitLock(libraryId)
 *     -> operationLock(libraryId, operationId)
 *     -> grantsLock(libraryId) / noticesLock(libraryId)
 */
export class NotesWorkflowService {
  private readonly groveHome: string;
  private readonly libraryId: string;
  private readonly knowledgeRoot: string;
  private readonly personalRoot: string;
  private readonly now: () => number;
  private readonly generateId: (prefix: string) => string;
  private readonly hooks: WorkflowFaultHooks | undefined;
  private readonly onEvent:
    ((channel: WorkflowChannel, payload: unknown) => void) | undefined;

  constructor(options: NotesWorkflowServiceOptions) {
    assertEntityId(options.libraryId, "libraryId");
    this.groveHome = options.groveHome;
    this.libraryId = options.libraryId;
    this.knowledgeRoot = options.knowledgeRoot;
    this.personalRoot = options.personalRoot;
    this.now = options.now ?? (() => Date.now());
    this.generateId =
      options.generateId ??
      ((prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`);
    this.hooks = options.hooks;
    this.onEvent = options.onEvent;
  }

  private emit(channel: WorkflowChannel, payload: unknown): void {
    this.onEvent?.(channel, payload);
  }

  private fail(detail: WorkflowErrorDetail): never {
    const err = new WorkflowError(detail);
    this.emit("errorResponse", err.toSafeDetail());
    this.emit("logs", { level: "warn", code: err.code, status: err.status });
    throw err;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private listAllPartitionFiles(): LocatedPartitionFile[] {
    const found: LocatedPartitionFile[] = [];
    for (const partition of ["active", "withdrawn", "archive"] as const) {
      const files = listJsonFilesRecursive(join(this.personalRoot, partition));
      for (const filePath of files) {
        found.push({ partition, filePath });
      }
    }
    return found;
  }

  private findNoteFiles(noteId: string): LocatedPartitionFile[] {
    assertEntityId(noteId, "noteId");
    const targetName = `${noteId}.json`;
    return this.listAllPartitionFiles().filter(
      (entry) => basename(entry.filePath) === targetName,
    );
  }

  private tryReadNoteFile(entry: LocatedPartitionFile): ValidatedNoteRead {
    let raw: unknown;
    try {
      raw = readJsonFile(entry.filePath);
    } catch {
      return { ok: false };
    }
    const parsed = noteRecordSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      return { ok: false };
    }
    const record = toNoteRecord(parsed.data);
    if (!partitionMatchesState(entry.partition, record.processingState)) {
      return { ok: false };
    }
    return { ok: true, record, filePath: entry.filePath };
  }

  private readUniqueValidNote(noteId: string): ValidatedNoteRead {
    const files = this.findNoteFiles(noteId);
    if (files.length !== 1 || files[0] === undefined) {
      return { ok: false };
    }
    const checked = this.tryReadNoteFile(files[0]);
    if (!checked.ok || checked.record.noteId !== noteId) {
      return { ok: false };
    }
    return checked;
  }

  private readJournalIfExists(
    operationId: string,
  ): OperationJournalRecord | undefined {
    const journalPath = getJournalPath(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    if (!existsSync(journalPath)) return undefined;
    const raw = readJsonFile(journalPath);
    const parsed = operationJournalSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        message: "Stored operation journal record is invalid or mismatched",
        stage: "missing",
      });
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

  private writeJournal(entry: OperationJournalRecord): void {
    const journalPath = getJournalPath(
      this.groveHome,
      this.libraryId,
      entry.operationId,
    );
    atomicWriteJson(journalPath, entry);
  }

  private readArchiveTargetIfExists(
    operationId: string,
  ): ArchiveTargetRecord | undefined {
    const targetPath = getLibraryArchiveTargetPath(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    if (!existsSync(targetPath)) return undefined;
    const raw = readJsonFile(targetPath);
    const parsed = archiveTargetSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        message: "Stored archive target record is invalid",
      });
    }
    return parsed.data;
  }

  private parkIsolatedDir(operationId: string): void {
    const isolatedDir = getLibraryIsolatedDir(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    if (!existsSync(isolatedDir)) return;
    const parkedDir = getLibraryParkedDir(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    mkdirSync(dirname(parkedDir), { recursive: true });
    if (existsSync(parkedDir)) {
      rmSync(parkedDir, { recursive: true, force: true });
    }
    renameSync(isolatedDir, parkedDir);
  }

  private removeIsolatedDirIfExists(operationId: string): void {
    const isolatedDir = getLibraryIsolatedDir(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    if (existsSync(isolatedDir)) {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  }

  private writeIsolatedFilesToHome(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly batchId: string;
    readonly isolatedFiles: Readonly<Record<string, string | Buffer>>;
    readonly createdAt: string;
  }): IsolatedEditManifest {
    const entries = Object.entries(options.isolatedFiles);
    if (entries.length === 0) {
      this.fail({
        status: 400,
        code: GROVE_ERROR_CODES.INVALID_NOTE,
        message: "At least one isolated edit file is required",
      });
    }

    const filesDir = getIsolatedFilesDir(
      this.groveHome,
      this.libraryId,
      options.operationId,
    );
    const normalizedPaths: string[] = [];
    const seen = new Set<string>();

    for (const [rawRelPath, content] of entries) {
      const relPath = normalizeAllowedIsolatedPath(rawRelPath);
      if (seen.has(relPath)) {
        this.fail({
          status: 400,
          code: GROVE_ERROR_CODES.PATH_COLLISION,
          message: "Duplicate normalized path in isolated edit bundle",
        });
      }
      seen.add(relPath);
      const destPath = assertContainedPath(filesDir, join(filesDir, relPath));
      mkdirSync(dirname(destPath), { recursive: true });
      const buf = Buffer.isBuffer(content)
        ? content
        : Buffer.from(content, "utf8");
      writeFileSync(destPath, buf);
      normalizedPaths.push(relPath);
    }

    normalizedPaths.sort(compareCodeUnits);
    const manifest: IsolatedEditManifest = {
      schemaVersion: 1,
      operationId: options.operationId,
      libraryId: this.libraryId,
      noteId: options.noteId,
      batchId: options.batchId,
      files: normalizedPaths,
      createdAt: options.createdAt,
    };
    atomicWriteJson(
      getIsolatedManifestPath(
        this.groveHome,
        this.libraryId,
        options.operationId,
      ),
      manifest,
    );
    return manifest;
  }

  private readIsolatedManifest(operationId: string): IsolatedEditManifest {
    const manifestPath = getIsolatedManifestPath(
      this.groveHome,
      this.libraryId,
      operationId,
    );
    if (!existsSync(manifestPath)) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
        message: "Isolated edit manifest is missing",
      });
    }
    const raw = readJsonFile(manifestPath);
    const parsed = isolatedEditManifestSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        message: "Isolated edit manifest is invalid or mismatched",
      });
    }
    return parsed.data;
  }

  private async verifyGrantAndNoteForRead(options: {
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly grantId: string;
  }): Promise<NoteRecord> {
    const checked = this.readUniqueValidNote(options.noteId);
    if (!checked.ok) {
      this.fail({
        status: 403,
        code: GROVE_ERROR_CODES.FORBIDDEN,
        message: "Restricted note read denied",
      });
    }
    const rec = checked.record;
    const grant = await lookupGrant({
      groveHome: this.groveHome,
      libraryId: this.libraryId,
      grantId: options.grantId,
      noteId: options.noteId,
    });
    if (grant === undefined) {
      this.fail({
        status: 403,
        code: GROVE_ERROR_CODES.FORBIDDEN,
        message: "Restricted note read denied",
      });
    }

    const eligibleCategory =
      grant.scope === "individual" ||
      FEEDBACK_CATEGORIES.has(
        rec.category as
          "Question" | "Correction" | "Improvement" | "Discussion",
      );

    if (
      !grant.valid ||
      grant.issuedAtRevision !== rec.revision ||
      options.expectedRevision !== rec.revision ||
      rec.agentKeepOut !== false ||
      rec.processingState !== "Active" ||
      !eligibleCategory
    ) {
      await invalidateGrant({
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        grantId: options.grantId,
      });
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
        message: "Note state or revision changed after queuing",
      });
    }

    return rec;
  }

  private async hasValidActiveGrant(
    noteId: string,
    expectedRevision: number,
  ): Promise<boolean> {
    const checked = this.readUniqueValidNote(noteId);
    if (!checked.ok) return false;
    const rec = checked.record;
    if (
      rec.agentKeepOut !== false ||
      rec.processingState !== "Active" ||
      rec.revision !== expectedRevision
    ) {
      return false;
    }
    const registry = await loadGrantsRegistry(this.groveHome, this.libraryId);
    return registry.grants.some(
      (g) =>
        g.libraryId === this.libraryId &&
        g.noteId === noteId &&
        g.valid &&
        g.issuedAtRevision === expectedRevision,
    );
  }

  /**
   * Restricted filtered listing (`grove notes queue`).
   * Evaluates each file individually before emitting queue metadata; never
   * enumerates-then-filters private records or exposes bodies.
   */
  async queue(options?: {
    readonly batchId?: string;
    readonly category?: NoteCategory;
    readonly articleId?: string;
    readonly explicitNoteId?: string;
  }): Promise<QueueWorkflowResult> {
    const batchId = assertEntityId(
      options?.batchId ?? this.generateId("batch"),
      "batchId",
    );
    if (options?.articleId !== undefined) {
      assertEntityId(options.articleId, "articleId");
    }

    if (options?.explicitNoteId !== undefined) {
      const noteId = assertEntityId(options.explicitNoteId, "explicitNoteId");
      return withOrderedLocks(
        {
          groveHome: this.groveHome,
          noteTargets: [{ libraryId: this.libraryId, noteId }],
        },
        async () => {
          const checked = this.readUniqueValidNote(noteId);
          if (
            !checked.ok ||
            checked.record.agentKeepOut !== false ||
            checked.record.processingState !== "Active" ||
            (options.category !== undefined &&
              checked.record.category !== options.category) ||
            (options.articleId !== undefined &&
              checked.record.articleId !== options.articleId)
          ) {
            this.fail({
              status: 403,
              code: GROVE_ERROR_CODES.FORBIDDEN,
              message: "Explicit note selection is not eligible or permitted",
            });
          }
          const rec = checked.record;
          const grant = await issueGrant({
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            batchId,
            noteId: rec.noteId,
            issuedAtRevision: rec.revision,
            scope: "individual",
            issuedAt: this.nowIso(),
            grantId: this.generateId("grant"),
          });
          const result: QueueWorkflowResult = {
            status: 200,
            batchId,
            libraryId: this.libraryId,
            items: [
              {
                noteId: rec.noteId,
                category: rec.category,
                revision: rec.revision,
                attachmentState: rec.attachmentState,
                grantId: grant.grantId,
              },
            ],
          };
          this.emit("queueResponse", result);
          this.emit("traces", { op: "queue", mode: "individual", count: 1 });
          return result;
        },
      );
    }

    if (
      options?.category !== undefined &&
      !FEEDBACK_CATEGORIES.has(
        options.category as
          "Question" | "Correction" | "Improvement" | "Discussion",
      )
    ) {
      this.fail({
        status: 403,
        code: GROVE_ERROR_CODES.FORBIDDEN,
        message:
          "Category requires explicit individual selection via --explicit-note",
      });
    }

    const allFiles = this.listAllPartitionFiles();
    const idCounts = new Map<string, number>();
    for (const entry of allFiles) {
      const name = basename(entry.filePath);
      const id = name.endsWith(".json") ? name.slice(0, -5) : name;
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }

    const eligible: NoteRecord[] = [];
    for (const entry of allFiles) {
      if (entry.partition !== "active") continue;
      const checked = this.tryReadNoteFile(entry);
      if (!checked.ok) {
        this.emit("traces", { op: "queue", skipped: "invalid_or_unknown" });
        continue;
      }
      const rec = checked.record;
      const baseName = basename(entry.filePath);
      if (
        baseName !== `${rec.noteId}.json` ||
        (idCounts.get(rec.noteId) ?? 0) !== 1
      ) {
        this.emit("traces", { op: "queue", skipped: "duplicate_note_id" });
        continue;
      }
      if (
        rec.agentKeepOut !== false ||
        rec.processingState !== "Active" ||
        !FEEDBACK_CATEGORIES.has(
          rec.category as
            "Question" | "Correction" | "Improvement" | "Discussion",
        )
      ) {
        continue;
      }
      if (
        options?.category !== undefined &&
        rec.category !== options.category
      ) {
        continue;
      }
      if (
        options?.articleId !== undefined &&
        rec.articleId !== options.articleId
      ) {
        continue;
      }
      eligible.push(rec);
    }

    eligible.sort((a, b) => {
      const tCmp = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      if (tCmp !== 0) return tCmp;
      return compareCodeUnits(a.noteId, b.noteId);
    });

    const items: QueueItemSummary[] = [];
    const issuedAt = this.nowIso();
    for (const rec of eligible) {
      const grant = await issueGrant({
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        batchId,
        noteId: rec.noteId,
        issuedAtRevision: rec.revision,
        scope: "queue",
        issuedAt,
        grantId: this.generateId("grant"),
      });
      items.push({
        noteId: rec.noteId,
        category: rec.category,
        revision: rec.revision,
        attachmentState: rec.attachmentState,
        grantId: grant.grantId,
      });
    }

    const result: QueueWorkflowResult = {
      status: 200,
      batchId,
      libraryId: this.libraryId,
      items,
    };
    this.emit("queueResponse", result);
    this.emit("traces", { op: "queue", mode: "queue", count: items.length });
    return result;
  }

  /**
   * Restricted single-item read (`grove notes read`).
   * Enforces fail-closed validation, grant revocation, and D14 independent
   * parent-endpoint filtering.
   */
  async read(options: {
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly grantId: string;
  }): Promise<ReadWorkflowResult> {
    assertEntityId(options.noteId, "noteId");
    assertEntityId(options.grantId, "grantId");
    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
      },
      async () => {
        const rec = await this.verifyGrantAndNoteForRead(options);
        let visibleParentNoteId: string | undefined;
        if (rec.parentNoteId !== undefined) {
          const parent = this.readUniqueValidNote(rec.parentNoteId);
          if (
            parent.ok &&
            parent.record.agentKeepOut === false &&
            parent.record.processingState !== "Withdrawn"
          ) {
            visibleParentNoteId = parent.record.noteId;
          }
        }
        const note: ReadableNoteSummary = {
          noteId: rec.noteId,
          libraryId: rec.libraryId,
          articleId: rec.articleId,
          revision: rec.revision,
          category: rec.category,
          attachmentState: rec.attachmentState,
          body: rec.body,
          anchor: rec.anchor,
          ...(visibleParentNoteId !== undefined
            ? { parentNoteId: visibleParentNoteId }
            : {}),
        };
        const result: ReadWorkflowResult = { status: 200, note };
        this.emit("readResponse", result);
        this.emit("traces", {
          op: "read",
          status: 200,
          revision: rec.revision,
        });
        return result;
      },
    );
  }

  /**
   * Registers an authorized operation (`grove notes begin`), optionally
   * marking a pure-reply question `replied` or staging isolated knowledge edits.
   */
  async begin(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly grantId: string;
    readonly batchId: string;
    readonly mode?: "edit" | "reply";
    readonly isolatedFiles?: Readonly<Record<string, string | Buffer>>;
  }): Promise<BeginWorkflowResult> {
    assertEntityId(options.operationId, "operationId");
    assertEntityId(options.noteId, "noteId");
    assertEntityId(options.grantId, "grantId");
    assertEntityId(options.batchId, "batchId");
    const mode = options.mode ?? "edit";

    const fileDigests = options.isolatedFiles
      ? Object.entries(options.isolatedFiles)
          .map(([k, v]) => [
            normalizeAllowedIsolatedPath(k),
            sha256Hex(Buffer.isBuffer(v) ? v.toString("base64") : v),
          ])
          .sort(([a], [b]) => compareCodeUnits(a!, b!))
      : null;

    const fingerprint = computeRequestFingerprint({
      action: "notes-begin",
      libraryId: this.libraryId,
      operationId: options.operationId,
      noteId: options.noteId,
      expectedRevision: options.expectedRevision,
      grantId: options.grantId,
      batchId: options.batchId,
      mode,
      fileDigests,
    });

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
      },
      async () =>
        withLock(
          {
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            lockKey: operationLockKey(this.libraryId, options.operationId),
          },
          async () => {
            const existing = this.readJournalIfExists(options.operationId);
            if (existing !== undefined) {
              if (existing.requestFingerprint !== fingerprint) {
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
                  message:
                    "Operation ID was already used with a different request payload",
                });
              }
              if (existing.stage === "parked") {
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.OPERATION_PARKED,
                  message: "Operation is parked for user-only disposition",
                  disposition: "parked-for-user-only",
                  stage: "parked",
                });
              }
              await this.verifyGrantAndNoteForRead({
                noteId: options.noteId,
                expectedRevision: options.expectedRevision,
                grantId: options.grantId,
              });
              return {
                status: 200,
                operationId: existing.operationId,
                noteId: options.noteId,
                batchId: options.batchId,
                stage: existing.stage,
                replayed: true,
              };
            }

            await this.verifyGrantAndNoteForRead({
              noteId: options.noteId,
              expectedRevision: options.expectedRevision,
              grantId: options.grantId,
            });

            const ts = this.nowIso();
            let journal: OperationJournalRecord = {
              schemaVersion: 1,
              operationId: options.operationId,
              libraryId: this.libraryId,
              targetId: options.noteId,
              expectedRevision: options.expectedRevision,
              requestFingerprint: fingerprint,
              stage: "registered",
              batchId: options.batchId,
              updatedAt: ts,
            };
            this.writeJournal(journal);

            if (mode === "reply") {
              journal = {
                ...journal,
                stage: "replied",
                updatedAt: this.nowIso(),
              };
              this.writeJournal(journal);
            } else if (
              options.isolatedFiles !== undefined &&
              Object.keys(options.isolatedFiles).length > 0
            ) {
              this.writeIsolatedFilesToHome({
                operationId: options.operationId,
                noteId: options.noteId,
                batchId: options.batchId,
                isolatedFiles: options.isolatedFiles,
                createdAt: ts,
              });
              journal = {
                ...journal,
                stage: "preparing",
                updatedAt: this.nowIso(),
              };
              this.writeJournal(journal);
            }

            this.emit("traces", {
              op: "begin",
              stage: journal.stage,
              mode,
            });
            return {
              status: 200,
              operationId: journal.operationId,
              noteId: options.noteId,
              batchId: options.batchId,
              stage: journal.stage,
              replayed: false,
            };
          },
        ),
    );
  }

  /**
   * Stages isolated edits for an already-registered operation, moving it from
   * `registered` to `preparing` without modifying `knowledgeRoot`.
   */
  async stageIsolatedEdit(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly isolatedFiles: Readonly<Record<string, string | Buffer>>;
  }): Promise<BeginWorkflowResult> {
    assertEntityId(options.operationId, "operationId");
    assertEntityId(options.noteId, "noteId");
    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
      },
      async () =>
        withLock(
          {
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            lockKey: operationLockKey(this.libraryId, options.operationId),
          },
          async () => {
            const journal = this.readJournalIfExists(options.operationId);
            if (journal === undefined) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: "Operation journal record is missing",
                stage: "missing",
              });
            }
            if (journal.targetId !== options.noteId) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
                message: "Operation target does not match noteId",
              });
            }
            if (journal.stage === "parked") {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_PARKED,
                message: "Operation is parked for user-only disposition",
                disposition: "parked-for-user-only",
                stage: "parked",
              });
            }
            if (journal.stage !== "registered") {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: `Cannot stage isolated edits from stage '${journal.stage}'`,
                stage: journal.stage,
              });
            }
            const authorized = await this.hasValidActiveGrant(
              options.noteId,
              journal.expectedRevision,
            );
            if (!authorized) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
                message:
                  "Authorization revoked before isolated edit preparation",
              });
            }
            const batchId = journal.batchId;
            if (batchId === undefined) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: "Operation journal is missing batchId",
              });
            }
            const ts = this.nowIso();
            this.writeIsolatedFilesToHome({
              operationId: options.operationId,
              noteId: options.noteId,
              batchId,
              isolatedFiles: options.isolatedFiles,
              createdAt: ts,
            });
            const updated: OperationJournalRecord = {
              ...journal,
              stage: "preparing",
              updatedAt: ts,
            };
            this.writeJournal(updated);
            return {
              status: 200,
              operationId: options.operationId,
              noteId: options.noteId,
              batchId,
              stage: "preparing",
              replayed: false,
            };
          },
        ),
    );
  }

  /**
   * Serialized commit arbitration (`grove notes commit`).
   * Holds `noteLock -> knowledgeCommitLock` so protection/withdrawal and commit
   * can never interleave. Parks isolated copies for user-only disposition if
   * authorization is revoked before commit (D04/D29).
   */
  async commit(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly batchId: string;
    readonly validateIsolatedKnowledge?: (
      isolatedKnowledgeRoot: string,
    ) => Promise<void> | void;
  }): Promise<CommitWorkflowResult> {
    assertEntityId(options.operationId, "operationId");
    assertEntityId(options.noteId, "noteId");
    assertEntityId(options.batchId, "batchId");

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
        knowledgeCommitLibraryId: this.libraryId,
      },
      async () =>
        withLock(
          {
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            lockKey: operationLockKey(this.libraryId, options.operationId),
          },
          async () => {
            const journal = this.readJournalIfExists(options.operationId);
            if (journal === undefined) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: "Operation journal record is missing",
                stage: "missing",
              });
            }
            if (
              journal.targetId !== options.noteId ||
              journal.batchId !== options.batchId
            ) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
                message:
                  "Operation target or batchId conflicts with stored journal",
              });
            }
            if (journal.stage === "parked") {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_PARKED,
                message: "Operation is parked for user-only disposition",
                disposition: "parked-for-user-only",
                stage: "parked",
              });
            }
            if (
              (journal.stage === "knowledge-committed" ||
                journal.stage === "result-recorded" ||
                journal.stage === "archived" ||
                journal.stage === "snapshotted") &&
              journal.resultRef !== undefined
            ) {
              const stillAuthorized = await this.hasValidActiveGrant(
                options.noteId,
                journal.expectedRevision,
              );
              if (!stillAuthorized && journal.stage === "knowledge-committed") {
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
                  message:
                    "Committed edit preserved; authorization revoked after commit",
                  stage: "knowledge-committed",
                });
              }
              return {
                status: 200,
                operationId: options.operationId,
                noteId: options.noteId,
                batchId: options.batchId,
                commitRef: journal.resultRef,
                disposition: "committed",
                replayed: true,
              };
            }
            if (journal.stage !== "preparing") {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: `Isolated edit is not ready for commit (stage '${journal.stage}')`,
                stage: journal.stage,
              });
            }

            // Re-verify note authorization inside noteLock -> knowledgeCommitLock.
            const authorized = await this.hasValidActiveGrant(
              options.noteId,
              journal.expectedRevision,
            );
            if (!authorized) {
              await invalidateGrantsForNote(
                this.groveHome,
                this.libraryId,
                options.noteId,
              );
              this.parkIsolatedDir(options.operationId);
              const ts = this.nowIso();
              this.writeJournal({
                ...journal,
                stage: "parked",
                updatedAt: ts,
              });
              await appendUserNotice({
                groveHome: this.groveHome,
                libraryId: this.libraryId,
                code: "PARKED_FOR_USER_DISPOSITION",
                operationId: options.operationId,
                recordedAt: ts,
              });
              this.emit("traces", {
                op: "commit",
                stage: "parked",
                publishedChanged: false,
              });
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_PARKED,
                message:
                  "Protection or state change won before commit; isolated copy parked for user-only disposition",
                disposition: "parked-for-user-only",
                stage: "parked",
              });
            }

            if (!isGitRepository(this.knowledgeRoot)) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.INVALID_BINDING,
                message:
                  "Knowledge library directory must be a Git repository for isolated commits",
              });
            }

            const manifest = this.readIsolatedManifest(options.operationId);
            if (
              manifest.operationId !== options.operationId ||
              manifest.noteId !== options.noteId ||
              manifest.batchId !== options.batchId
            ) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
                message: "Isolated edit manifest does not match operation",
              });
            }

            const expectedChangeRel = `records/changes/${options.batchId}.json`;
            if (!manifest.files.includes(expectedChangeRel)) {
              this.fail({
                status: 400,
                code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
                message: `Isolated edit bundle must include ${expectedChangeRel}`,
              });
            }

            const filesDir = getIsolatedFilesDir(
              this.groveHome,
              this.libraryId,
              options.operationId,
            );
            const changeRaw = readFileSync(
              assertContainedPath(filesDir, join(filesDir, expectedChangeRel)),
              "utf8",
            );
            let changeJson: unknown;
            try {
              changeJson = JSON.parse(changeRaw) as unknown;
            } catch {
              this.fail({
                status: 400,
                code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
                message: "Knowledge change batch JSON is malformed",
              });
            }
            const parsedChange = changeBatchSchema.safeParse(changeJson);
            if (
              !parsedChange.success ||
              parsedChange.data.libraryId !== this.libraryId ||
              parsedChange.data.batchId !== options.batchId ||
              parsedChange.data.repositoryKind !== "knowledge"
            ) {
              this.fail({
                status: 400,
                code: GROVE_ERROR_CODES.MISSING_CHANGE_EVENT,
                message: "Knowledge change batch failed schema validation",
              });
            }
            if (changeRaw.includes(options.noteId)) {
              this.fail({
                status: 400,
                code: GROVE_ERROR_CODES.UNSAFE_CONTENT,
                message:
                  "Knowledge change batch must not include private note identifiers",
              });
            }

            const normalizedFiles = manifest.files.map((rel) =>
              normalizeAllowedIsolatedPath(rel),
            );
            const operationsDir = getLibraryOperationsDir(
              this.groveHome,
              this.libraryId,
            );
            mkdirSync(operationsDir, { recursive: true });

            if (options.validateIsolatedKnowledge !== undefined) {
              const tempCheckRoot = mkdtempSync(join(operationsDir, ".check-"));
              try {
                const cfgSrc = join(
                  this.knowledgeRoot,
                  "knowledge.config.json",
                );
                if (existsSync(cfgSrc)) {
                  cpSync(cfgSrc, join(tempCheckRoot, "knowledge.config.json"));
                }
                for (const sub of ["content", "records"] as const) {
                  const subSrc = join(this.knowledgeRoot, sub);
                  if (existsSync(subSrc)) {
                    cpSync(subSrc, join(tempCheckRoot, sub), {
                      recursive: true,
                    });
                  }
                }
                for (const rel of normalizedFiles) {
                  const src = assertContainedPath(
                    filesDir,
                    join(filesDir, rel),
                  );
                  const dst = assertContainedPath(
                    tempCheckRoot,
                    join(tempCheckRoot, rel),
                  );
                  mkdirSync(dirname(dst), { recursive: true });
                  cpSync(src, dst);
                }
                await options.validateIsolatedKnowledge(tempCheckRoot);
              } finally {
                rmSync(tempCheckRoot, { recursive: true, force: true });
              }
            }

            if (this.hooks?.beforeKnowledgeCommit !== undefined) {
              this.hooks.beforeKnowledgeCommit({
                operationId: options.operationId,
                batchId: options.batchId,
              });
            }

            const backups: Array<{
              readonly absPath: string;
              readonly existed: boolean;
              readonly prevBytes?: Buffer;
            }> = [];
            let commitRef: string;
            try {
              for (const rel of normalizedFiles) {
                const src = assertContainedPath(filesDir, join(filesDir, rel));
                const dst = assertContainedPath(
                  this.knowledgeRoot,
                  join(this.knowledgeRoot, rel),
                );
                const existed = existsSync(dst);
                backups.push({
                  absPath: dst,
                  existed,
                  ...(existed ? { prevBytes: readFileSync(dst) } : {}),
                });
                mkdirSync(dirname(dst), { recursive: true });
                writeFileSync(dst, readFileSync(src));
              }
              commitRef = commitIsolatedPaths({
                repoDir: this.knowledgeRoot,
                tempIndexDir: operationsDir,
                stagePaths: normalizedFiles,
                removePaths: [],
                commitMessage: `knowledge batch ${options.batchId}`,
              });
            } catch (err) {
              for (let i = backups.length - 1; i >= 0; i--) {
                const b = backups[i]!;
                try {
                  if (b.existed && b.prevBytes !== undefined) {
                    writeFileSync(b.absPath, b.prevBytes);
                  } else if (!b.existed && existsSync(b.absPath)) {
                    unlinkSync(b.absPath);
                  }
                } catch {
                  // Best-effort rollback of staged target writes.
                }
              }
              throw err;
            }

            this.removeIsolatedDirIfExists(options.operationId);

            if (this.hooks?.afterKnowledgeCommitBeforeJournal !== undefined) {
              this.hooks.afterKnowledgeCommitBeforeJournal({
                operationId: options.operationId,
                batchId: options.batchId,
                commitRef,
              });
            }

            this.writeJournal({
              ...journal,
              stage: "knowledge-committed",
              resultRef: commitRef,
              updatedAt: this.nowIso(),
            });
            this.emit("logs", {
              level: "info",
              event: "knowledge_committed",
              batchId: options.batchId,
            });
            this.emit("traces", {
              op: "commit",
              stage: "knowledge-committed",
              commitRef,
            });
            return {
              status: 200,
              operationId: options.operationId,
              noteId: options.noteId,
              batchId: options.batchId,
              commitRef,
              disposition: "committed",
              replayed: false,
            };
          },
        ),
    );
  }

  /**
   * Records outcome and atomically archives the note (`grove notes archive`).
   * Preserves committed knowledge edits on post-commit revocation (D05) and
   * persists the initial UTC `archiveYear` so Dec 31 -> Jan 1 retries never split.
   */
  async archive(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly resultSummary: string;
  }): Promise<ArchiveWorkflowResult> {
    assertEntityId(options.operationId, "operationId");
    assertEntityId(options.noteId, "noteId");
    const trimmedSummary = options.resultSummary.trim();
    if (trimmedSummary.length === 0) {
      this.fail({
        status: 400,
        code: GROVE_ERROR_CODES.INVALID_NOTE,
        message: "resultSummary must not be empty",
      });
    }

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
      },
      async () =>
        withLock(
          {
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            lockKey: operationLockKey(this.libraryId, options.operationId),
          },
          async () => {
            const journal = this.readJournalIfExists(options.operationId);
            if (journal === undefined) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: "Operation journal record is missing",
                stage: "missing",
              });
            }
            if (journal.targetId !== options.noteId) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
                message: "Operation target does not match noteId",
              });
            }
            if (
              journal.stage === "archived" ||
              journal.stage === "snapshotted"
            ) {
              return {
                status: 200,
                archived: true,
                operationId: options.operationId,
                noteId: options.noteId,
                ...(journal.batchId !== undefined
                  ? { batchId: journal.batchId }
                  : {}),
                ...(journal.resultRef !== undefined
                  ? { knowledgeCommitRef: journal.resultRef }
                  : {}),
                replayed: true,
              };
            }
            if (
              journal.stage !== "knowledge-committed" &&
              journal.stage !== "replied" &&
              journal.stage !== "result-recorded"
            ) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: `Cannot archive operation from stage '${journal.stage}'`,
                stage: journal.stage,
              });
            }

            const batchId = journal.batchId;
            if (batchId === undefined) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                message: "Operation journal is missing batchId",
              });
            }

            const noteFiles = this.findNoteFiles(options.noteId);
            // Recover cleanly if a previous attempt wrote the archive copy and crashed before unlinking active.
            if (noteFiles.length === 2) {
              const activeEntry = noteFiles.find(
                (f) => f.partition === "active",
              );
              const archiveEntry = noteFiles.find(
                (f) => f.partition === "archive",
              );
              if (activeEntry !== undefined && archiveEntry !== undefined) {
                const activeChecked = this.tryReadNoteFile(activeEntry);
                const archiveChecked = this.tryReadNoteFile(archiveEntry);
                if (
                  activeChecked.ok &&
                  archiveChecked.ok &&
                  archiveChecked.record.resolution?.batchId === batchId &&
                  archiveChecked.record.revision ===
                    activeChecked.record.revision + 1
                ) {
                  unlinkFileIfExists(activeEntry.filePath);
                  await invalidateGrantsForNote(
                    this.groveHome,
                    this.libraryId,
                    options.noteId,
                  );
                  this.writeJournal({
                    ...journal,
                    stage: "archived",
                    updatedAt: this.nowIso(),
                  });
                  unlinkFileIfExists(
                    getLibraryArchiveTargetPath(
                      this.groveHome,
                      this.libraryId,
                      options.operationId,
                    ),
                  );
                  return {
                    status: 200,
                    archived: true,
                    operationId: options.operationId,
                    noteId: options.noteId,
                    batchId,
                    ...(archiveChecked.record.archiveYear !== undefined
                      ? { archiveYear: archiveChecked.record.archiveYear }
                      : {}),
                    revision: archiveChecked.record.revision,
                    ...(journal.resultRef !== undefined
                      ? { knowledgeCommitRef: journal.resultRef }
                      : {}),
                    replayed: false,
                  };
                }
              }
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                message:
                  "Conflicting duplicate note records detected; refusing overwrite",
                stage: journal.stage,
              });
            }

            if (
              noteFiles.length === 1 &&
              noteFiles[0]!.partition === "archive"
            ) {
              const archivedChecked = this.tryReadNoteFile(noteFiles[0]!);
              if (
                archivedChecked.ok &&
                archivedChecked.record.resolution?.batchId === batchId
              ) {
                await invalidateGrantsForNote(
                  this.groveHome,
                  this.libraryId,
                  options.noteId,
                );
                this.writeJournal({
                  ...journal,
                  stage: "archived",
                  updatedAt: this.nowIso(),
                });
                unlinkFileIfExists(
                  getLibraryArchiveTargetPath(
                    this.groveHome,
                    this.libraryId,
                    options.operationId,
                  ),
                );
                return {
                  status: 200,
                  archived: true,
                  operationId: options.operationId,
                  noteId: options.noteId,
                  batchId,
                  ...(archivedChecked.record.archiveYear !== undefined
                    ? { archiveYear: archivedChecked.record.archiveYear }
                    : {}),
                  revision: archivedChecked.record.revision,
                  ...(journal.resultRef !== undefined
                    ? { knowledgeCommitRef: journal.resultRef }
                    : {}),
                  replayed: true,
                };
              }
            }

            const checked = this.readUniqueValidNote(options.noteId);
            const grantOk =
              checked.ok &&
              (await this.hasValidActiveGrant(
                options.noteId,
                journal.expectedRevision,
              ));
            if (!checked.ok || !grantOk) {
              await invalidateGrantsForNote(
                this.groveHome,
                this.libraryId,
                options.noteId,
              );
              await appendUserNotice({
                groveHome: this.groveHome,
                libraryId: this.libraryId,
                code: "COMMITTED_REQUIRES_USER_OUTCOME",
                operationId: options.operationId,
                recordedAt: this.nowIso(),
              });
              this.emit("logs", {
                level: "warn",
                event: "archive_halted_post_commit_revocation",
              });
              this.emit("traces", {
                op: "archive",
                status: 409,
                autoRollback: false,
                autoArchive: false,
              });
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
                message:
                  "Committed edit preserved; archival halted for user-only notice",
                stage: journal.stage,
              });
            }

            // Persist the initial UTC archive year before moving so cross-year retries stay atomic.
            const targetPath = getLibraryArchiveTargetPath(
              this.groveHome,
              this.libraryId,
              options.operationId,
            );
            let archiveTarget = this.readArchiveTargetIfExists(
              options.operationId,
            );
            if (archiveTarget === undefined) {
              const processedAt = this.nowIso();
              archiveTarget = {
                schemaVersion: 1,
                operationId: options.operationId,
                libraryId: this.libraryId,
                noteId: options.noteId,
                archiveYear: processedAt.slice(0, 4),
                processedAt,
              };
              atomicWriteJson(targetPath, archiveTarget);
            }

            const resolution: NoteResolution = toResolution({
              noteId: checked.record.noteId,
              batchId,
              processedAt: archiveTarget.processedAt,
              resultSummary: trimmedSummary,
              ...(journal.resultRef !== undefined
                ? { knowledgeCommitRef: journal.resultRef }
                : {}),
            });

            const archivedRecord = toNoteRecord({
              noteId: checked.record.noteId,
              libraryId: checked.record.libraryId,
              articleId: checked.record.articleId,
              revision: checked.record.revision + 1,
              category: checked.record.category,
              agentKeepOut: checked.record.agentKeepOut,
              body: checked.record.body,
              highlightColor: checked.record.highlightColor,
              parentNoteId: checked.record.parentNoteId,
              initialAnchor: checked.record.initialAnchor,
              anchor: checked.record.anchor,
              processingState: "Archived",
              attachmentState: checked.record.attachmentState,
              createdAt: checked.record.createdAt,
              updatedAt: archiveTarget.processedAt,
              archiveYear: archiveTarget.archiveYear,
              resolution,
            });
            const check = noteRecordSchema.safeParse(archivedRecord);
            if (!check.success) {
              this.fail({
                status: 500,
                code: GROVE_ERROR_CODES.INVALID_NOTE,
                message: "Archived note record failed contract validation",
              });
            }

            if (journal.stage !== "result-recorded") {
              this.writeJournal({
                ...journal,
                stage: "result-recorded",
                updatedAt: archiveTarget.processedAt,
              });
            }

            const destPath = join(
              this.personalRoot,
              "archive",
              archiveTarget.archiveYear,
              `${checked.record.noteId}.json`,
            );

            if (this.hooks?.beforeArchiveMove !== undefined) {
              this.hooks.beforeArchiveMove({
                operationId: options.operationId,
                noteId: options.noteId,
                archiveYear: archiveTarget.archiveYear,
              });
            }

            const moveHooks: AtomicWriteHooks | undefined =
              this.hooks?.afterArchiveWriteBeforeUnlink !== undefined
                ? {
                    afterWriteBeforeReply: () => {},
                  }
                : undefined;

            if (this.hooks?.afterArchiveWriteBeforeUnlink !== undefined) {
              atomicWriteJson(destPath, archivedRecord, moveHooks);
              this.hooks.afterArchiveWriteBeforeUnlink({
                operationId: options.operationId,
                noteId: options.noteId,
                destPath,
              });
              unlinkFileIfExists(checked.filePath);
            } else {
              atomicMoveJson(checked.filePath, destPath, archivedRecord);
            }

            if (this.hooks?.afterArchiveBeforeJournal !== undefined) {
              this.hooks.afterArchiveBeforeJournal({
                operationId: options.operationId,
                noteId: options.noteId,
                archiveYear: archiveTarget.archiveYear,
              });
            }

            await invalidateGrantsForNote(
              this.groveHome,
              this.libraryId,
              options.noteId,
            );
            this.writeJournal({
              ...journal,
              stage: "archived",
              updatedAt: this.nowIso(),
            });
            unlinkFileIfExists(targetPath);

            this.emit("traces", {
              op: "archive",
              status: 200,
              stage: "archived",
              archiveYear: archiveTarget.archiveYear,
            });
            return {
              status: 200,
              archived: true,
              operationId: options.operationId,
              noteId: options.noteId,
              batchId,
              archiveYear: archiveTarget.archiveYear,
              revision: archivedRecord.revision,
              ...(journal.resultRef !== undefined
                ? { knowledgeCommitRef: journal.resultRef }
                : {}),
              replayed: false,
            };
          },
        ),
    );
  }

  /**
   * Reconciles interrupted operations (`grove notes resume`).
   * Never repeats knowledge commits, never unparks parked work, and stops
   * cleanly when commit/batch proof is missing or ambiguous.
   */
  async resume(options: {
    readonly operationId: string;
    readonly noteId: string;
    readonly resultSummary?: string;
  }): Promise<ResumeWorkflowResult> {
    assertEntityId(options.operationId, "operationId");
    assertEntityId(options.noteId, "noteId");

    const preJournal = this.readJournalIfExists(options.operationId);
    if (preJournal === undefined) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
        message: "Operation journal record is missing",
        stage: "missing",
      });
    }
    if (preJournal.targetId !== options.noteId) {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.OPERATION_CONFLICT,
        message: "Operation target does not match noteId",
      });
    }
    if (preJournal.stage === "parked") {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.OPERATION_PARKED,
        message: "Operation remains parked for user-only disposition",
        disposition: "parked-for-user-only",
        stage: "parked",
      });
    }
    if (preJournal.stage === "archived" || preJournal.stage === "snapshotted") {
      const files = this.findNoteFiles(options.noteId);
      if (files.length !== 1 || files[0]!.partition !== "archive") {
        this.fail({
          status: 409,
          code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
          message:
            "Archived operation state disagrees with personal partition files",
          stage: preJournal.stage,
        });
      }
      return {
        status: 200,
        operationId: options.operationId,
        noteId: options.noteId,
        stage: preJournal.stage,
        ...(preJournal.resultRef !== undefined
          ? { commitRef: preJournal.resultRef }
          : {}),
        completedSteps: [],
      };
    }

    if (preJournal.stage === "registered") {
      this.fail({
        status: 409,
        code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
        message:
          "Operation stopped after registration; manual user review required",
        stage: "registered",
      });
    }

    if (preJournal.stage === "preparing") {
      const batchId = preJournal.batchId;
      if (batchId === undefined) {
        this.fail({
          status: 409,
          code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
          message: "Operation journal is missing batchId",
          stage: "preparing",
        });
      }
      const reconciled = await withOrderedLocks(
        {
          groveHome: this.groveHome,
          noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
          knowledgeCommitLibraryId: this.libraryId,
        },
        async () =>
          withLock(
            {
              groveHome: this.groveHome,
              libraryId: this.libraryId,
              lockKey: operationLockKey(this.libraryId, options.operationId),
            },
            async () => {
              const journal = this.readJournalIfExists(options.operationId)!;
              if (journal.stage === "parked") {
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.OPERATION_PARKED,
                  message: "Operation remains parked for user-only disposition",
                  disposition: "parked-for-user-only",
                  stage: "parked",
                });
              }
              const matches = isGitRepository(this.knowledgeRoot)
                ? findCommitsMatchingBatch(this.knowledgeRoot, batchId)
                : [];
              if (matches.length === 0) {
                const stillAuthorized = await this.hasValidActiveGrant(
                  options.noteId,
                  journal.expectedRevision,
                );
                if (!stillAuthorized) {
                  await invalidateGrantsForNote(
                    this.groveHome,
                    this.libraryId,
                    options.noteId,
                  );
                  this.parkIsolatedDir(options.operationId);
                  const ts = this.nowIso();
                  this.writeJournal({
                    ...journal,
                    stage: "parked",
                    updatedAt: ts,
                  });
                  await appendUserNotice({
                    groveHome: this.groveHome,
                    libraryId: this.libraryId,
                    code: "PARKED_FOR_USER_DISPOSITION",
                    operationId: options.operationId,
                    recordedAt: ts,
                  });
                  this.fail({
                    status: 409,
                    code: GROVE_ERROR_CODES.OPERATION_PARKED,
                    message:
                      "Authorization revoked with no commit found; isolated copy parked",
                    disposition: "parked-for-user-only",
                    stage: "parked",
                  });
                }
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                  message:
                    "No committed batch proof found; manual review required before retry",
                  stage: "preparing",
                });
              }
              if (matches.length > 1) {
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.UNCERTAIN_STATE,
                  message:
                    "Ambiguous knowledge batch commits detected; stopping without automatic edits",
                  stage: "preparing",
                });
              }
              const commitRef = matches[0]!;
              this.removeIsolatedDirIfExists(options.operationId);
              this.writeJournal({
                ...journal,
                stage: "knowledge-committed",
                resultRef: commitRef,
                updatedAt: this.nowIso(),
              });
              const stillAuthorized = await this.hasValidActiveGrant(
                options.noteId,
                journal.expectedRevision,
              );
              if (!stillAuthorized) {
                await invalidateGrantsForNote(
                  this.groveHome,
                  this.libraryId,
                  options.noteId,
                );
                await appendUserNotice({
                  groveHome: this.groveHome,
                  libraryId: this.libraryId,
                  code: "COMMITTED_REQUIRES_USER_OUTCOME",
                  operationId: options.operationId,
                  recordedAt: this.nowIso(),
                });
                this.fail({
                  status: 409,
                  code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
                  message:
                    "Committed edit preserved; archival halted for user-only notice",
                  stage: "knowledge-committed",
                });
              }
              return { commitRef };
            },
          ),
      );

      if (options.resultSummary !== undefined) {
        await this.archive({
          operationId: options.operationId,
          noteId: options.noteId,
          resultSummary: options.resultSummary,
        });
        return {
          status: 200,
          operationId: options.operationId,
          noteId: options.noteId,
          stage: "archived",
          commitRef: reconciled.commitRef,
          completedSteps: ["reconcile-commit", "archive"],
        };
      }
      return {
        status: 200,
        operationId: options.operationId,
        noteId: options.noteId,
        stage: "knowledge-committed",
        commitRef: reconciled.commitRef,
        completedSteps: ["reconcile-commit"],
      };
    }

    // Stages: replied | knowledge-committed | result-recorded
    if (options.resultSummary !== undefined) {
      const preFiles = this.findNoteFiles(options.noteId);
      const completedSteps: string[] = [];
      if (preFiles.length === 2) {
        completedSteps.push("finalize-archive-move");
      } else if (
        preFiles.length === 1 &&
        preFiles[0]!.partition === "archive"
      ) {
        completedSteps.push("finalize-journal");
      } else {
        completedSteps.push("archive");
      }
      const res = await this.archive({
        operationId: options.operationId,
        noteId: options.noteId,
        resultSummary: options.resultSummary,
      });
      return {
        status: 200,
        operationId: options.operationId,
        noteId: options.noteId,
        stage: "archived",
        ...(res.knowledgeCommitRef !== undefined
          ? { commitRef: res.knowledgeCommitRef }
          : {}),
        completedSteps,
      };
    }

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId: options.noteId }],
      },
      async () =>
        withLock(
          {
            groveHome: this.groveHome,
            libraryId: this.libraryId,
            lockKey: operationLockKey(this.libraryId, options.operationId),
          },
          async () => {
            const journal = this.readJournalIfExists(options.operationId)!;
            const noteFiles = this.findNoteFiles(options.noteId);
            const batchId = journal.batchId;

            if (noteFiles.length === 2 && batchId !== undefined) {
              const activeEntry = noteFiles.find(
                (f) => f.partition === "active",
              );
              const archiveEntry = noteFiles.find(
                (f) => f.partition === "archive",
              );
              if (activeEntry !== undefined && archiveEntry !== undefined) {
                const activeChecked = this.tryReadNoteFile(activeEntry);
                const archiveChecked = this.tryReadNoteFile(archiveEntry);
                if (
                  activeChecked.ok &&
                  archiveChecked.ok &&
                  archiveChecked.record.resolution?.batchId === batchId &&
                  archiveChecked.record.revision ===
                    activeChecked.record.revision + 1
                ) {
                  unlinkFileIfExists(activeEntry.filePath);
                  await invalidateGrantsForNote(
                    this.groveHome,
                    this.libraryId,
                    options.noteId,
                  );
                  this.writeJournal({
                    ...journal,
                    stage: "archived",
                    updatedAt: this.nowIso(),
                  });
                  unlinkFileIfExists(
                    getLibraryArchiveTargetPath(
                      this.groveHome,
                      this.libraryId,
                      options.operationId,
                    ),
                  );
                  return {
                    status: 200,
                    operationId: options.operationId,
                    noteId: options.noteId,
                    stage: "archived",
                    ...(journal.resultRef !== undefined
                      ? { commitRef: journal.resultRef }
                      : {}),
                    completedSteps: ["finalize-archive-move"],
                  };
                }
              }
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                message:
                  "Conflicting duplicate note records detected; preserving both for user review",
                stage: journal.stage,
              });
            }

            if (
              noteFiles.length === 1 &&
              noteFiles[0]!.partition === "archive" &&
              batchId !== undefined
            ) {
              const archivedChecked = this.tryReadNoteFile(noteFiles[0]!);
              if (
                archivedChecked.ok &&
                archivedChecked.record.resolution?.batchId === batchId
              ) {
                await invalidateGrantsForNote(
                  this.groveHome,
                  this.libraryId,
                  options.noteId,
                );
                this.writeJournal({
                  ...journal,
                  stage: "archived",
                  updatedAt: this.nowIso(),
                });
                unlinkFileIfExists(
                  getLibraryArchiveTargetPath(
                    this.groveHome,
                    this.libraryId,
                    options.operationId,
                  ),
                );
                return {
                  status: 200,
                  operationId: options.operationId,
                  noteId: options.noteId,
                  stage: "archived",
                  ...(journal.resultRef !== undefined
                    ? { commitRef: journal.resultRef }
                    : {}),
                  completedSteps: ["finalize-journal"],
                };
              }
            }

            const authorized = await this.hasValidActiveGrant(
              options.noteId,
              journal.expectedRevision,
            );
            if (!authorized) {
              await invalidateGrantsForNote(
                this.groveHome,
                this.libraryId,
                options.noteId,
              );
              await appendUserNotice({
                groveHome: this.groveHome,
                libraryId: this.libraryId,
                code: "COMMITTED_REQUIRES_USER_OUTCOME",
                operationId: options.operationId,
                recordedAt: this.nowIso(),
              });
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.GRANT_INVALIDATED,
                message:
                  "Committed edit preserved; archival halted for user-only notice",
                stage: journal.stage,
              });
            }

            return {
              status: 200,
              operationId: options.operationId,
              noteId: options.noteId,
              stage: journal.stage,
              ...(journal.resultRef !== undefined
                ? { commitRef: journal.resultRef }
                : {}),
              completedSteps: [],
            };
          },
        ),
    );
  }

  private allocateSnapshotBatchId(): string {
    const changesDir = join(this.personalRoot, "records", "changes");
    const existingNames = new Set(
      listJsonFilesInDir(changesDir).map((p) => basename(p, ".json")),
    );
    let seq = 1;
    while (seq < 100000) {
      const candidate = `pbatch-${String(seq).padStart(3, "0")}`;
      if (!existingNames.has(candidate)) {
        return candidate;
      }
      seq++;
    }
    return `pbatch-${randomBytes(4).toString("hex")}`;
  }

  /**
   * Program-only snapshot (`grove notes snapshot`, D32).
   * Commits eligible notes across all three partitions (including protected
   * records) and `favorites.json` via a temporary `GIT_INDEX_FILE` so unrelated
   * user staging stays intact. Never reads drafts/journals/isolated/parked dirs.
   * Returns exact 4 aggregate keys `{ added, updated, archived, commitId }`.
   */
  async snapshot(options?: {
    readonly cutoffMs?: number;
  }): Promise<SnapshotReceipt> {
    const cutoffMs = options?.cutoffMs ?? this.now();
    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "personal-snapshot"),
      },
      () => {
        if (!isGitRepository(this.personalRoot)) {
          this.fail({
            status: 409,
            code: GROVE_ERROR_CODES.INVALID_BINDING,
            message: "Personal store directory must be a Git repository",
          });
        }

        const headTree = listGitHeadTreeEntries(this.personalRoot, [
          "active",
          "withdrawn",
          "archive",
          "favorites.json",
        ]);
        const headFavoritesOid = headTree.get("favorites.json");
        const headNotes = new Map<
          string,
          {
            readonly partition: ProcessingState;
            readonly relPath: string;
            readonly oid: string;
          }
        >();

        for (const [relPath, oid] of headTree.entries()) {
          if (relPath === "favorites.json") continue;
          const parts = relPath.split("/");
          const top = parts[0];
          const base = parts[parts.length - 1] ?? "";
          if (!base.endsWith(".json")) continue;
          const partition: ProcessingState | undefined =
            top === "active"
              ? "Active"
              : top === "withdrawn"
                ? "Withdrawn"
                : top === "archive"
                  ? "Archived"
                  : undefined;
          if (partition === undefined) continue;
          const noteId = base.slice(0, -5);
          headNotes.set(noteId, { partition, relPath, oid });
        }

        const diskNotes = new Map<
          string,
          {
            readonly partition: ProcessingState;
            readonly relPath: string;
            readonly oid: string;
          }
        >();
        const deferredPostCutoffIds = new Set<string>();
        const stagePaths: string[] = [];
        const removePaths: string[] = [];

        for (const entry of this.listAllPartitionFiles()) {
          const relPath = toPosixRelative(this.personalRoot, entry.filePath);
          const base = basename(entry.filePath);
          const fileNoteId = base.endsWith(".json") ? base.slice(0, -5) : base;
          const mtimeMs = statSync(entry.filePath).mtimeMs;
          if (mtimeMs > cutoffMs) {
            deferredPostCutoffIds.add(fileNoteId);
            continue;
          }

          const checked = this.tryReadNoteFile(entry);
          if (!checked.ok) {
            this.fail({
              status: 409,
              code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
              message:
                "Personal store contains invalid or mismatched note record format",
            });
          }
          const rec = checked.record;
          if (diskNotes.has(rec.noteId)) {
            this.fail({
              status: 409,
              code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
              message:
                "Duplicate note records detected across personal partitions",
            });
          }
          const oid = hashGitBlobFromFile(this.personalRoot, entry.filePath);
          diskNotes.set(rec.noteId, {
            partition: rec.processingState,
            relPath,
            oid,
          });
        }

        let added = 0;
        let updated = 0;
        let archived = 0;

        // Compare HEAD tracked notes against eligible disk snapshot.
        for (const [noteId, prev] of headNotes.entries()) {
          if (deferredPostCutoffIds.has(noteId)) {
            // Leave tracked HEAD copy untouched for post-cutoff writes.
            continue;
          }
          const cur = diskNotes.get(noteId);
          if (cur === undefined) {
            removePaths.push(prev.relPath);
            updated++;
            continue;
          }
          if (cur.oid !== prev.oid || cur.relPath !== prev.relPath) {
            stagePaths.push(cur.relPath);
            if (cur.relPath !== prev.relPath) {
              removePaths.push(prev.relPath);
            }
            if (prev.partition !== "Archived" && cur.partition === "Archived") {
              archived++;
            } else {
              updated++;
            }
          }
        }

        // Count brand-new disk notes not yet tracked in HEAD.
        for (const [noteId, cur] of diskNotes.entries()) {
          if (headNotes.has(noteId)) continue;
          stagePaths.push(cur.relPath);
          if (cur.partition === "Archived") {
            archived++;
          } else {
            added++;
          }
        }

        const favPath = join(this.personalRoot, "favorites.json");
        if (existsSync(favPath)) {
          const favMtimeMs = statSync(favPath).mtimeMs;
          if (favMtimeMs <= cutoffMs) {
            let favRaw: unknown;
            try {
              favRaw = readJsonFile(favPath);
            } catch {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                message: "favorites.json is malformed or unreadable",
              });
            }
            const parsedFav = favoritesRecordSchema.safeParse(favRaw);
            if (
              !parsedFav.success ||
              parsedFav.data.libraryId !== this.libraryId
            ) {
              this.fail({
                status: 409,
                code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                message:
                  "favorites.json schema is unsupported or belongs to a different library",
              });
            }
            const currentFavOid = hashGitBlobFromFile(
              this.personalRoot,
              favPath,
            );
            if (currentFavOid !== headFavoritesOid) {
              updated++;
              stagePaths.push("favorites.json");
            }
          }
        }

        if (added === 0 && updated === 0 && archived === 0) {
          const emptyReceipt: SnapshotReceipt = {
            added: 0,
            updated: 0,
            archived: 0,
            commitId: "",
          };
          this.emit("snapshotReceipt", emptyReceipt);
          this.emit("logs", { level: "info", event: "snapshot_no_changes" });
          return emptyReceipt;
        }

        const batchId = this.allocateSnapshotBatchId();
        const iso = this.nowIso();
        const changeBatch = {
          schemaVersion: 1 as const,
          libraryId: this.libraryId,
          batchId,
          repositoryKind: "personal" as const,
          recordedAt: iso,
          snapshotSummary: { added, updated, archived },
          events: [
            {
              eventId: `ev-${batchId}`,
              batchId,
              subjectType: "personal-snapshot" as const,
              subjectId: batchId,
              affectedArticleIds: [] as string[],
              kind: "Updated" as const,
              time: iso,
              summary: "Aggregate personal snapshot counts only",
              visibility: "private" as const,
            },
          ],
        };
        const changeCheck = changeBatchSchema.safeParse(changeBatch);
        if (!changeCheck.success) {
          this.fail({
            status: 500,
            code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
            message: "Snapshot change batch failed schema validation",
          });
        }

        const changeRelPath = `records/changes/${batchId}.json`;
        atomicWriteJson(join(this.personalRoot, changeRelPath), changeBatch);
        stagePaths.push(changeRelPath);

        if (this.hooks?.beforeSnapshotCommit !== undefined) {
          this.hooks.beforeSnapshotCommit({ batchId });
        }

        const operationsDir = getLibraryOperationsDir(
          this.groveHome,
          this.libraryId,
        );
        const commitId = commitIsolatedPaths({
          repoDir: this.personalRoot,
          tempIndexDir: operationsDir,
          stagePaths: [...new Set(stagePaths)].sort(compareCodeUnits),
          removePaths: [...new Set(removePaths)].sort(compareCodeUnits),
          commitMessage: `personal snapshot ${batchId}`,
        });

        const receipt: SnapshotReceipt = {
          added,
          updated,
          archived,
          commitId,
        };
        this.emit("snapshotReceipt", receipt);
        this.emit("logs", { level: "info", event: "snapshot_committed" });
        this.emit("traces", {
          op: "snapshot",
          changed: true,
          added,
          updated,
          archived,
        });
        return receipt;
      },
    );
  }
}
