import { existsSync } from "node:fs";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  type DeviceArticleReadingRecord,
  type DeviceReadingPoint,
  type DeviceReadingState,
  type DeviceRecentEntry,
} from "../core/index.js";
import {
  atomicWriteJson,
  readJsonFile,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import { getLibraryReadingStatePath } from "./home.js";
import { libraryLockKey, withLock } from "./locks.js";
import { readingStateSchema, type PutReadingRequest } from "./schemas.js";

const RECENT_CAP = 100;

export interface ReadingServiceOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly mode: "static" | "personal";
  readonly scopeId: string;
  readonly now?: () => number;
  readonly hooks?: AtomicWriteHooks;
}

export interface ReadingArticleResponse {
  readonly libraryId: string;
  readonly articleId: string;
  readonly found: boolean;
  readonly nextActionSequence: number;
  readonly accepted?: boolean;
  readonly ignoredReason?: "background-preload" | "programmatic-position";
  readonly record?: DeviceArticleReadingRecord;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toReadingPoint(input: {
  contentVersion: string;
  textVersion: string;
  blockIndex: number;
  inBlockOffset: number;
  viewportOffsetPx?: number | undefined;
  actionSequence: number;
  recordedAt: string;
}): DeviceReadingPoint {
  return {
    contentVersion: input.contentVersion,
    textVersion: input.textVersion,
    blockIndex: input.blockIndex,
    inBlockOffset: input.inBlockOffset,
    ...(input.viewportOffsetPx !== undefined
      ? { viewportOffsetPx: input.viewportOffsetPx }
      : {}),
    actionSequence: input.actionSequence,
    recordedAt: input.recordedAt,
  };
}

function toArticleRecord(input: {
  lastDisplayedAt: string;
  continuePoint?: Parameters<typeof toReadingPoint>[0] | undefined;
  farthestPoint?: Parameters<typeof toReadingPoint>[0] | undefined;
}): DeviceArticleReadingRecord {
  return {
    lastDisplayedAt: input.lastDisplayedAt,
    ...(input.continuePoint !== undefined
      ? { continuePoint: toReadingPoint(input.continuePoint) }
      : {}),
    ...(input.farthestPoint !== undefined
      ? { farthestPoint: toReadingPoint(input.farthestPoint) }
      : {}),
  };
}

function compareSameVersionPosition(
  a: DeviceReadingPoint,
  b: DeviceReadingPoint,
): number {
  if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex;
  if (a.inBlockOffset !== b.inBlockOffset) {
    return a.inBlockOffset - b.inBlockOffset;
  }
  return (a.viewportOffsetPx ?? 0) - (b.viewportOffsetPx ?? 0);
}

/**
 * Device-local reading state strictly under $GROVE_HOME/libraries/{libraryId}/reading-state.json.
 * Enforces D08/D09/D34: ignores background preloads and programmatic positioning,
 * caps recent at 100 deduplicated entries while preserving reading points, and merges
 * active reading points by actionSequence independently of arrival order.
 */
export class ReadingService {
  private readonly groveHome: string;
  private readonly libraryId: string;
  private readonly mode: "static" | "personal";
  private readonly scopeId: string;
  private readonly statePath: string;
  private readonly now: () => number;
  private readonly hooks: AtomicWriteHooks | undefined;

  constructor(options: ReadingServiceOptions) {
    assertEntityId(options.libraryId, "libraryId");
    assertEntityId(options.scopeId, "scopeId");
    this.groveHome = options.groveHome;
    this.libraryId = options.libraryId;
    this.mode = options.mode;
    this.scopeId = options.scopeId;
    this.statePath = getLibraryReadingStatePath(
      options.groveHome,
      options.libraryId,
    );
    this.now = options.now ?? (() => Date.now());
    this.hooks = options.hooks;
  }

  private emptyState(): DeviceReadingState {
    return {
      schemaVersion: 1,
      libraryId: this.libraryId,
      mode: this.mode,
      scopeId: this.scopeId,
      nextActionSequence: 1,
      recent: [],
      articles: {},
    };
  }

