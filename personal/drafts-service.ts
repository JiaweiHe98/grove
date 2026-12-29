import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  type NoteDraftRecord,
} from "../core/index.js";
import {
  atomicWriteJson,
  listJsonFilesInDir,
  readJsonFile,
  unlinkFileIfExists,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import { assertContainedPath, getLibraryDraftsDir } from "./home.js";
import { libraryLockKey, withLock } from "./locks.js";
import { noteDraftSchema, type PutDraftRequest } from "./schemas.js";

export class RevisionConflictError extends GroveError {
  readonly current: unknown;

  constructor(message: string, current: unknown, field = "expectedRevision") {
    super(GROVE_ERROR_CODES.REVISION_CONFLICT, message, { field });
    this.current = current;
  }
}

export interface DraftsServiceOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly now?: () => number;
  readonly hooks?: AtomicWriteHooks;
}

function toDraftRecord(input: {
  draftId: string;
  libraryId: string;
  articleId: string;
  targetNoteId?: string | undefined;
  baseRevision?: number | undefined;
  category: NoteDraftRecord["category"];
  body: string;
  draftRevision: number;
  lastOperationId?: string | undefined;
  updatedAt: string;
}): NoteDraftRecord {
  return {
    schemaVersion: 1,
    draftId: input.draftId,
    libraryId: input.libraryId,
    articleId: input.articleId,
    ...(input.targetNoteId !== undefined
      ? { targetNoteId: input.targetNoteId }
      : {}),
    ...(input.baseRevision !== undefined
      ? { baseRevision: input.baseRevision }
      : {}),
    category: input.category,
    body: input.body,
    draftRevision: input.draftRevision,
    ...(input.lastOperationId !== undefined
      ? { lastOperationId: input.lastOperationId }
      : {}),
    updatedAt: input.updatedAt,
  };
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Device-private draft store strictly under $GROVE_HOME/libraries/{libraryId}/note-drafts/.
 * Excluded from personalRoot, Git, exports, and agent discovery.
 */
export class DraftsService {
  private readonly groveHome: string;
  private readonly libraryId: string;
  private readonly draftsDir: string;
  private readonly now: () => number;
  private readonly hooks: AtomicWriteHooks | undefined;

  constructor(options: DraftsServiceOptions) {
    assertEntityId(options.libraryId, "libraryId");
    this.groveHome = options.groveHome;
    this.libraryId = options.libraryId;
    this.draftsDir = getLibraryDraftsDir(options.groveHome, options.libraryId);
    this.now = options.now ?? (() => Date.now());
    this.hooks = options.hooks;
  }

  private getDraftPath(draftId: string): string {
    assertEntityId(draftId, "draftId");
    const target = join(this.draftsDir, `${draftId}.json`);
    return assertContainedPath(this.draftsDir, target, "draftId");
  }

  private readDraftAt(filePath: string): NoteDraftRecord {
    const raw = readJsonFile(filePath);
    const parsed = noteDraftSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Stored note draft record is invalid or mismatched",
        { field: "draftId" },
      );
    }
    return toDraftRecord(parsed.data);
  }

  listDrafts(articleId?: string): NoteDraftRecord[] {
    if (articleId !== undefined) {
      assertEntityId(articleId, "articleId");
    }
    const files = listJsonFilesInDir(this.draftsDir);
    const items: NoteDraftRecord[] = [];
    for (const filePath of files) {
      const draft = this.readDraftAt(filePath);
      if (articleId === undefined || draft.articleId === articleId) {
        items.push(draft);
      }
    }
    items.sort((a, b) => {
      const tCmp = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      if (tCmp !== 0) return tCmp;
      return compareCodeUnits(a.draftId, b.draftId);
    });
    return items;
  }

  getDraft(draftId: string): NoteDraftRecord {
    const filePath = this.getDraftPath(draftId);
    if (!existsSync(filePath)) {
      throw new GroveError(
        GROVE_ERROR_CODES.NOT_FOUND,
        "Note draft was not found",
        { field: "draftId" },
      );
    }
    return this.readDraftAt(filePath);
  }

  async putDraft(
    draftId: string,
    input: PutDraftRequest,
  ): Promise<{ readonly created: boolean; readonly draft: NoteDraftRecord }> {
    assertEntityId(draftId, "draftId");
    assertEntityId(input.articleId, "articleId");

    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "drafts"),
      },
      () => {
        const filePath = this.getDraftPath(draftId);
        const nowIso = new Date(this.now()).toISOString();
        const exists = existsSync(filePath);

        if (!exists) {
          if (
            input.expectedDraftRevision !== undefined &&
            input.expectedDraftRevision !== 0
          ) {
            throw new RevisionConflictError(
              "Draft does not exist at the expected revision",
              null,
              "expectedDraftRevision",
            );
          }
          const createdDraft = toDraftRecord({
            draftId,
            libraryId: this.libraryId,
            articleId: input.articleId,
            targetNoteId: input.targetNoteId,
            baseRevision: input.baseRevision,
            category: input.category,
            body: input.body,
            draftRevision: 1,
            lastOperationId: input.lastOperationId,
            updatedAt: nowIso,
          });
          atomicWriteJson(filePath, createdDraft, this.hooks);
          return { created: true, draft: createdDraft };
        }

        const existing = this.readDraftAt(filePath);
        if (input.expectedDraftRevision !== existing.draftRevision) {
          throw new RevisionConflictError(
            "Draft revision conflict; newer draft content was preserved",
            existing,
            "expectedDraftRevision",
          );
        }
        const updatedDraft = toDraftRecord({
          draftId,
          libraryId: this.libraryId,
          articleId: input.articleId,
          targetNoteId: input.targetNoteId,
          baseRevision: input.baseRevision,
          category: input.category,
          body: input.body,
          draftRevision: existing.draftRevision + 1,
          lastOperationId: input.lastOperationId,
          updatedAt: nowIso,
        });
        atomicWriteJson(filePath, updatedDraft, this.hooks);
        return { created: false, draft: updatedDraft };
      },
    );
  }

  async deleteDraft(
    draftId: string,
    expectedDraftRevision?: number,
  ): Promise<{ readonly deleted: true; readonly draftId: string }> {
    assertEntityId(draftId, "draftId");
    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "drafts"),
      },
      () => {
        const filePath = this.getDraftPath(draftId);
        if (!existsSync(filePath)) {
          throw new GroveError(
            GROVE_ERROR_CODES.NOT_FOUND,
            "Note draft was not found",
            { field: "draftId" },
          );
        }
        const existing = this.readDraftAt(filePath);
        if (
          expectedDraftRevision !== undefined &&
          existing.draftRevision !== expectedDraftRevision
        ) {
          throw new RevisionConflictError(
            "Draft revision mismatch; newer draft input was preserved",
            existing,
            "expectedDraftRevision",
          );
        }
        unlinkFileIfExists(filePath);
        return { deleted: true, draftId };
      },
    );
  }

  /**
   * Post-save cleanup helper that removes a draft ONLY when its draftRevision
   * still matches expectedDraftRevision, preventing loss of newer typing.
   */
  async deleteDraftIfRevisionMatches(
    draftId: string,
    expectedDraftRevision: number,
  ): Promise<boolean> {
    assertEntityId(draftId, "draftId");
    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "drafts"),
      },
      () => {
        const filePath = this.getDraftPath(draftId);
        if (!existsSync(filePath)) return false;
        const existing = this.readDraftAt(filePath);
        if (existing.draftRevision !== expectedDraftRevision) {
          return false;
        }
        return unlinkFileIfExists(filePath);
      },
    );
  }
}
