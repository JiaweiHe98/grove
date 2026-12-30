import { z } from "zod";
import { ENTITY_ID_PATTERN, HIGHLIGHT_COLORS } from "../core/index.js";

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;
const SHA256_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

export const FEEDBACK_CATEGORIES = new Set([
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
] as const);

export const entityIdSchema = z.string().regex(ENTITY_ID_PATTERN);
export const isoTimestampSchema = z.string().regex(ISO_TIMESTAMP_RE);
export const isoDateOrTimestampSchema = z
  .string()
  .refine(
    (val) => ISO_DATE_RE.test(val) || ISO_TIMESTAMP_RE.test(val),
    "Expected ISO date or timestamp with timezone",
  );
export const sha256DigestSchema = z.string().regex(SHA256_DIGEST_RE);
export const yearStringSchema = z.string().regex(YEAR_RE);

export const noteCategorySchema = z.enum([
  "Personal Note",
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
  "Bookmark",
]);

export const highlightColorSchema = z.enum(HIGHLIGHT_COLORS);
export const processingStateSchema = z.enum([
  "Active",
  "Withdrawn",
  "Archived",
]);
export const attachmentStateSchema = z.enum(["Attached", "Detached"]);
export const anchorScopeSchema = z.enum([
  "article",
  "section",
  "selection",
  "block",
]);

export const anchorSchema = z
  .strictObject({
    scope: anchorScopeSchema,
    contentVersion: sha256DigestSchema,
    textVersion: z.string().min(1),
    headingPath: z.array(z.string()).optional(),
    startBlockId: z.string().min(1).optional(),
    endBlockId: z.string().min(1).optional(),
    startOffset: z.number().int().min(0).optional(),
    endOffset: z.number().int().min(0).optional(),
    selectedText: z.string().optional(),
    prefixContext: z.string().optional(),
    suffixContext: z.string().optional(),
  })
  .superRefine((anchor, ctx) => {
    if (
      anchor.scope === "block" &&
      (anchor.startOffset !== undefined || anchor.endOffset !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["scope"],
        message: "Block anchors must never fabricate character offsets",
      });
    }
  });

export const noteResolutionSchema = z.strictObject({
  noteId: entityIdSchema,
  batchId: entityIdSchema,
  processedAt: isoTimestampSchema,
  resultSummary: z.string().min(1),
  knowledgeCommitRef: z.string().min(1).optional(),
});

export function hasSelectionEvidence(anchor: {
  readonly scope: string;
  readonly selectedText?: string | undefined;
  readonly startBlockId?: string | undefined;
}): boolean {
  return (
    anchor.scope === "selection" &&
    typeof anchor.selectedText === "string" &&
    anchor.selectedText.length > 0 &&
    typeof anchor.startBlockId === "string" &&
    anchor.startBlockId.length > 0
  );
}

export const noteRecordSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    noteId: entityIdSchema,
    libraryId: entityIdSchema,
    articleId: entityIdSchema,
    revision: z.number().int().min(1),
    category: noteCategorySchema,
    agentKeepOut: z.boolean(),
    body: z.string(),
    highlightColor: highlightColorSchema.optional(),
    parentNoteId: entityIdSchema.optional(),
    initialAnchor: anchorSchema,
    anchor: anchorSchema,
    processingState: processingStateSchema,
    attachmentState: attachmentStateSchema,
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    archiveYear: yearStringSchema.optional(),
    resolution: noteResolutionSchema.optional(),
  })
  .superRefine((note, ctx) => {
    if (note.category !== "Bookmark" && note.body.trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "Only Bookmark may omit body text",
      });
    }
    if (note.highlightColor !== undefined) {
      if (
        note.category !== "Bookmark" ||
        !hasSelectionEvidence(note.initialAnchor)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["highlightColor"],
          message:
            "highlightColor allowed only on selection Bookmark with nonempty evidence",
        });
      }
    }
    if (note.processingState === "Archived") {
      if (note.archiveYear === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["archiveYear"],
          message: "Archived notes require 4-digit UTC archiveYear",
        });
      }
      if (note.resolution === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["resolution"],
          message: "Archived notes require a resolution object",
        });
      }
    } else if (
      note.archiveYear !== undefined ||
      note.resolution !== undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["processingState"],
        message: "Non-archived notes must not carry archiveYear or resolution",
      });
    }
  });

