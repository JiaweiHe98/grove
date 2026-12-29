import { createMemoryStorage, type KeyValueStorage } from "./storage.js";

export interface SearchOverlaySnapshot {
  readonly open: boolean;
  readonly query: string;
  readonly mode: "default" | "title-only";
  readonly filters: {
    readonly tags: readonly string[];
    readonly directories: readonly string[];
    readonly languages: readonly string[];
  };
  readonly filtersExpanded: boolean;
  readonly selectedIndex: number;
  readonly resultsScrollTop: number;
}

export interface VisitSnapshot {
  readonly visitId: string;
  readonly route: string;
  readonly scrollTop: number;
  readonly anchorBlockId: string | null;
  readonly anchorViewportOffsetPx: number;
  readonly sidebarScrollTop: number;
  readonly expandedCategories: readonly string[];
  readonly focusMode: boolean;
  readonly sidebarCollapsed: boolean;
  readonly activeElementId: string | null;
  readonly savedAt: string;
  readonly searchState?: SearchOverlaySnapshot | null;
  readonly extraState?: Readonly<Record<string, unknown>> | null;
}

export interface VisitSnapshotStore {
  get(visitId: string): VisitSnapshot | null;
  set(snapshot: VisitSnapshot): void;
  clear(): void;
}

const MAX_VISIT_SNAPSHOTS = 100;

function safeSessionStorage(): KeyValueStorage {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const k = "__grove_session_probe__";
      window.sessionStorage.setItem(k, "1");
      window.sessionStorage.removeItem(k);
      return window.sessionStorage;
    }
  } catch {
    // Fall back to in-memory storage when sessionStorage is restricted.
  }
  return createMemoryStorage();
}

/**
 * Per-visit browser history snapshot store partitioned by `(libraryId, scopeId)`.
 * Keeps independent scroll, anchor, tree expansion, sidebar scroll, focus mode,
 * and focus trigger snapshots even when the same article is visited multiple times.
 */
export function createVisitSnapshotStore(
  partition: { readonly libraryId: string; readonly scopeId: string },
  injectedStorage?: KeyValueStorage,
): VisitSnapshotStore {
  const storageKey = `grove:visits:${partition.libraryId}:${partition.scopeId}`;
  const storage = injectedStorage ?? safeSessionStorage();

  const readMap = (): Record<string, VisitSnapshot> => {
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        return {};
      }
      return parsed as Record<string, VisitSnapshot>;
    } catch {
      return {};
    }
  };

  const writeMap = (map: Record<string, VisitSnapshot>): void => {
    const entries = Object.values(map).sort((a, b) =>
      a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0,
    );
    const trimmed: Record<string, VisitSnapshot> = {};
    for (const snap of entries.slice(0, MAX_VISIT_SNAPSHOTS)) {
      trimmed[snap.visitId] = snap;
    }
    try {
      storage.setItem(storageKey, JSON.stringify(trimmed));
    } catch {
      // Ignore quota failures gracefully without breaking navigation.
    }
  };

  return {
    get: (visitId) => readMap()[visitId] ?? null,
    set: (snapshot) => {
      const map = readMap();
      map[snapshot.visitId] = snapshot;
      writeMap(map);
    },
    clear: () => {
      try {
        storage.removeItem(storageKey);
      } catch {
        // Ignore removal errors.
      }
    },
  };
}
