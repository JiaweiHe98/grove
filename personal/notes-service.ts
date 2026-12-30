import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  canonicalJson,
  manualReattachAnchor,
  sha256Hex,
  validateAnchor,
  validateHighlightColor,
  type Anchor,
  type NoteRecord,
  type NoteResolution,
} from "../core/index.js";
import {
  atomicMoveJson,
  atomicWriteJson,
  listJsonFilesRecursive,
  readJsonFile,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import { DraftsService, RevisionConflictError } from "./drafts-service.js";
import { invalidateGrantsForNote } from "./grants-store.js";
import { withOrderedLocks, type NoteLockTarget } from "./locks.js";
import {
  computeRequestFingerprint,
  executeIdempotentOperation,
} from "./operations.js";
import {
  FEEDBACK_CATEGORIES,
  hasSelectionEvidence,
  noteRecordSchema,
  type CreateNoteRequest,
  type ListNotesQuery,
  type PatchNoteRequest,
  type ProtectionUpdateRequest,
  type WithdrawOrRestoreRequest,
} from "./schemas.js";

export interface NotesServiceOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly personalRoot: string;
  readonly draftsService?: DraftsService;
  readonly now?: () => number;
  readonly generateId?: () => string;
  readonly hooks?: AtomicWriteHooks;
}

export interface ListNotesResult {
  readonly items: readonly NoteRecord[];
  readonly nextCursor: string;
}

interface LocatedNote {
  readonly partition: "active" | "withdrawn" | "archive";
  readonly filePath: string;
  readonly record: NoteRecord;
}

interface CursorPayload {
  readonly b: string;
  readonly q: string;
  readonly s: string;
  readonly o: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
  category: NoteRecord["category"];
  agentKeepOut: boolean;
  body: string;
  highlightColor?: NoteRecord["highlightColor"] | undefined;
  parentNoteId?: string | undefined;
  initialAnchor: Parameters<typeof toAnchor>[0];
  anchor: Parameters<typeof toAnchor>[0];
  processingState: NoteRecord["processingState"];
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

function parseDateBound(raw: string, isUpper: boolean): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const suffixed = isUpper ? `${raw}T23:59:59.999Z` : `${raw}T00:00:00.000Z`;
    const ms = Date.parse(suffixed);
    if (!Number.isFinite(ms)) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_NOTE,
        "Invalid date filter bound",
        { field: isUpper ? "dateTo" : "dateFrom" },
      );
    }
    return ms;
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_NOTE,
      "Invalid timestamp filter bound",
      { field: isUpper ? "dateTo" : "dateFrom" },
    );
  }
  return ms;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(token: string): CursorPayload {
  try {
    const parsed = JSON.parse(
      Buffer.from(token, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed["b"] !== "string" ||
      typeof parsed["q"] !== "string" ||
      typeof parsed["s"] !== "string" ||
      typeof parsed["o"] !== "number" ||
      !Number.isInteger(parsed["o"]) ||
      parsed["o"] < 0
    ) {
      throw new Error("Invalid cursor shape");
    }
    return {
      b: parsed["b"],
      q: parsed["q"],
      s: parsed["s"],
      o: parsed["o"],
    };
  } catch {
    throw new RevisionConflictError(
      "Pagination cursor is invalid; refresh listing from the start",
      null,
      "cursor",
    );
  }
}

function assertValidNoteBody(
  category: NoteRecord["category"],
  body: string,
): void {
  if (category !== "Bookmark" && body.trim().length === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_NOTE,
      "Only Bookmark notes may have empty or whitespace-only body text",
      { field: "body" },
    );
  }
}

function partitionMatchesState(
  partition: "active" | "withdrawn" | "archive",
  state: NoteRecord["processingState"],
): boolean {
  return (
    (partition === "active" && state === "Active") ||
    (partition === "withdrawn" && state === "Withdrawn") ||
    (partition === "archive" && state === "Archived")
  );
}

/**
 * Authoritative single-file partition service for personal note records.
 * Enforces D11, D13, D14, D29, RT-11 Highlights, and RT-12 My Updates.
 */
