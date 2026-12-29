import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  assertEntityId,
  type FavoriteItemRecord,
  type FavoritesRecord,
} from "../core/index.js";
import {
  atomicWriteJson,
  readJsonFile,
  type AtomicWriteHooks,
} from "./fs-atomic.js";
import { libraryLockKey, withLock } from "./locks.js";
import {
  computeRequestFingerprint,
  executeIdempotentOperation,
} from "./operations.js";
import { favoritesRecordSchema, type PutFavoriteRequest } from "./schemas.js";
import { RevisionConflictError } from "./drafts-service.js";

export interface FavoritesServiceOptions {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly personalRoot: string;
  readonly now?: () => number;
  readonly hooks?: AtomicWriteHooks;
}

export interface FavoriteStatusResponse {
  readonly libraryId: string;
  readonly articleId: string;
  readonly favorited: boolean;
  readonly revision: number;
  readonly item?: FavoriteItemRecord;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toFavoriteItem(input: {
  articleId: string;
  favoritedAt: string;
  revision: number;
  retired?: boolean | undefined;
}): FavoriteItemRecord {
  return {
    articleId: input.articleId,
    favoritedAt: input.favoritedAt,
    revision: input.revision,
    ...(input.retired !== undefined ? { retired: input.retired } : {}),
  };
}

/**
 * Manages explicit (non-toggling) favorites persisted in {personalRoot}/favorites.json.
 * Retired items keep their retired flag and never transfer to replacement articles.
 */
export class FavoritesService {
  private readonly groveHome: string;
  private readonly libraryId: string;
  private readonly favoritesPath: string;
  private readonly now: () => number;
  private readonly hooks: AtomicWriteHooks | undefined;

  constructor(options: FavoritesServiceOptions) {
    assertEntityId(options.libraryId, "libraryId");
    this.groveHome = options.groveHome;
    this.libraryId = options.libraryId;
    this.favoritesPath = join(options.personalRoot, "favorites.json");
    this.now = options.now ?? (() => Date.now());
    this.hooks = options.hooks;
  }

  private loadRecord(): FavoritesRecord {
    if (!existsSync(this.favoritesPath)) {
      return {
        schemaVersion: 1,
        libraryId: this.libraryId,
        revision: 0,
        items: [],
      };
    }
    const raw = readJsonFile(this.favoritesPath);
    const parsed = favoritesRecordSchema.safeParse(raw);
    if (!parsed.success || parsed.data.libraryId !== this.libraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        "Stored favorites.json is invalid or belongs to a different library",
        { field: "favorites" },
      );
    }
    return {
      schemaVersion: 1,
      libraryId: parsed.data.libraryId,
      revision: parsed.data.revision,
      items: parsed.data.items.map((item) => toFavoriteItem(item)),
    };
  }

  listFavorites(): FavoritesRecord {
    const record = this.loadRecord();
    const sorted = [...record.items].sort((a, b) => {
      const tCmp = Date.parse(b.favoritedAt) - Date.parse(a.favoritedAt);
      if (tCmp !== 0) return tCmp;
      return compareCodeUnits(a.articleId, b.articleId);
    });
    return {
      schemaVersion: 1,
      libraryId: record.libraryId,
      revision: record.revision,
      items: sorted,
    };
  }

  getFavorite(articleId: string): FavoriteStatusResponse {
    assertEntityId(articleId, "articleId");
    const record = this.loadRecord();
    const item = record.items.find((entry) => entry.articleId === articleId);
    return {
      libraryId: this.libraryId,
      articleId,
      favorited: item !== undefined,
      revision: record.revision,
      ...(item !== undefined ? { item } : {}),
    };
  }

  async putFavorite(
    articleId: string,
    input: PutFavoriteRequest,
  ): Promise<{
    readonly statusCode: number;
    readonly body: FavoriteStatusResponse;
  }> {
    assertEntityId(articleId, "articleId");
    assertEntityId(input.operationId, "operationId");

    const fingerprint = computeRequestFingerprint({
      action: "put-favorite",
      libraryId: this.libraryId,
      articleId,
      favorited: input.favorited,
      ...(input.expectedRevision !== undefined
        ? { expectedRevision: input.expectedRevision }
        : {}),
    });

    return withLock(
      {
        groveHome: this.groveHome,
        libraryId: this.libraryId,
        lockKey: libraryLockKey(this.libraryId, "favorites"),
      },
      async () => {
        const nowIso = new Date(this.now()).toISOString();
        const op = await executeIdempotentOperation<FavoriteStatusResponse>({
          groveHome: this.groveHome,
          libraryId: this.libraryId,
          operationId: input.operationId,
          targetId: articleId,
          expectedRevision: input.expectedRevision ?? 0,
          requestFingerprint: fingerprint,
          nowIso,
          ...(this.hooks !== undefined ? { hooks: this.hooks } : {}),
          execute: () => {
            const current = this.loadRecord();
            if (
              input.expectedRevision !== undefined &&
              current.revision !== input.expectedRevision
            ) {
              const existingItem = current.items.find(
                (i) => i.articleId === articleId,
              );
              throw new RevisionConflictError(
                "Favorites revision conflict",
                {
                  libraryId: this.libraryId,
                  articleId,
                  favorited: existingItem !== undefined,
                  revision: current.revision,
                  ...(existingItem !== undefined ? { item: existingItem } : {}),
                },
                "expectedRevision",
              );
            }

            const existingIdx = current.items.findIndex(
              (entry) => entry.articleId === articleId,
            );
            if (input.favorited) {
              if (existingIdx !== -1) {
                const existingItem = current.items[existingIdx]!;
                return {
                  statusCode: 200,
                  body: {
                    libraryId: this.libraryId,
                    articleId,
                    favorited: true,
                    revision: current.revision,
                    item: existingItem,
                  },
                };
              }
              const nextRev = current.revision + 1;
              const newItem: FavoriteItemRecord = {
                articleId,
                favoritedAt: nowIso,
                revision: nextRev,
              };
              const nextRecord: FavoritesRecord = {
                schemaVersion: 1,
                libraryId: this.libraryId,
                revision: nextRev,
                items: [...current.items, newItem],
              };
              atomicWriteJson(this.favoritesPath, nextRecord, this.hooks);
              return {
                statusCode: 200,
                body: {
                  libraryId: this.libraryId,
                  articleId,
                  favorited: true,
                  revision: nextRev,
                  item: newItem,
                },
              };
            }

            if (existingIdx === -1) {
              return {
                statusCode: 200,
                body: {
                  libraryId: this.libraryId,
                  articleId,
                  favorited: false,
                  revision: current.revision,
                },
              };
            }

            const nextRev = current.revision + 1;
            const nextItems = current.items.filter(
              (entry) => entry.articleId !== articleId,
            );
            const nextRecord: FavoritesRecord = {
              schemaVersion: 1,
              libraryId: this.libraryId,
              revision: nextRev,
              items: nextItems,
            };
            atomicWriteJson(this.favoritesPath, nextRecord, this.hooks);
            return {
              statusCode: 200,
              body: {
                libraryId: this.libraryId,
                articleId,
                favorited: false,
                revision: nextRev,
              },
            };
          },
        });
        return { statusCode: op.statusCode, body: op.body };
      },
    );
  }
}
