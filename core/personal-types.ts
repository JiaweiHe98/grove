import type { Anchor, HighlightColor, NoteCategory } from "./coordinates.js";

export type ProcessingState = "Active" | "Withdrawn" | "Archived";
export type AttachmentState = "Attached" | "Detached";

export interface NoteResolution {
  readonly noteId: string;
  readonly batchId: string;
  readonly processedAt: string;
  readonly resultSummary: string;
  readonly knowledgeCommitRef?: string;
}

export interface NoteRecord {
  readonly schemaVersion: 1;
  readonly noteId: string;
  readonly libraryId: string;
  readonly articleId: string;
  readonly revision: number;
  readonly category: NoteCategory;
  readonly agentKeepOut: boolean;
  readonly body: string;
  readonly highlightColor?: HighlightColor;
  readonly parentNoteId?: string;
  readonly initialAnchor: Anchor;
  readonly anchor: Anchor;
  readonly processingState: ProcessingState;
  readonly attachmentState: AttachmentState;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archiveYear?: string;
  readonly resolution?: NoteResolution;
}

export interface NoteDraftRecord {
  readonly schemaVersion: 1;
  readonly draftId: string;
  readonly libraryId: string;
  readonly articleId: string;
  readonly targetNoteId?: string;
  readonly baseRevision?: number;
  readonly category: NoteCategory;
  readonly body: string;
  readonly draftRevision: number;
  readonly lastOperationId?: string;
  readonly updatedAt: string;
}

export interface FavoriteItemRecord {
  readonly articleId: string;
  readonly favoritedAt: string;
  readonly revision: number;
  readonly retired?: boolean;
}

export interface FavoritesRecord {
  readonly schemaVersion: 1;
  readonly libraryId: string;
  readonly revision: number;
  readonly items: readonly FavoriteItemRecord[];
}

export interface DeviceReadingPoint {
  readonly contentVersion: string;
  readonly textVersion: string;
  readonly blockIndex: number;
  readonly inBlockOffset: number;
  readonly viewportOffsetPx?: number;
  readonly actionSequence: number;
  readonly recordedAt: string;
}

export interface DeviceRecentEntry {
  readonly articleId: string;
  readonly displayedAt: string;
}

export interface DeviceArticleReadingRecord {
  readonly lastDisplayedAt: string;
  readonly continuePoint?: DeviceReadingPoint;
  readonly farthestPoint?: DeviceReadingPoint;
}

export interface DeviceReadingState {
  readonly schemaVersion: 1;
  readonly libraryId: string;
  readonly mode: "static" | "personal";
  readonly scopeId: string;
  readonly nextActionSequence: number;
  readonly recent: readonly DeviceRecentEntry[];
  readonly lastGroupVersions?: Readonly<Record<string, string>>;
  readonly articles: Readonly<Record<string, DeviceArticleReadingRecord>>;
}

export interface DeviceBindingRecord {
  readonly bindingId: string;
  readonly libraryId: string;
  readonly knowledgeRoot: string;
  readonly personalRoot?: string;
  readonly mode: "static" | "personal";
  readonly port: number;
  readonly updatedAt: string;
}

export interface BindingsRegistry {
  readonly schemaVersion: 1;
  readonly bindings: readonly DeviceBindingRecord[];
}

export interface LockFileRecord {
  readonly schemaVersion: 1;
  readonly lockKey: string;
  readonly libraryId: string;
  readonly noteId?: string;
  readonly pid: number;
  readonly acquiredAt: string;
  readonly leaseExpiresAt: string;
}

export type OperationStage =
  | "registered"
  | "preparing"
  | "replied"
  | "knowledge-committed"
  | "result-recorded"
  | "archived"
  | "snapshotted"
  | "parked";

export interface OperationJournalRecord {
  readonly schemaVersion: 1;
  readonly operationId: string;
  readonly libraryId: string;
  readonly targetId: string;
  readonly expectedRevision: number;
  readonly requestFingerprint: string;
  readonly stage: OperationStage;
  readonly batchId?: string;
  readonly resultRef?: string;
  readonly updatedAt: string;
}

export type SseLifecycleEvent =
  | {
      readonly type: "ready";
      readonly bindingId: string;
      readonly libraryId: string;
      readonly buildId: string;
      readonly scopeId: string;
    }
  | {
      readonly type: "build-ready";
      readonly bindingId: string;
      readonly libraryId: string;
      readonly buildId: string;
      readonly scopeId: string;
      readonly changedArticleIds: readonly string[];
    }
  | {
      readonly type: "build-error";
      readonly bindingId: string;
      readonly libraryId: string;
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly type: "binding-revoked";
      readonly bindingId: string;
      readonly libraryId: string;
      readonly reason: string;
    };