export class NotesService {
  private readonly groveHome: string;
  private readonly libraryId: string;
  private readonly personalRoot: string;
  private readonly draftsService: DraftsService | undefined;
  private readonly now: () => number;
  private readonly generateId: () => string;
  private readonly hooks: AtomicWriteHooks | undefined;

  constructor(options: NotesServiceOptions) {
    assertEntityId(options.libraryId, "libraryId");
    this.groveHome = options.groveHome;
    this.libraryId = options.libraryId;
    this.personalRoot = options.personalRoot;
    this.draftsService = options.draftsService;
    this.now = options.now ?? (() => Date.now());
    this.generateId =
      options.generateId ?? (() => `note-${randomBytes(8).toString("hex")}`);
    this.hooks = options.hooks;
  }

  private partitionPath(
    partition: "active" | "withdrawn",
    articleId: string,
    noteId: string,
  ): string {
    assertEntityId(articleId, "articleId");
    assertEntityId(noteId, "noteId");
    return join(this.personalRoot, partition, articleId, `${noteId}.json`);
  }

  private readAndValidateNote(
    filePath: string,
    partition: "active" | "withdrawn" | "archive",
  ): NoteRecord {
    const raw = readJsonFile(filePath);
    const parsed = noteRecordSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Stored note record is invalid or belongs to a different library",
        { field: "noteId" },
      );
    }
    const record = toNoteRecord(parsed.data);
    if (!partitionMatchesState(partition, record.processingState)) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Stored note record partition does not match processingState",
        { field: "processingState" },
      );
    }
    return record;
  }

  private locateNoteFiles(noteId: string): LocatedNote[] {
    assertEntityId(noteId, "noteId");
    const targetName = `${noteId}.json`;
    const matches: LocatedNote[] = [];
    for (const partition of ["active", "withdrawn", "archive"] as const) {
      const files = listJsonFilesRecursive(join(this.personalRoot, partition));
      for (const filePath of files) {
        if (basename(filePath) === targetName) {
          matches.push({
            partition,
            filePath,
            record: this.readAndValidateNote(filePath, partition),
          });
        }
      }
    }
    if (matches.length > 1) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Duplicate partition records detected for note; refusing overwrite",
        { field: "noteId" },
      );
    }
    return matches;
  }

  private requireLocatedNote(noteId: string): LocatedNote {
    const matches = this.locateNoteFiles(noteId);
    const found = matches[0];
    if (found === undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.NOT_FOUND,
        "Note record was not found",
        { field: "noteId" },
      );
    }
    return found;
  }

  private scanPartition(
    partition: "active" | "withdrawn" | "archive",
  ): NoteRecord[] {
    const files = listJsonFilesRecursive(join(this.personalRoot, partition));
    const records: NoteRecord[] = [];
    for (const filePath of files) {
      records.push(this.readAndValidateNote(filePath, partition));
    }
    return records;
  }

  private scanAllUniqueNotes(): NoteRecord[] {
    const seen = new Set<string>();
    const all: NoteRecord[] = [];
    for (const partition of ["active", "withdrawn", "archive"] as const) {
      for (const note of this.scanPartition(partition)) {
        if (seen.has(note.noteId)) {
          throw new GroveError(
            GROVE_ERROR_CODES.PERSISTENCE_ERROR,
            "Duplicate partition records detected for note",
            { field: "noteId" },
          );
        }
        seen.add(note.noteId);
        all.push(note);
      }
    }
    return all;
  }

  getNote(noteId: string): NoteRecord {
    return this.requireLocatedNote(noteId).record;
  }

  listNotes(query: ListNotesQuery, bindingId: string): ListNotesResult {
    // Validate conflicting filter combinations before scanning or paginating.
    if (query.view === "highlights") {
      if (
        query.processingState !== undefined &&
        query.processingState !== "Active"
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Highlights view only supports Active processingState",
          { field: "processingState" },
        );
      }
      if (query.category !== undefined && query.category !== "Bookmark") {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Highlights view only supports Bookmark category",
          { field: "category" },
        );
      }
    } else if (query.view === "updates") {
      if (
        query.processingState !== undefined &&
        query.processingState !== "Archived"
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Updates view only supports Archived processingState",
          { field: "processingState" },
        );
      }
      if (
        query.category !== undefined &&
        !FEEDBACK_CATEGORIES.has(
          query.category as
            "Question" | "Correction" | "Improvement" | "Discussion",
        )
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Updates view supports only Question, Correction, Improvement, or Discussion",
          { field: "category" },
        );
      }
      if (query.color !== undefined) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Updates view does not support highlight color filtering",
          { field: "color" },
        );
      }
    } else if (
      query.color !== undefined &&
      query.category !== undefined &&
      query.category !== "Bookmark"
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_NOTE,
        "Highlight color filter requires Bookmark category",
        { field: "color" },
      );
    }

    const fromMs =
      query.dateFrom !== undefined
        ? parseDateBound(query.dateFrom, false)
        : undefined;
    const toMs =
      query.dateTo !== undefined
        ? parseDateBound(query.dateTo, true)
        : undefined;
    if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_NOTE,
        "dateFrom must not exceed dateTo",
        { field: "dateFrom" },
      );
    }

    // Verify no cross-partition duplicate noteIds exist when reading.
    const allNotes = this.scanAllUniqueNotes();

    const effectiveState =
      query.view === "highlights"
        ? "Active"
        : query.view === "updates"
          ? "Archived"
          : (query.processingState ?? "Active");

    let filtered = allNotes.filter((note) => {
      if (note.processingState !== effectiveState) return false;
      if (query.articleId !== undefined && note.articleId !== query.articleId) {
        return false;
      }
      if (query.category !== undefined && note.category !== query.category) {
        return false;
      }
      if (
        query.attachmentState !== undefined &&
        note.attachmentState !== query.attachmentState
      ) {
        return false;
      }

      if (query.view === "highlights") {
        if (
          note.category !== "Bookmark" ||
          note.highlightColor === undefined ||
          !hasSelectionEvidence(note.initialAnchor)
        ) {
          return false;
        }
      } else if (query.view === "updates") {
        if (
          !FEEDBACK_CATEGORIES.has(
            note.category as
              "Question" | "Correction" | "Improvement" | "Discussion",
          ) ||
          note.resolution === undefined
        ) {
          return false;
        }
      }

      if (query.color !== undefined && note.highlightColor !== query.color) {
        return false;
      }

      const ts =
        query.view === "updates" && note.resolution !== undefined
          ? Date.parse(note.resolution.processedAt)
          : Date.parse(note.updatedAt);
      if (fromMs !== undefined && ts < fromMs) return false;
      if (toMs !== undefined && ts > toMs) return false;
      return true;
    });

    if (query.view === "updates") {
      filtered = [...filtered].sort((a, b) => {
        const aTime = Date.parse(a.resolution!.processedAt);
        const bTime = Date.parse(b.resolution!.processedAt);
        if (bTime !== aTime) return bTime - aTime;
        return compareCodeUnits(a.noteId, b.noteId);
      });
    } else {
      filtered = [...filtered].sort((a, b) => {
        const tCmp = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
        if (tCmp !== 0) return tCmp;
        return compareCodeUnits(a.noteId, b.noteId);
      });
    }

    const limit = Math.max(
      1,
      Math.min(MAX_LIMIT, query.limit ?? DEFAULT_LIMIT),
    );
    const queryKey = sha256Hex(
      canonicalJson({
        libraryId: this.libraryId,
        articleId: query.articleId ?? null,
        category: query.category ?? null,
        attachmentState: query.attachmentState ?? null,
        processingState: effectiveState,
        view: query.view ?? null,
        color: query.color ?? null,
        dateFrom: query.dateFrom ?? null,
        dateTo: query.dateTo ?? null,
        limit,
      }),
    );
    const snapshotHash = sha256Hex(
      canonicalJson(filtered.map((n) => [n.noteId, n.revision])),
    );

    let offset = 0;
    if (query.cursor !== undefined && query.cursor.length > 0) {
      const decoded = decodeCursor(query.cursor);
      if (decoded.b !== bindingId) {
        throw new GroveError(
          GROVE_ERROR_CODES.BINDING_REVOKED,
          "Pagination cursor belongs to a previous binding",
          { field: "cursor" },
        );
      }
      if (decoded.q !== queryKey || decoded.s !== snapshotHash) {
        throw new RevisionConflictError(
          "Pagination cursor does not match current query or snapshot; refresh listing",
          null,
          "cursor",
        );
      }
      if (decoded.o > filtered.length) {
        throw new RevisionConflictError(
          "Pagination cursor offset is out of range; refresh listing",
          null,
          "cursor",
        );
      }
      offset = decoded.o;
    }

    if (filtered.length === 0) {
      return { items: [], nextCursor: "" };
    }

    const page = filtered.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor =
      nextOffset < filtered.length
        ? encodeCursor({
            b: bindingId,
            q: queryKey,
            s: snapshotHash,
            o: nextOffset,
          })
        : "";
    return { items: page, nextCursor };
  }

  async createNote(
    input: CreateNoteRequest,
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    assertEntityId(input.operationId, "operationId");
    assertEntityId(input.articleId, "articleId");
    assertValidNoteBody(input.category, input.body);

    const validatedAnchor = toAnchor(validateAnchor(toAnchor(input.anchor)));
    validateHighlightColor({
      category: input.category,
      anchor: validatedAnchor,
      highlightColor: input.highlightColor,
    });
    if (
      input.highlightColor !== undefined &&
      !hasSelectionEvidence(validatedAnchor)
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_NOTE,
        "highlightColor requires a selection Bookmark with nonempty selectedText",
        { field: "highlightColor" },
      );
    }

    const fingerprint = computeRequestFingerprint({
      action: "create-note",
      libraryId: this.libraryId,
      articleId: input.articleId,
      category: input.category,
      body: input.body,
      agentKeepOut: input.agentKeepOut ?? null,
      highlightColor: input.highlightColor ?? null,
      parentNoteId: input.parentNoteId ?? null,
      anchor: validatedAnchor,
      draftId: input.draftId ?? null,
      expectedDraftRevision: input.expectedDraftRevision ?? null,
    });

    // Lock parentNoteId (when present) together with a deterministic create lock keyed by operationId.
    const lockTargets: NoteLockTarget[] = [
      { libraryId: this.libraryId, noteId: input.operationId },
    ];
    if (input.parentNoteId !== undefined) {
      assertEntityId(input.parentNoteId, "parentNoteId");
      lockTargets.push({
        libraryId: this.libraryId,
        noteId: input.parentNoteId,
      });
    }

    return withOrderedLocks(
      { groveHome: this.groveHome, noteTargets: lockTargets },
      async () => {
        const nowIso = new Date(this.now()).toISOString();
        const op = await executeIdempotentOperation<NoteRecord>({
          groveHome: this.groveHome,
          libraryId: this.libraryId,
          operationId: input.operationId,
          targetId: input.articleId,
          prepareTargetId: () => assertEntityId(this.generateId(), "noteId"),
          isPersisted: (candidateNoteId) =>
            this.locateNoteFiles(candidateNoteId).length > 0,
          expectedRevision: 0,
          requestFingerprint: fingerprint,
          nowIso,
          ...(this.hooks !== undefined ? { hooks: this.hooks } : {}),
          execute: async ({ targetId: noteId, recoveringPreparing }) => {
            if (recoveringPreparing) {
              const recovered = this.locateNoteFiles(noteId);
              if (recovered.length === 1) {
                if (
                  this.draftsService !== undefined &&
                  input.draftId !== undefined &&
                  input.expectedDraftRevision !== undefined
                ) {
                  await this.draftsService.deleteDraftIfRevisionMatches(
                    input.draftId,
                    input.expectedDraftRevision,
                  );
                }
                return { statusCode: 201, body: recovered[0]!.record };
              }
            }

            let effectiveKeepOut = input.agentKeepOut ?? false;
            if (input.parentNoteId !== undefined) {
              const parentMatches = this.locateNoteFiles(input.parentNoteId);
              const parent = parentMatches[0];
              if (parent === undefined) {
                throw new GroveError(
                  GROVE_ERROR_CODES.NOT_FOUND,
                  "Referenced parent note was not found",
                  { field: "parentNoteId" },
                );
              }
              // D14: follow-up to a protected parent defaults to protected without exposing parent clues.
              if (parent.record.agentKeepOut) {
                effectiveKeepOut = true;
              }
            }

            if (this.locateNoteFiles(noteId).length > 0) {
              throw new GroveError(
                GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                "Generated note ID collided with an existing record",
                { field: "noteId" },
              );
            }

            const record = toNoteRecord({
              noteId,
              libraryId: this.libraryId,
              articleId: input.articleId,
              revision: 1,
              category: input.category,
              agentKeepOut: effectiveKeepOut,
              body: input.body,
              highlightColor: input.highlightColor,
              parentNoteId: input.parentNoteId,
              initialAnchor: validatedAnchor,
              anchor: validatedAnchor,
              processingState: "Active",
              attachmentState: "Attached",
              createdAt: nowIso,
              updatedAt: nowIso,
            });
            const check = noteRecordSchema.safeParse(record);
            if (!check.success) {
              throw new GroveError(
                GROVE_ERROR_CODES.INVALID_NOTE,
                "Note record failed contract validation",
              );
            }

            const destPath = this.partitionPath(
              "active",
              record.articleId,
              record.noteId,
            );
            atomicWriteJson(destPath, record, this.hooks);

            // Clean up the matching device draft revision only after durable save.
            if (
              this.draftsService !== undefined &&
              input.draftId !== undefined &&
              input.expectedDraftRevision !== undefined
            ) {
              await this.draftsService.deleteDraftIfRevisionMatches(
                input.draftId,
                input.expectedDraftRevision,
              );
            }

            return { statusCode: 201, body: record };
          },
          onReplay: async () => {
            if (
              this.draftsService !== undefined &&
              input.draftId !== undefined &&
              input.expectedDraftRevision !== undefined
            ) {
              await this.draftsService.deleteDraftIfRevisionMatches(
                input.draftId,
                input.expectedDraftRevision,
              );
            }
          },
        });
        return { statusCode: op.statusCode, body: op.body };
      },
    );
  }

  async patchNote(
    noteId: string,
    input: PatchNoteRequest,
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    assertEntityId(noteId, "noteId");
    assertEntityId(input.operationId, "operationId");

    const fingerprint = computeRequestFingerprint({
      action: "patch-note",
      libraryId: this.libraryId,
      noteId,
      expectedRevision: input.expectedRevision,
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.highlightColor !== undefined
        ? { highlightColor: input.highlightColor }
        : {}),
      ...(input.anchor !== undefined ? { anchor: toAnchor(input.anchor) } : {}),
    });

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId }],
      },
      async () => {
        const nowIso = new Date(this.now()).toISOString();
        const op = await executeIdempotentOperation<NoteRecord>({
          groveHome: this.groveHome,
          libraryId: this.libraryId,
          operationId: input.operationId,
          targetId: noteId,
          expectedRevision: input.expectedRevision,
          requestFingerprint: fingerprint,
          nowIso,
          ...(this.hooks !== undefined ? { hooks: this.hooks } : {}),
          execute: async () => {
            const located = this.requireLocatedNote(noteId);
            const existing = located.record;

            if (existing.processingState !== "Active") {
              throw new RevisionConflictError(
                "Only Active notes may be edited",
                existing,
                "processingState",
              );
            }
            if (existing.revision !== input.expectedRevision) {
              throw new RevisionConflictError(
                "Note revision conflict; review actual record before retrying",
                existing,
                "expectedRevision",
              );
            }

            const nextCategory = input.category ?? existing.category;
            const nextBody = input.body ?? existing.body;
            assertValidNoteBody(nextCategory, nextBody);

            let nextAnchor = existing.anchor;
            let nextAttachmentState = existing.attachmentState;
            if (input.anchor !== undefined) {
              const reattached = manualReattachAnchor(
                {
                  initialAnchor: existing.initialAnchor,
                  anchor: existing.anchor,
                },
                toAnchor(input.anchor),
              );
              nextAnchor = reattached.anchor;
              nextAttachmentState = reattached.attachmentState;
            }

            let nextHighlightColor: NoteRecord["highlightColor"] | undefined;
            if (nextCategory !== "Bookmark") {
              if (
                input.highlightColor !== undefined &&
                input.highlightColor !== null
              ) {
                throw new GroveError(
                  GROVE_ERROR_CODES.INVALID_NOTE,
                  "highlightColor is only permitted on Bookmark notes",
                  { field: "highlightColor" },
                );
              }
              nextHighlightColor = undefined;
            } else if (input.highlightColor === null) {
              nextHighlightColor = undefined;
            } else if (input.highlightColor !== undefined) {
              validateHighlightColor({
                category: nextCategory,
                anchor: existing.initialAnchor,
                highlightColor: input.highlightColor,
              });
              nextHighlightColor = input.highlightColor;
            } else {
              nextHighlightColor = existing.highlightColor;
            }

            const updated = toNoteRecord({
              noteId: existing.noteId,
              libraryId: existing.libraryId,
              articleId: existing.articleId,
              revision: existing.revision + 1,
              category: nextCategory,
              agentKeepOut: existing.agentKeepOut,
              body: nextBody,
              highlightColor: nextHighlightColor,
              parentNoteId: existing.parentNoteId,
              initialAnchor: existing.initialAnchor,
              anchor: nextAnchor,
              processingState: existing.processingState,
              attachmentState: nextAttachmentState,
              createdAt: existing.createdAt,
              updatedAt: nowIso,
            });
            const check = noteRecordSchema.safeParse(updated);
            if (!check.success) {
              throw new GroveError(
                GROVE_ERROR_CODES.INVALID_NOTE,
                "Updated note record failed contract validation",
              );
            }

            atomicWriteJson(located.filePath, updated, this.hooks);
            await invalidateGrantsForNote(
              this.groveHome,
              this.libraryId,
              existing.noteId,
            );
            return { statusCode: 200, body: updated };
          },
        });
        return { statusCode: op.statusCode, body: op.body };
      },
    );
  }

  async updateProtection(
    noteId: string,
    input: ProtectionUpdateRequest,
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    assertEntityId(noteId, "noteId");
    assertEntityId(input.operationId, "operationId");

    const fingerprint = computeRequestFingerprint({
      action: "update-protection",
      libraryId: this.libraryId,
      noteId,
      expectedRevision: input.expectedRevision,
      agentKeepOut: input.agentKeepOut,
      confirmRemoval: input.confirmRemoval ?? false,
    });

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId }],
      },
      async () => {
        const nowIso = new Date(this.now()).toISOString();
        const op = await executeIdempotentOperation<NoteRecord>({
          groveHome: this.groveHome,
          libraryId: this.libraryId,
          operationId: input.operationId,
          targetId: noteId,
          expectedRevision: input.expectedRevision,
          requestFingerprint: fingerprint,
          nowIso,
          ...(this.hooks !== undefined ? { hooks: this.hooks } : {}),
          execute: async () => {
            const located = this.requireLocatedNote(noteId);
            const existing = located.record;

            if (existing.revision !== input.expectedRevision) {
              throw new RevisionConflictError(
                "Note revision conflict; protection state was not changed",
                existing,
                "expectedRevision",
              );
            }
            if (
              existing.agentKeepOut &&
              !input.agentKeepOut &&
              input.confirmRemoval !== true
            ) {
              throw new GroveError(
                GROVE_ERROR_CODES.INVALID_NOTE,
                "Removing Agent Keep Out requires explicit confirmRemoval: true",
                { field: "confirmRemoval" },
              );
            }

            const updated = toNoteRecord({
              noteId: existing.noteId,
              libraryId: existing.libraryId,
              articleId: existing.articleId,
              revision: existing.revision + 1,
              category: existing.category,
              agentKeepOut: input.agentKeepOut,
              body: existing.body,
              highlightColor: existing.highlightColor,
              parentNoteId: existing.parentNoteId,
              initialAnchor: existing.initialAnchor,
              anchor: existing.anchor,
              processingState: existing.processingState,
              attachmentState: existing.attachmentState,
              createdAt: existing.createdAt,
              updatedAt: nowIso,
              archiveYear: existing.archiveYear,
              resolution: existing.resolution,
            });
            atomicWriteJson(located.filePath, updated, this.hooks);
            await invalidateGrantsForNote(
              this.groveHome,
              this.libraryId,
              existing.noteId,
            );
            return { statusCode: 200, body: updated };
          },
        });
        return { statusCode: op.statusCode, body: op.body };
      },
    );
  }

  async withdrawNote(
    noteId: string,
    input: WithdrawOrRestoreRequest,
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    return this.transitionActiveWithdrawn(noteId, input, "withdraw");
  }

  async restoreNote(
    noteId: string,
    input: WithdrawOrRestoreRequest,
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    return this.transitionActiveWithdrawn(noteId, input, "restore");
  }

  private async transitionActiveWithdrawn(
    noteId: string,
    input: WithdrawOrRestoreRequest,
    action: "withdraw" | "restore",
  ): Promise<{ readonly statusCode: number; readonly body: NoteRecord }> {
    assertEntityId(noteId, "noteId");
    assertEntityId(input.operationId, "operationId");

    const fromState = action === "withdraw" ? "Active" : "Withdrawn";
    const toState = action === "withdraw" ? "Withdrawn" : "Active";
    const toPartition = action === "withdraw" ? "withdrawn" : "active";

    const fingerprint = computeRequestFingerprint({
      action: `${action}-note`,
      libraryId: this.libraryId,
      noteId,
      expectedRevision: input.expectedRevision,
    });

    return withOrderedLocks(
      {
        groveHome: this.groveHome,
        noteTargets: [{ libraryId: this.libraryId, noteId }],
      },
      async () => {
        const nowIso = new Date(this.now()).toISOString();
        const op = await executeIdempotentOperation<NoteRecord>({
          groveHome: this.groveHome,
          libraryId: this.libraryId,
          operationId: input.operationId,
          targetId: noteId,
          expectedRevision: input.expectedRevision,
          requestFingerprint: fingerprint,
          nowIso,
          ...(this.hooks !== undefined ? { hooks: this.hooks } : {}),
          execute: async () => {
            const located = this.requireLocatedNote(noteId);
            const existing = located.record;

            if (existing.processingState !== fromState) {
              throw new RevisionConflictError(
                `Cannot ${action} note from ${existing.processingState} state`,
                existing,
                "processingState",
              );
            }
            if (existing.revision !== input.expectedRevision) {
              throw new RevisionConflictError(
                "Note revision conflict; state transition was not applied",
                existing,
                "expectedRevision",
              );
            }

            const destPath = this.partitionPath(
              toPartition,
              existing.articleId,
              existing.noteId,
            );
            if (existsSync(destPath)) {
              throw new GroveError(
                GROVE_ERROR_CODES.PERSISTENCE_ERROR,
                "Destination partition record already exists",
                { field: "noteId" },
              );
            }

            const updated = toNoteRecord({
              noteId: existing.noteId,
              libraryId: existing.libraryId,
              articleId: existing.articleId,
              revision: existing.revision + 1,
              category: existing.category,
              agentKeepOut: existing.agentKeepOut,
              body: existing.body,
              highlightColor: existing.highlightColor,
              parentNoteId: existing.parentNoteId,
              initialAnchor: existing.initialAnchor,
              anchor: existing.anchor,
              processingState: toState,
              attachmentState: existing.attachmentState,
              createdAt: existing.createdAt,
              updatedAt: nowIso,
            });
            atomicMoveJson(located.filePath, destPath, updated, this.hooks);
            await invalidateGrantsForNote(
              this.groveHome,
              this.libraryId,
              existing.noteId,
            );
            return { statusCode: 200, body: updated };
          },
        });
        return { statusCode: op.statusCode, body: op.body };
      },
    );
  }
}
