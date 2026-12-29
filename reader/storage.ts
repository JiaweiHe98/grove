/**
 * Browser-safe scoped storage adapter for Static Mode.
 * Partitions all state by `(libraryId, mode: "static", scopeId)` and switches
 * transparently to an in-memory session store when `localStorage` is restricted.
 */

export interface ViewPreferences {
  readonly theme: "light" | "dark";
  readonly sidebarCollapsed: boolean;
  readonly readingSizePx: number;
  readonly readingLeading: number;
  readonly readingWidthPx: number;
}

export interface ScopedFavoriteEntry {
  readonly articleId: string;
  readonly savedAt: string;
}

export interface ScopedRecentEntry {
  readonly articleId: string;
  readonly displayedAt: string;
  readonly sequence: number;
}

export interface StaticStorePartition {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly mode: "static";
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const MAX_RECENT_ENTRIES = 100;

export const DEFAULT_VIEW_PREFERENCES: ViewPreferences = {
  theme: "light",
  sidebarCollapsed: false,
  readingSizePx: 18,
  readingLeading: 1.75,
  readingWidthPx: 680,
};

export function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

export function partitionPrefix(partition: StaticStorePartition): string {
  return `grove:${partition.mode}:${partition.libraryId}:${partition.scopeId}:`;
}

export interface ScopedStaticStore {
  readonly partition: StaticStorePartition;
  readonly isSessionFallback: boolean;
  readPrefs(): ViewPreferences;
  writePrefs(next: ViewPreferences): void;
  readFavorites(): ScopedFavoriteEntry[];
  isFavorite(articleId: string): boolean;
  setFavorite(articleId: string, saved: boolean, nowIso: string): void;
  readRecent(): ScopedRecentEntry[];
  recordForegroundDisplay(
    articleId: string,
    nowIso: string,
  ): ScopedRecentEntry[];
  readLastGroupVersions(): Record<string, string>;
  setLastGroupVersion(groupId: string, articleId: string): void;
  readReadLater(): string[];
  writeReadLater(articleIds: readonly string[]): void;
  readRaw(suffix: string): string | null;
  writeRaw(suffix: string, value: string): void;
  nextActionSequence(): number;
}

function safeProbeLocalStorage(prefix: string): {
  readonly storage: KeyValueStorage;
  readonly isSessionFallback: boolean;
} {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { storage: createMemoryStorage(), isSessionFallback: true };
    }
    const ls = window.localStorage;
    const probeKey = `${prefix}__probe__`;
    ls.setItem(probeKey, "1");
    ls.removeItem(probeKey);
    return { storage: ls, isSessionFallback: false };
  } catch {
    return { storage: createMemoryStorage(), isSessionFallback: true };
  }
}

