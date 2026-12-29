import type {
  DeviceArticleReadingRecord,
  DeviceReadingPoint,
  DeviceRecentEntry,
  FavoriteItemRecord,
} from "../core/index.js";
import type {
  HostFavoriteEntry,
  HostRecentEntry,
  ReaderHostBridge,
} from "./client.js";
import {
  PersonalApiError,
  createOperationId,
  createPersonalApiClient,
} from "./personal-api.js";
import { createPersonalUi } from "./personal-ui.js";
import type {
  ArticleReadingRecord,
  ReadingAnchorPoint,
} from "./reading-state.js";

export {
  captureDomSelectionAnchor,
  collectArticleCanonicalBlocks,
  computeUnifiedAnnotationSegments,
  domToCoordinateTree,
  renderArticleAnnotations,
  verifyAndResolveNoteAnchor,
} from "./personal-anchors.js";
export {
  PersonalApiError,
  createOperationId,
  createPersonalApiClient,
} from "./personal-api.js";

interface GroveHostWindow {
  __grovePersonalBooted?: boolean;
  __groveRegisterHostBridge?: (bridge: ReaderHostBridge) => void;
  __groveRefreshHostChrome?: () => void;
}

function toArticleReadingRecord(
  articleId: string,
  rec: DeviceArticleReadingRecord,
): ArticleReadingRecord | null {
  const cp = rec.continuePoint;
  if (!cp) return null;
  const fp = rec.farthestPoint ?? cp;
  const mapPoint = (p: DeviceReadingPoint): ReadingAnchorPoint => ({
    articleId,
    contentVersion: p.contentVersion,
    textVersion: p.textVersion,
    blockId: `blk-${String(p.blockIndex)}`,
    blockKind: "paragraph",
    headingPath: [],
    headingAnchor: null,
    codePointOffset: p.inBlockOffset,
    viewportOffsetPx: p.viewportOffsetPx ?? 0,
    selectedSnippet: "",
    prefixContext: "",
    suffixContext: "",
    blockOrder: p.blockIndex,
    totalBlocks: Math.max(1, p.blockIndex + 1, fp.blockIndex + 1),
    actionSequence: p.actionSequence,
    updatedAt: p.recordedAt,
  });
  return {
    articleId,
    contentVersion: cp.contentVersion,
    lastActivePoint: mapPoint(cp),
    farthestActivePoint: mapPoint(fp),
    updatedAt: cp.recordedAt || rec.lastDisplayedAt,
  };
}

/**
 * Boots the Personal Mode client module strictly in Personal Mode pages served
 * by the local loopback service. Never imported by static build paths.
 */
