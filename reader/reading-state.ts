import {
  TEXT_VERSION,
  relocateSelectionAnchor,
  type Anchor,
  type BlockKind,
  type CanonicalBlock,
} from "../core/index.js";
import type { ScopedStaticStore } from "./storage.js";

export interface ReadingAnchorPoint {
  readonly articleId: string;
  readonly contentVersion: string;
  readonly textVersion: string;
  readonly blockId: string;
  readonly blockKind: BlockKind;
  readonly headingPath: readonly string[];
  readonly headingAnchor: string | null;
  readonly codePointOffset: number;
  readonly viewportOffsetPx: number;
  readonly selectedSnippet: string;
  readonly prefixContext: string;
  readonly suffixContext: string;
  readonly blockOrder: number;
  readonly totalBlocks: number;
  readonly actionSequence: number;
  readonly updatedAt: string;
}

export interface ArticleReadingRecord {
  readonly articleId: string;
  readonly contentVersion: string;
  readonly lastActivePoint: ReadingAnchorPoint;
  readonly farthestActivePoint: ReadingAnchorPoint;
  readonly updatedAt: string;
}

export type RelocationOutcome =
  | {
      readonly status: "exact";
      readonly blockId: string;
      readonly headingAnchor: string | null;
      readonly viewportOffsetPx: number;
      readonly notice: null;
    }
  | {
      readonly status: "remapped";
      readonly blockId: string;
      readonly headingAnchor: string | null;
      readonly viewportOffsetPx: number;
      readonly notice: string;
    }
  | {
      readonly status: "needs-relocation";
      readonly blockId: null;
      readonly headingAnchor: null;
      readonly viewportOffsetPx: 0;
      readonly notice: string;
    };

function isFurtherInDocument(
  candidate: ReadingAnchorPoint,
  current: ReadingAnchorPoint,
): boolean {
  if (candidate.blockOrder !== current.blockOrder) {
    return candidate.blockOrder > current.blockOrder;
  }
  if (candidate.codePointOffset !== current.codePointOffset) {
    return candidate.codePointOffset > current.codePointOffset;
  }
  return candidate.viewportOffsetPx < current.viewportOffsetPx;
}

/**
 * Merges an incoming active reading event into the existing record using
 * monotonic `actionSequence` ordering (docs/09, docs/10):
 * - A newer `actionSequence` updates `lastActivePoint` even when backtracking (D09).
 * - An older out-of-order `actionSequence` NEVER overwrites `lastActivePoint`.
 * - `farthestActivePoint` preserves the maximum document-order position for
 *   the same `contentVersion` across all valid same-session events.
 */
export function mergeActiveReadingEvent(
  existing: ArticleReadingRecord | null,
  incoming: ReadingAnchorPoint,
): ArticleReadingRecord {
  if (!existing) {
    return {
      articleId: incoming.articleId,
      contentVersion: incoming.contentVersion,
      lastActivePoint: incoming,
      farthestActivePoint: incoming,
      updatedAt: incoming.updatedAt,
    };
  }

  // If the article content version changed, reset comparison baseline to incoming
  // while keeping callers responsible for relocating old records prior to display.
  if (existing.contentVersion !== incoming.contentVersion) {
    if (incoming.actionSequence < existing.lastActivePoint.actionSequence) {
      return existing;
    }
    return {
      articleId: incoming.articleId,
      contentVersion: incoming.contentVersion,
      lastActivePoint: incoming,
      farthestActivePoint: incoming,
      updatedAt: incoming.updatedAt,
    };
  }

  const lastActivePoint =
    incoming.actionSequence >= existing.lastActivePoint.actionSequence
      ? incoming
      : existing.lastActivePoint;

  const farthestActivePoint = isFurtherInDocument(
    incoming,
    existing.farthestActivePoint,
  )
    ? incoming
    : existing.farthestActivePoint;

  return {
    articleId: incoming.articleId,
    contentVersion: incoming.contentVersion,
    lastActivePoint,
    farthestActivePoint,
    updatedAt: lastActivePoint.updatedAt,
  };
}