export const noteDraftSchema = z.strictObject({
  schemaVersion: z.literal(1),
  draftId: entityIdSchema,
  libraryId: entityIdSchema,
  articleId: entityIdSchema,
  targetNoteId: entityIdSchema.optional(),
  baseRevision: z.number().int().min(1).optional(),
  category: noteCategorySchema,
  body: z.string(),
  draftRevision: z.number().int().min(1),
  lastOperationId: entityIdSchema.optional(),
  updatedAt: isoTimestampSchema,
});

export const favoriteItemSchema = z.strictObject({
  articleId: entityIdSchema,
  favoritedAt: isoTimestampSchema,
  revision: z.number().int().min(1),
  retired: z.boolean().optional(),
});

export const favoritesRecordSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    libraryId: entityIdSchema,
    revision: z.number().int().min(0),
    items: z.array(favoriteItemSchema),
  })
  .superRefine((fav, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < fav.items.length; i++) {
      const id = fav.items[i]!.articleId;
      if (seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          path: ["items", i, "articleId"],
          message: "Duplicate favorite articleId",
        });
      }
      seen.add(id);
    }
  });

export const readingPointSchema = z.strictObject({
  contentVersion: sha256DigestSchema,
  textVersion: z.string().min(1),
  blockIndex: z.number().int().min(0),
  inBlockOffset: z.number().int().min(0),
  viewportOffsetPx: z.number().finite().optional(),
  actionSequence: z.number().int().min(1),
  recordedAt: isoTimestampSchema,
});

export const recentEntrySchema = z.strictObject({
  articleId: entityIdSchema,
  displayedAt: isoTimestampSchema,
});

export const articleReadingRecordSchema = z.strictObject({
  lastDisplayedAt: isoTimestampSchema,
  continuePoint: readingPointSchema.optional(),
  farthestPoint: readingPointSchema.optional(),
});

export const readingStateSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    libraryId: entityIdSchema,
    mode: z.enum(["static", "personal"]),
    scopeId: entityIdSchema,
    nextActionSequence: z.number().int().min(1),
    recent: z.array(recentEntrySchema).max(100),
    lastGroupVersions: z.record(z.string(), entityIdSchema).optional(),
    articles: z.record(z.string(), articleReadingRecordSchema),
  })
  .superRefine((state, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < state.recent.length; i++) {
      const id = state.recent[i]!.articleId;
      if (seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          path: ["recent", i, "articleId"],
          message: "Duplicate recent entry",
        });
      }
      seen.add(id);
    }
  });

export const deviceBindingSchema = z.strictObject({
  bindingId: entityIdSchema,
  libraryId: entityIdSchema,
  knowledgeRoot: z.string().min(1),
  personalRoot: z.string().min(1).optional(),
  mode: z.enum(["static", "personal"]),
  port: z.number().int().min(1024).max(65535),
  updatedAt: isoTimestampSchema,
});

export const bindingsRegistrySchema = z.strictObject({
  schemaVersion: z.literal(1),
  bindings: z.array(deviceBindingSchema),
});

export const lockFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  lockKey: z.string().min(1),
  libraryId: entityIdSchema,
  noteId: entityIdSchema.optional(),
  pid: z.number().int().min(1),
  acquiredAt: isoTimestampSchema,
  leaseExpiresAt: isoTimestampSchema,
});

export const operationStageSchema = z.enum([
  "registered",
  "preparing",
  "replied",
  "knowledge-committed",
  "result-recorded",
  "archived",
  "snapshotted",
  "parked",
]);