function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function createScopedStaticStore(
  partition: StaticStorePartition,
  injectedStorage?: KeyValueStorage,
): ScopedStaticStore {
  const prefix = partitionPrefix(partition);
  const resolved = injectedStorage
    ? { storage: injectedStorage, isSessionFallback: false }
    : safeProbeLocalStorage(prefix);

  let storage: KeyValueStorage = resolved.storage;
  let isSessionFallback = resolved.isSessionFallback;
  let inMemoryFallback: KeyValueStorage | null = isSessionFallback
    ? storage
    : null;

  const key = (suffix: string): string => `${prefix}${suffix}`;

  const readRaw = (suffix: string): string | null => {
    try {
      return storage.getItem(key(suffix));
    } catch {
      if (!inMemoryFallback) {
        inMemoryFallback = createMemoryStorage();
        storage = inMemoryFallback;
        isSessionFallback = true;
      }
      return storage.getItem(key(suffix));
    }
  };

  const writeRaw = (suffix: string, value: string): void => {
    try {
      storage.setItem(key(suffix), value);
    } catch {
      if (!inMemoryFallback) {
        inMemoryFallback = createMemoryStorage();
        storage = inMemoryFallback;
        isSessionFallback = true;
      }
      storage.setItem(key(suffix), value);
    }
  };

  const readPrefs = (): ViewPreferences => {
    const parsed = parseJsonSafe<Partial<ViewPreferences>>(
      readRaw("prefs"),
      {},
    );
    return {
      theme: parsed.theme === "dark" ? "dark" : "light",
      sidebarCollapsed: parsed.sidebarCollapsed === true,
      readingSizePx:
        typeof parsed.readingSizePx === "number" &&
        Number.isFinite(parsed.readingSizePx)
          ? parsed.readingSizePx
          : DEFAULT_VIEW_PREFERENCES.readingSizePx,
      readingLeading:
        typeof parsed.readingLeading === "number" &&
        Number.isFinite(parsed.readingLeading)
          ? parsed.readingLeading
          : DEFAULT_VIEW_PREFERENCES.readingLeading,
      readingWidthPx:
        typeof parsed.readingWidthPx === "number" &&
        Number.isFinite(parsed.readingWidthPx)
          ? parsed.readingWidthPx
          : DEFAULT_VIEW_PREFERENCES.readingWidthPx,
    };
  };

  const writePrefs = (next: ViewPreferences): void => {
    writeRaw("prefs", JSON.stringify(next));
  };

  const readFavorites = (): ScopedFavoriteEntry[] => {
    const raw = parseJsonSafe<unknown>(readRaw("favorites"), []);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry): entry is ScopedFavoriteEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as ScopedFavoriteEntry).articleId === "string" &&
        typeof (entry as ScopedFavoriteEntry).savedAt === "string",
    );
  };

  const isFavorite = (articleId: string): boolean =>
    readFavorites().some((f) => f.articleId === articleId);

  const setFavorite = (
    articleId: string,
    saved: boolean,
    nowIso: string,
  ): void => {
    const existing = readFavorites().filter((f) => f.articleId !== articleId);
    const next = saved
      ? [{ articleId, savedAt: nowIso }, ...existing]
      : existing;
    writeRaw("favorites", JSON.stringify(next));
  };

  const readRecent = (): ScopedRecentEntry[] => {
    const raw = parseJsonSafe<unknown>(readRaw("recent"), []);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry): entry is ScopedRecentEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as ScopedRecentEntry).articleId === "string" &&
        typeof (entry as ScopedRecentEntry).displayedAt === "string" &&
        typeof (entry as ScopedRecentEntry).sequence === "number",
    );
  };

  const nextActionSequence = (): number => {
    const current = Number(readRaw("seq") ?? "0");
    const next = Number.isFinite(current) && current >= 0 ? current + 1 : 1;
    writeRaw("seq", String(next));
    return next;
  };

  const recordForegroundDisplay = (
    articleId: string,
    nowIso: string,
  ): ScopedRecentEntry[] => {
    const seq = nextActionSequence();
    const existing = readRecent().filter((r) => r.articleId !== articleId);
    const next = [
      { articleId, displayedAt: nowIso, sequence: seq },
      ...existing,
    ].slice(0, MAX_RECENT_ENTRIES);
    writeRaw("recent", JSON.stringify(next));
    return next;
  };

  const readLastGroupVersions = (): Record<string, string> => {
    const parsed = parseJsonSafe<unknown>(readRaw("lastGroupVersions"), {});
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  };

  const setLastGroupVersion = (groupId: string, articleId: string): void => {
    const map = readLastGroupVersions();
    map[groupId] = articleId;
    writeRaw("lastGroupVersions", JSON.stringify(map));
  };

  const readReadLater = (): string[] => {
    const raw = parseJsonSafe<unknown>(readRaw("readLater"), []);
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((v): v is string => typeof v === "string"))];
  };

  const writeReadLater = (articleIds: readonly string[]): void => {
    writeRaw("readLater", JSON.stringify([...new Set(articleIds)]));
  };

  return {
    partition,
    get isSessionFallback() {
      return isSessionFallback;
    },
    readPrefs,
    writePrefs,
    readFavorites,
    isFavorite,
    setFavorite,
    readRecent,
    recordForegroundDisplay,
    readLastGroupVersions,
    setLastGroupVersion,
    readReadLater,
    writeReadLater,
    readRaw,
    writeRaw,
    nextActionSequence,
  };
}