/**
 * Computes an honest document-order progress ratio (0..100) from block position.
 * Returns null if totalBlocks is unavailable rather than inventing a percentage.
 */
export function computeDocumentProgressPercent(
  point: ReadingAnchorPoint,
): number | null {
  if (point.totalBlocks <= 0) return null;
  if (point.totalBlocks === 1) return 100;
  const clamped = Math.max(
    0,
    Math.min(point.blockOrder, point.totalBlocks - 1),
  );
  return Math.round((clamped / (point.totalBlocks - 1)) * 100);
}

/**
 * Relocates a stored active reading point after article edits (D10).
 * - Exact `contentVersion` match returns the saved block ID directly.
 * - Different `contentVersion` invokes `core`'s `relocateSelectionAnchor`.
 *   Unique contextual matches remap to the shifted section (e.g. 80% -> 40%).
 *   Missing or ambiguous matches return `needs-relocation` without forcing an
 *   outdated percentage.
 */
export function relocateReadingPoint(
  point: ReadingAnchorPoint,
  currentBlocks: readonly CanonicalBlock[],
  currentContentVersion: string,
  headingAnchorByBlockId?: ReadonlyMap<string, string>,
): RelocationOutcome {
  if (
    point.contentVersion === currentContentVersion &&
    currentBlocks.some((b) => b.blockId === point.blockId)
  ) {
    return {
      status: "exact",
      blockId: point.blockId,
      headingAnchor: point.headingAnchor,
      viewportOffsetPx: point.viewportOffsetPx,
      notice: null,
    };
  }

  if (point.textVersion !== TEXT_VERSION || !point.selectedSnippet) {
    return {
      status: "needs-relocation",
      blockId: null,
      headingAnchor: null,
      viewportOffsetPx: 0,
      notice:
        "Article content changed and your saved reading point needs relocation. Opened at the top.",
    };
  }

  const anchor: Anchor = {
    scope: "selection",
    contentVersion: point.contentVersion,
    textVersion: point.textVersion,
    startBlockId: point.blockId,
    endBlockId: point.blockId,
    startOffset: point.codePointOffset,
    endOffset: point.codePointOffset + [...point.selectedSnippet].length,
    selectedText: point.selectedSnippet,
    prefixContext: point.prefixContext,
    suffixContext: point.suffixContext,
    ...(point.headingPath.length > 0 ? { headingPath: point.headingPath } : {}),
  };

  const result = relocateSelectionAnchor(
    anchor,
    currentContentVersion,
    currentBlocks,
  );
  if (
    result.attachmentState === "Attached" &&
    result.anchor.startBlockId !== undefined
  ) {
    const newBlockId = result.anchor.startBlockId;
    return {
      status: "remapped",
      blockId: newBlockId,
      headingAnchor:
        headingAnchorByBlockId?.get(newBlockId) ?? point.headingAnchor,
      viewportOffsetPx: point.viewportOffsetPx,
      notice:
        "This article was updated since your last visit. Resumed near your relocated reading point.",
    };
  }

  return {
    status: "needs-relocation",
    blockId: null,
    headingAnchor: null,
    viewportOffsetPx: 0,
    notice:
      "Your previous reading passage could not be located uniquely after edits (needs relocation). Opened at the top.",
  };
}

export function readAllReadingRecords(
  store: ScopedStaticStore,
): Record<string, ArticleReadingRecord> {
  const raw = store.readRaw("readingStates");
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    return parsed as Record<string, ArticleReadingRecord>;
  } catch {
    return {};
  }
}

export function saveActiveReadingPoint(
  store: ScopedStaticStore,
  incoming: ReadingAnchorPoint,
): ArticleReadingRecord {
  const all = readAllReadingRecords(store);
  const existing = all[incoming.articleId] ?? null;
  const merged = mergeActiveReadingEvent(existing, incoming);
  all[incoming.articleId] = merged;
  store.writeRaw("readingStates", JSON.stringify(all));
  return merged;
}