export async function bootPersonalReader(): Promise<void> {
  const w = window as unknown as GroveHostWindow;
  if (w.__grovePersonalBooted) return;
  w.__grovePersonalBooted = true;

  const root = document.documentElement;
  const libraryId = root.getAttribute("data-grove-library-id") ?? "default";
  const scopeId = root.getAttribute("data-grove-scope-id") ?? "full";
  const basePath = root.getAttribute("data-grove-base-path") ?? "";

  let ready = false;
  let revoked = false;
  let favoritesError: string | null = null;
  let recentError: string | null = null;
  let favoritesRevision = 0;
  let favoritesMap = new Map<string, FavoriteItemRecord>();
  let recentItems: DeviceRecentEntry[] = [];
  let readingRecords: Record<string, ArticleReadingRecord> = {};
  let lastGroupVersions: Record<string, string> = {};
  let nextActionSeq = 1;

  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingReadingPoint: {
    readonly articleId: string;
    readonly point: DeviceReadingPoint;
  } | null = null;

  let apiRef: ReturnType<typeof createPersonalApiClient> | null = null;
  const api = createPersonalApiClient({
    libraryId,
    basePath,
    onRevoked: (reason) => {
      revoked = true;
      ready = false;
      favoritesMap.clear();
      recentItems = [];
      readingRecords = {};
      lastGroupVersions = {};
      favoritesError = "Binding changed — reload to connect.";
      recentError = "Binding changed — reload to connect.";
      ui.onRevoked(reason);
      w.__groveRefreshHostChrome?.();
    },
  });
  apiRef = api;

  const ui = createPersonalUi({ libraryId, scopeId, basePath, api });

  const flushPendingReading = (): void => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!pendingReadingPoint || revoked || !apiRef?.getSession()) return;
    const payload = pendingReadingPoint;
    pendingReadingPoint = null;
    void apiRef
      .putReading(payload.articleId, {
        eventKind: "active-reading",
        point: payload.point,
        operationId: createOperationId("op"),
      })
      .then((res) => {
        if (res.nextActionSequence > nextActionSeq) {
          nextActionSeq = res.nextActionSequence;
        }
        if (res.record) {
          const converted = toArticleReadingRecord(
            payload.articleId,
            res.record,
          );
          if (converted) {
            readingRecords[payload.articleId] = converted;
          }
        }
      })
      .catch((err) => {
        if (err instanceof PersonalApiError && err.code === "BINDING_REVOKED") {
          return;
        }
        // Do NOT silently fall back to static localStorage on service outage.
        ui.showToast("Could not save reading position to local service.", {
          isError: true,
        });
      });
  };

  const bridge: ReaderHostBridge = {
    isFavorite: (articleId) => favoritesMap.has(articleId),
    async toggleFavorite(articleId, nextSaved) {
      if (revoked || !ready) {
        ui.showToast("Personal service unavailable — favorite not changed.", {
          isError: true,
        });
        return;
      }
      try {
        const res = await api.putFavorite(articleId, {
          favorited: nextSaved,
          operationId: createOperationId("op"),
          expectedRevision: favoritesRevision,
        });
        favoritesRevision = res.revision;
        if (res.favorited && res.item) {
          favoritesMap.set(articleId, res.item);
        } else {
          favoritesMap.delete(articleId);
        }
        favoritesError = null;
        w.__groveRefreshHostChrome?.();
      } catch (err) {
        if (
          err instanceof PersonalApiError &&
          err.code === "REVISION_CONFLICT"
        ) {
          const fresh = await api.listFavorites().catch(() => null);
          if (fresh) {
            favoritesRevision = fresh.revision;
            favoritesMap = new Map(fresh.items.map((i) => [i.articleId, i]));
            w.__groveRefreshHostChrome?.();
          }
        }
        ui.showToast(
          err instanceof PersonalApiError
            ? `Favorite update failed: ${err.message}`
            : "Favorite update failed — local state not modified.",
          { isError: true },
        );
      }
    },
    readFavorites(): readonly HostFavoriteEntry[] {
      return [...favoritesMap.values()].map((item) => ({
        articleId: item.articleId,
        savedAt: item.favoritedAt,
        ...(item.retired !== undefined ? { retired: item.retired } : {}),
      }));
    },
    readRecent(): readonly HostRecentEntry[] {
      return recentItems.map((r) => ({
        articleId: r.articleId,
        displayedAt: r.displayedAt,
      }));
    },
    readReadingRecords: () => readingRecords,
    readLastGroupVersions: () => lastGroupVersions,
    recordForegroundDisplay(articleId, displayedAt, groupId) {
      if (revoked || !ready) return;
      void api
        .putReading(articleId, {
          eventKind: "foreground-display",
          displayedAt,
          ...(groupId ? { groupKey: groupId, groupVersion: articleId } : {}),
        })
        .then((res) => {
          recentItems = [
            { articleId, displayedAt },
            ...recentItems.filter((r) => r.articleId !== articleId),
          ].slice(0, 100);
          if (groupId) {
            lastGroupVersions[groupId] = articleId;
          }
          if (res.nextActionSequence > nextActionSeq) {
            nextActionSeq = res.nextActionSequence;
          }
          recentError = null;
        })
        .catch(() => {
          // Never write personal recent history into static localStorage.
        });
    },
    recordActiveReadingPoint(point) {
      if (revoked || !ready) return;
      const seq = Math.max(nextActionSeq, point.actionSequence);
      nextActionSeq = seq + 1;
      const wirePoint: DeviceReadingPoint = {
        contentVersion: point.contentVersion,
        textVersion: point.textVersion,
        blockIndex: point.blockOrder,
        inBlockOffset: point.codePointOffset,
        viewportOffsetPx: point.viewportOffsetPx,
        actionSequence: seq,
        recordedAt: point.updatedAt,
      };
      // Update in-memory cache immediately so same-session Home/Overview stay responsive.
      const prev = readingRecords[point.articleId];
      const nextLast: ReadingAnchorPoint = { ...point, actionSequence: seq };
      const nextFar =
        prev &&
        prev.contentVersion === point.contentVersion &&
        (prev.farthestActivePoint.blockOrder > point.blockOrder ||
          (prev.farthestActivePoint.blockOrder === point.blockOrder &&
            prev.farthestActivePoint.codePointOffset >= point.codePointOffset))
          ? prev.farthestActivePoint
          : nextLast;
      readingRecords[point.articleId] = {
        articleId: point.articleId,
        contentVersion: point.contentVersion,
        lastActivePoint: nextLast,
        farthestActivePoint: nextFar,
        updatedAt: point.updatedAt,
      };
      pendingReadingPoint = { articleId: point.articleId, point: wirePoint };
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flushPendingReading, 400);
    },
    onRouteChanged(meta) {
      if (!ready || revoked) return;
      void ui.onRouteChanged(meta);
    },
    onBeforeSwap() {
      flushPendingReading();
      ui.onBeforeSwap();
    },
    onEscape: () => ui.onEscape(),
    hasBlockingOverlay: () => ui.hasBlockingOverlay(),
    captureExtraSnapshot: () => ui.captureFilterSnapshot(),
    restoreExtraSnapshot: (extra) => ui.restoreFilterSnapshot(extra),
    isReady: () => ready && !revoked,
    getListUnavailableMessage(listKind) {
      if (revoked) return "Binding changed — reload to connect.";
      if (!ready) return "Connecting to local personal service…";
      if (listKind === "favorites") return favoritesError;
      return recentError;
    },
  };

  window.addEventListener("pagehide", flushPendingReading);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushPendingReading();
  });

  // Register immediately so ordering relative to bootStaticReader() never matters.
  const register = (): void => {
    w.__groveRegisterHostBridge?.(bridge);
  };
  if (typeof w.__groveRegisterHostBridge === "function") {
    register();
  } else {
    document.addEventListener("DOMContentLoaded", register, { once: true });
    setTimeout(register, 0);
  }

  try {
    await api.fetchSession();
    const [favRes, readingRes] = await Promise.all([
      api.listFavorites().catch((err) => {
        favoritesError =
          err instanceof PersonalApiError
            ? `Favorites unavailable: ${err.message}`
            : "Favorites unavailable (local service error).";
        return null;
      }),
      api.getAllReading().catch((err) => {
        recentError =
          err instanceof PersonalApiError
            ? `Recent unavailable: ${err.message}`
            : "Recent history unavailable (local service error).";
        return null;
      }),
    ]);

    if (favRes) {
      favoritesRevision = favRes.revision;
      favoritesMap = new Map(favRes.items.map((i) => [i.articleId, i]));
      favoritesError = null;
    }
    if (readingRes) {
      nextActionSeq = Math.max(nextActionSeq, readingRes.nextActionSequence);
      recentItems = [...readingRes.recent];
      lastGroupVersions = { ...(readingRes.lastGroupVersions ?? {}) };
      const convertedMap: Record<string, ArticleReadingRecord> = {};
      for (const [artId, rec] of Object.entries(readingRes.articles)) {
        const conv = toArticleReadingRecord(artId, rec);
        if (conv) convertedMap[artId] = conv;
      }
      readingRecords = convertedMap;
      recentError = null;
    }

    ready = true;
    w.__groveRefreshHostChrome?.();

    const mainEl = document.getElementById("grove-main");
    await ui.onRouteChanged({
      routeKind: mainEl?.getAttribute("data-grove-route-kind") ?? "home",
      articleId: mainEl?.getAttribute("data-grove-article-id") ?? null,
      contentVersion:
        mainEl?.getAttribute("data-grove-content-version") ?? null,
      pathname: window.location.pathname,
      hash: window.location.hash,
    });

    api.connectEvents({
      onBuildReady: (ev) => {
        ui.onBuildUpdated(ev.changedArticleIds);
      },
      onBuildError: (ev) => {
        ui.onBuildError(ev.message);
      },
      onBindingRevoked: (ev) => {
        ui.onRevoked(ev.reason);
      },
    });
  } catch (err) {
    favoritesError =
      err instanceof PersonalApiError
        ? `Personal service unavailable: ${err.message}`
        : "Personal service unavailable.";
    recentError = favoritesError;
    w.__groveRefreshHostChrome?.();
    ui.showToast(favoritesError, { isError: true });
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  void bootPersonalReader();
}
