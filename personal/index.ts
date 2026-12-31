export {
  DEFAULT_PORT,
  bindLibrary,
  getActiveBinding,
  loadBindingsRegistry,
  type BindLibraryOptions,
} from "./binding.js";

export {
  DraftsService,
  RevisionConflictError,
  type DraftsServiceOptions,
} from "./drafts-service.js";

export {
  FavoritesService,
  type FavoriteStatusResponse,
  type FavoritesServiceOptions,
} from "./favorites-service.js";

export {
  atomicMoveJson,
  atomicWriteFile,
  atomicWriteJson,
  listJsonFilesInDir,
  listJsonFilesRecursive,
  readJsonFile,
  unlinkFileIfExists,
  type AtomicWriteHooks,
} from "./fs-atomic.js";

export {
  assertContainedPath,
  getBindingsPath,
  getLibraryArchiveTargetPath,
  getLibraryDraftsDir,
  getLibraryGrantsPath,
  getLibraryIsolatedDir,
  getLibraryNoticesPath,
  getLibraryOperationReceiptsDir,
  getLibraryOperationsDir,
  getLibraryParkedDir,
  getLibraryPreviewDir,
  getLibraryReadingStatePath,
  getLibraryStateDir,
  getLocksDir,
  isSubPathOrSame,
  resolveGroveHome,
  resolveRealOrParent,
} from "./home.js";

export {
  commitIsolatedPaths,
  findCommitsMatchingBatch,
  getGitHeadSha,
  hasGitHead,
  hashGitBlobFromFile,
  isGitRepository,
  listGitHeadTreeEntries,
  type CommitIsolatedPathsOptions,
} from "./git-isolated.js";

export {
  appendUserNotice,
  invalidateGrant,
  invalidateGrantsForNote,
  issueGrant,
  loadGrantsRegistry,
  loadUserNotices,
  lookupGrant,
} from "./grants-store.js";

export {
  NotesWorkflowService,
  WorkflowError,
  type ArchiveWorkflowResult,
  type BeginWorkflowResult,
  type CommitWorkflowResult,
  type NotesWorkflowServiceOptions,
  type QueueItemSummary,
  type QueueWorkflowResult,
  type ReadWorkflowResult,
  type ReadableNoteSummary,
  type ResumeWorkflowResult,
  type SnapshotReceipt,
  type WorkflowChannel,
  type WorkflowErrorDetail,
  type WorkflowFaultHooks,
} from "./notes-workflow.js";

export {
  acquireLock,
  deviceBindingsLockKey,
  knowledgeCommitLockKey,
  libraryLockKey,
  noteLockKey,
  operationLockKey,
  resolveLockPath,
  sortNoteLockTargets,
  unlinkIfSameIdentity,
  withLock,
  withOrderedLocks,
  type AcquiredLock,
  type LockOptions,
  type NoteLockTarget,
} from "./locks.js";

export {
  NotesService,
  type ListNotesResult,
  type NotesServiceOptions,
} from "./notes-service.js";

export {
  computeRequestFingerprint,
  executeIdempotentOperation,
  type IdempotentResult,
  type OperationExecutionContext,
  type OperationReceipt,
} from "./operations.js";

export {
  ReadingService,
  type ReadingArticleResponse,
  type ReadingServiceOptions,
} from "./reading-service.js";

export {
  FEEDBACK_CATEGORIES,
  anchorSchema,
  anchorScopeSchema,
  archiveTargetSchema,
  attachmentStateSchema,
  bindingsRegistrySchema,
  changeBatchSchema,
  createNoteRequestSchema,
  deviceBindingSchema,
  entityIdSchema,
  favoriteItemSchema,
  favoritesRecordSchema,
  grantsRegistrySchema,
  highlightColorSchema,
  isoDateOrTimestampSchema,
  isoTimestampSchema,
  isolatedEditManifestSchema,
  knowledgeConfigSchema,
  listNotesQuerySchema,
  lockFileSchema,
  noteCategorySchema,
  noteDraftSchema,
  noteGrantSchema,
  noteRecordSchema,
  noteResolutionSchema,
  operationJournalSchema,
  patchNoteRequestSchema,
  processingStateSchema,
  protectionUpdateRequestSchema,
  putDraftRequestSchema,
  putFavoriteRequestSchema,
  putReadingRequestSchema,
  readingParametersSchema,
  readingPointSchema,
  readingStateSchema,
  recentEntrySchema,
  sha256DigestSchema,
  userNoticeSchema,
  userNoticesRegistrySchema,
  withdrawOrRestoreRequestSchema,
  yearStringSchema,
  type ArchiveTargetRecord,
  type CreateNoteRequest,
  type GrantsRegistryRecord,
  type IsolatedEditManifest,
  type ListNotesQuery,
  type NoteGrantRecord,
  type PatchNoteRequest,
  type ProtectionUpdateRequest,
  type PutDraftRequest,
  type PutFavoriteRequest,
  type PutReadingRequest,
  type UserNoticeRecord,
  type WithdrawOrRestoreRequest,
} from "./schemas.js";

export {
  DEFAULT_LISTEN_HOST,
  DEFAULT_PRIVATE_AND_VPN_CIDRS,
  LOOPBACK_CIDRS,
  createPersonalNetworkPolicy,
  isLoopbackHost,
  normalizeListenHost,
  normalizePeerIp,
  parseAllowedOrigin,
  parseCidr,
  type ParsedCidr,
  type ParsedOrigin,
  type PersonalNetworkPolicy,
  type PersonalNetworkPolicyOptions,
} from "./network-policy.js";

export {
  createPersonalServer,
  sanitizePublicMessage,
  type PersonalServer,
  type PersonalServerOptions,
  type RebindMeta,
  type SessionInfoResponse,
} from "./server.js";

export {
  composePersonalNotesPageHtml,
  enhanceHtmlForPersonalMode,
  resolveNotesRouteView,
  type PersonalNotesRouteView,
  type PersonalReaderAssets,
} from "./html-compose.js";

export { SseHub, type SseHubOptions } from "./sse.js";