  private loadState(): DeviceReadingState {
    if (!existsSync(this.statePath)) {
      return this.emptyState();
    }
    const raw = readJsonFile(this.statePath);
    const parsed = readingStateSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Stored reading-state.json is invalid or mismatched",
        { field: "readingState" },
      );
    }
    const articles: Record<string, DeviceArticleReadingRecord> = {};
    for (const [id, rec] of Object.entries(parsed.data.articles)) {
      articles[id] = toArticleRecord(rec);
    }
    return {
      schemaVersion: 1,
      libraryId: parsed.data.libraryId,
      mode: parsed.data.mode,
      scopeId: parsed.data.scopeId,
      nextActionSequence: parsed.data.nextActionSequence,
      recent: parsed.data.recent.map((r) => ({
        articleId: r.articleId,
        displayedAt: r.displayedAt,
      })),
      ...(parsed.data.lastGroupVersions !== undefined
        ? { lastGroupVersions: { ...parsed.data.lastGroupVersions } }
        : {}),
      articles,
    };
  }

  getReading(articleId: string): ReadingArticleResponse {
    assertEntityId(articleId, "articleId");
    const state = this.loadState();
    const record = state.articles[articleId];
    return {
      libraryId: this.libraryId,
      articleId,
      found: record !== undefined,
      nextActionSequence: state.nextActionSequence,
      ...(record !== undefined ? { record } : {}),
    };
  }

  getRecent(limit = RECENT_CAP): {
    readonly libraryId: string;
    readonly items: readonly DeviceRecentEntry[];
    readonly nextActionSequence: number;
  } {
    const clamped = Math.max(1, Math.min(RECENT_CAP, limit));
    const state = this.loadState();
    return {
      libraryId: this.libraryId,
      items: state.recent.slice(0, clamped),
      nextActionSequence: state.nextActionSequence,
    };
  }

  getLastGroupVersions(): Readonly<Record<string, string>> {
    const state = this.loadState();
    return state.lastGroupVersions ?? {};
  }

  getAllState(): DeviceReadingState {
    return this.loadState();
  }

  async putReading(
    articleId: string,
    input: PutReadingRequest,
  ): Promise<ReadingArticleResponse> {
    assertEntityId(articleId, "articleId");

    if (
      input.eventKind === "background-preload" ||
      input.eventKind === "programmatic-position"
    ) {
      const current = this.getReading(articleId);
      return {
        ...current,
        accepted: false,
        ignoredReason: input.eventKind,
      };
    }

    if (input.eventKind === "active-reading" && input.point === undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_NOTE,
        "active-reading events require a reading point",
        { field: "point" },
      );
    }

    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "reading"),
      },
      () => {
        const state = this.loadState();
        const nowIso = new Date(this.now()).toISOString();
        const articles: Record<string, DeviceArticleReadingRecord> = {
          ...state.articles,
        };
        const existing = articles[articleId];
        let recent = [...state.recent];
        let nextActionSequence = state.nextActionSequence;
        let lastGroupVersions = state.lastGroupVersions
          ? { ...state.lastGroupVersions }
          : undefined;

        if (input.eventKind === "foreground-display") {
          const displayedAt = input.displayedAt ?? nowIso;
          const prevDisplayMs = existing
            ? Date.parse(existing.lastDisplayedAt)
            : Number.NEGATIVE_INFINITY;
          const nextDisplayMs = Date.parse(displayedAt);
          const effectiveDisplayedAt =
            nextDisplayMs >= prevDisplayMs
              ? displayedAt
              : existing!.lastDisplayedAt;

          articles[articleId] = toArticleRecord({
            lastDisplayedAt: effectiveDisplayedAt,
            continuePoint: existing?.continuePoint,
            farthestPoint: existing?.farthestPoint,
          });

          const prevRecent = recent.find((r) => r.articleId === articleId);
          const chosenRecentAt =
            prevRecent && Date.parse(prevRecent.displayedAt) > nextDisplayMs
              ? prevRecent.displayedAt
              : displayedAt;
          recent = recent.filter((r) => r.articleId !== articleId);
          recent.push({ articleId, displayedAt: chosenRecentAt });
          recent.sort((a, b) => {
            const tCmp = Date.parse(b.displayedAt) - Date.parse(a.displayedAt);
            if (tCmp !== 0) return tCmp;
            return compareCodeUnits(a.articleId, b.articleId);
          });
          if (recent.length > RECENT_CAP) {
            recent = recent.slice(0, RECENT_CAP);
          }

          if (
            input.groupKey !== undefined &&
            input.groupVersion !== undefined &&
            nextDisplayMs >= prevDisplayMs
          ) {
            lastGroupVersions = {
              ...(lastGroupVersions ?? {}),
              [input.groupKey]: input.groupVersion,
            };
          }
        } else {
          // active-reading: merge continuePoint and farthestPoint by actionSequence.
          const point = toReadingPoint(input.point!);
          let continuePoint = existing?.continuePoint;
          let farthestPoint = existing?.farthestPoint;

          if (
            continuePoint === undefined ||
            point.actionSequence > continuePoint.actionSequence
          ) {
            continuePoint = point;
          }

          if (farthestPoint === undefined) {
            farthestPoint = point;
          } else if (
            farthestPoint.contentVersion === point.contentVersion &&
            farthestPoint.textVersion === point.textVersion
          ) {
            // Same version: an earlier sequence arriving late can still extend farthestPoint.
            if (compareSameVersionPosition(point, farthestPoint) > 0) {
              farthestPoint = point;
            }
          } else if (point.actionSequence > farthestPoint.actionSequence) {
            // Cross-version points cannot be ordered by raw blockIndex; prefer strictly newer actionSequence.
            farthestPoint = point;
          }

          nextActionSequence = Math.max(
            nextActionSequence,
            point.actionSequence + 1,
          );
          articles[articleId] = toArticleRecord({
            lastDisplayedAt: existing?.lastDisplayedAt ?? point.recordedAt,
            continuePoint,
            farthestPoint,
          });
        }

        const nextState: DeviceReadingState = {
          schemaVersion: 1,
          libraryId: this.libraryId,
          mode: this.mode,
          scopeId: this.scopeId,
          nextActionSequence,
          recent,
          ...(lastGroupVersions !== undefined ? { lastGroupVersions } : {}),
          articles,
        };
        const checked = readingStateSchema.safeParse(nextState);
        if (!checked.success) {
          throw new GroveError(
            GROVE_ERROR_CODES.PERSISTENCE_ERROR,
            "Updated reading state failed schema validation",
            { field: "readingState" },
          );
        }
        atomicWriteJson(this.statePath, nextState, this.hooks);

        return {
          libraryId: this.libraryId,
          articleId,
          found: true,
          accepted: true,
          nextActionSequence,
          record: articles[articleId]!,
        };
      },
    );
  }
}