export const operationJournalSchema = z.strictObject({
  schemaVersion: z.literal(1),
  operationId: entityIdSchema,
  libraryId: entityIdSchema,
  targetId: entityIdSchema,
  expectedRevision: z.number().int().min(0),
  requestFingerprint: sha256DigestSchema,
  stage: operationStageSchema,
  batchId: entityIdSchema.optional(),
  resultRef: z.string().optional(),
  updatedAt: isoTimestampSchema,
});

export const readingParametersSchema = z.strictObject({
  version: z.number().int().min(1),
  zhCharsPerMin: z.number().positive(),
  enWordsPerMin: z.number().positive(),
  frWordsPerMin: z.number().positive(),
  codeNonBlankLinesPerMin: z.number().positive(),
  displayMathSeconds: z.number().min(0),
  ordinaryFigureSeconds: z.number().min(0),
  complexFigureSeconds: z.number().min(0),
});

export const knowledgeConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  articleFormatVersion: z.number().int().min(1),
  libraryId: entityIdSchema,
  name: z.string().min(1),
  readingParameters: readingParametersSchema,
});

export const changeBatchSchema = z.strictObject({
  schemaVersion: z.literal(1),
  libraryId: entityIdSchema,
  batchId: entityIdSchema,
  repositoryKind: z.enum(["knowledge", "personal"]),
  recordedAt: isoTimestampSchema,
  snapshotSummary: z
    .strictObject({
      added: z.number().int().min(0),
      updated: z.number().int().min(0),
      archived: z.number().int().min(0),
    })
    .optional(),
  events: z.array(
    z.strictObject({
      eventId: entityIdSchema,
      batchId: entityIdSchema,
      subjectType: z.enum([
        "article",
        "index",
        "asset",
        "config",
        "source",
        "exception",
        "sharing",
        "approval",
        "personal-snapshot",
      ]),
      subjectId: entityIdSchema,
      affectedArticleIds: z.array(entityIdSchema),
      kind: z.enum(["Added", "Updated", "Corrected", "Moved", "Archived"]),
      time: isoTimestampSchema,
      summary: z.string().min(1),
      reason: z.string().optional(),
      promotesReaderUpdate: z.boolean().optional(),
      visibility: z.enum(["public", "private"]),
    }),
  ),
});

export const createNoteRequestSchema = z.strictObject({
  operationId: entityIdSchema,
  articleId: entityIdSchema,
  category: noteCategorySchema,
  body: z.string(),
  agentKeepOut: z.boolean().optional(),
  highlightColor: highlightColorSchema.optional(),
  parentNoteId: entityIdSchema.optional(),
  anchor: anchorSchema,
  draftId: entityIdSchema.optional(),
  expectedDraftRevision: z.number().int().min(1).optional(),
});

export const patchNoteRequestSchema = z.strictObject({
  operationId: entityIdSchema,
  expectedRevision: z.number().int().min(1),
  category: noteCategorySchema.optional(),
  body: z.string().optional(),
  highlightColor: highlightColorSchema.nullable().optional(),
  anchor: anchorSchema.optional(),
});

export const protectionUpdateRequestSchema = z.strictObject({
  operationId: entityIdSchema,
  expectedRevision: z.number().int().min(1),
  agentKeepOut: z.boolean(),
  confirmRemoval: z.boolean().optional(),
});

export const withdrawOrRestoreRequestSchema = z.strictObject({
  operationId: entityIdSchema,
  expectedRevision: z.number().int().min(1),
});

export const putDraftRequestSchema = z.strictObject({
  articleId: entityIdSchema,
  targetNoteId: entityIdSchema.optional(),
  baseRevision: z.number().int().min(1).optional(),
  category: noteCategorySchema,
  body: z.string(),
  expectedDraftRevision: z.number().int().min(0).optional(),
  lastOperationId: entityIdSchema.optional(),
});

export const putFavoriteRequestSchema = z.strictObject({
  favorited: z.boolean(),
  operationId: entityIdSchema,
  expectedRevision: z.number().int().min(0).optional(),
});

export const putReadingRequestSchema = z.strictObject({
  eventKind: z.enum([
    "foreground-display",
    "active-reading",
    "background-preload",
    "programmatic-position",
  ]),
  displayedAt: isoTimestampSchema.optional(),
  groupKey: z.string().min(1).optional(),
  groupVersion: entityIdSchema.optional(),
  point: readingPointSchema.optional(),
  operationId: entityIdSchema.optional(),
});

export const listNotesQuerySchema = z.strictObject({
  articleId: entityIdSchema.optional(),
  category: noteCategorySchema.optional(),
  attachmentState: attachmentStateSchema.optional(),
  processingState: processingStateSchema.optional(),
  view: z.enum(["highlights", "updates"]).optional(),
  color: highlightColorSchema.optional(),
  dateFrom: isoDateOrTimestampSchema.optional(),
  dateTo: isoDateOrTimestampSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
});

export const noteGrantSchema = z.strictObject({
  schemaVersion: z.literal(1),
  grantId: entityIdSchema,
  batchId: entityIdSchema,
  libraryId: entityIdSchema,
  noteId: entityIdSchema,
  issuedAtRevision: z.number().int().min(1),
  scope: z.enum(["queue", "individual"]),
  valid: z.boolean(),
  issuedAt: isoTimestampSchema,
});

export const grantsRegistrySchema = z.strictObject({
  schemaVersion: z.literal(1),
  grants: z.array(noteGrantSchema),
});

export const userNoticeSchema = z.strictObject({
  noticeId: entityIdSchema,
  libraryId: entityIdSchema,
  code: z.enum([
    "PARKED_FOR_USER_DISPOSITION",
    "COMMITTED_REQUIRES_USER_OUTCOME",
  ]),
  operationId: entityIdSchema,
  recordedAt: isoTimestampSchema,
  audience: z.literal("user-only"),
});

export const userNoticesRegistrySchema = z.strictObject({
  schemaVersion: z.literal(1),
  notices: z.array(userNoticeSchema),
});

export const isolatedEditManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  operationId: entityIdSchema,
  libraryId: entityIdSchema,
  noteId: entityIdSchema,
  batchId: entityIdSchema,
  files: z.array(z.string().min(1)),
  createdAt: isoTimestampSchema,
});

export const archiveTargetSchema = z.strictObject({
  schemaVersion: z.literal(1),
  operationId: entityIdSchema,
  libraryId: entityIdSchema,
  noteId: entityIdSchema,
  archiveYear: yearStringSchema,
  processedAt: isoTimestampSchema,
});

export type CreateNoteRequest = z.infer<typeof createNoteRequestSchema>;
export type PatchNoteRequest = z.infer<typeof patchNoteRequestSchema>;
export type ProtectionUpdateRequest = z.infer<
  typeof protectionUpdateRequestSchema
>;
export type WithdrawOrRestoreRequest = z.infer<
  typeof withdrawOrRestoreRequestSchema
>;
export type PutDraftRequest = z.infer<typeof putDraftRequestSchema>;
export type PutFavoriteRequest = z.infer<typeof putFavoriteRequestSchema>;
export type PutReadingRequest = z.infer<typeof putReadingRequestSchema>;
export type ListNotesQuery = z.infer<typeof listNotesQuerySchema>;
export type NoteGrantRecord = z.infer<typeof noteGrantSchema>;
export type GrantsRegistryRecord = z.infer<typeof grantsRegistrySchema>;
export type UserNoticeRecord = z.infer<typeof userNoticeSchema>;
export type IsolatedEditManifest = z.infer<typeof isolatedEditManifestSchema>;
export type ArchiveTargetRecord = z.infer<typeof archiveTargetSchema>;
