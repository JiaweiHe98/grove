import {
  TEXT_VERSION,
  formatReadMinutes,
  getShardBucket,
  validateDiscoveryEnvelope,
  type BlockKind,
  type CanonicalBlock,
  type ScopedPreviewRecord,
  type ScopedPreviewShard,
  type SectionMappingEntry,
  type StaticDiscoveryManifest,
} from "../core/index.js";
import { createVisitSnapshotStore, type VisitSnapshot } from "./history.js";
import {
  resolveFragmentTarget,
  resolveNavigationIntent,
  type NavigationIntent,
} from "./navigation.js";
import {
  computeDocumentProgressPercent,
  readAllReadingRecords,
  relocateReadingPoint,
  saveActiveReadingPoint,
  type ArticleReadingRecord,
  type ReadingAnchorPoint,
} from "./reading-state.js";
import { bindCopyAndFootnotes } from "./copy-and-footnotes.js";
import { bindLocalFindUi } from "./local-find-ui.js";
import { bindSearchUi } from "./search-ui.js";
import { createScopedStaticStore, type ScopedStaticStore } from "./storage.js";

interface CatalogEntry {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly language: string;
  readonly categoryPath: string;
  readonly categoryLabel: string;
  readonly readSeconds: number;
  readonly type: string;
  readonly contentVersion: string;
  readonly tags: readonly string[];
}

interface ActiveOverlay {
  readonly el: HTMLElement;
  readonly trigger: HTMLElement | null;
}

interface PendingNavState {
  readonly intentAttr: string | null;
  readonly isPopState: boolean;
  readonly popVisitId: string | null;
  readonly hash: string;
  readonly queryIntent: string | null;
}

interface PreviewLoadOutcome {
  readonly ok: boolean;
  readonly stale: boolean;
  readonly record: ScopedPreviewRecord | null;
  readonly sectionExcerpt: string | null;
  readonly error: string | null;
}

const NARROW_MEDIA = "(max-width: 760px)";
const HEADER_CLEARANCE_PX = 24;

const MOON_ICON =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z"/></svg>';
const SUN_ICON =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/></svg>';
const STAR_EMPTY_ICON =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.9 6 6.6 1-4.8 4.6 1.2 6.5-5.9-3-5.9 3 1.2-6.5L2.5 10 9 9z"/></svg>';
const STAR_FILLED_ICON =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true" style="fill:currentColor"><path d="M12 3l2.9 6 6.6 1-4.8 4.6 1.2 6.5-5.9-3-5.9 3 1.2-6.5L2.5 10 9 9z"/></svg>';

function readPageMeta(doc: Document): {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly basePath: string;
  readonly routeKind: string;
  readonly articleId: string | null;
  readonly contentVersion: string | null;
  readonly groupId: string | null;
  readonly listKind: string | null;
} {
  const root = doc.documentElement;
  const main = doc.getElementById("grove-main");
  return {
    libraryId: root.getAttribute("data-grove-library-id") ?? "default",
    scopeId: root.getAttribute("data-grove-scope-id") ?? "full",
    buildId: root.getAttribute("data-grove-build-id") ?? "",
    basePath: root.getAttribute("data-grove-base-path") ?? "",
    routeKind: main?.getAttribute("data-grove-route-kind") ?? "home",
    articleId: main?.getAttribute("data-grove-article-id") ?? null,
    contentVersion: main?.getAttribute("data-grove-content-version") ?? null,
    groupId: main?.getAttribute("data-grove-group-id") ?? null,
    listKind: main?.getAttribute("data-grove-list-kind") ?? null,
  };
}

function readJsonScript<T>(doc: Document, id: string, fallback: T): T {
  const raw = doc.getElementById(id)?.textContent;
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

function setThemeOnRoot(theme: "light" | "dark"): void {
  document.documentElement.setAttribute("data-theme", theme);
  const btn = document.getElementById("grove-theme-toggle");
  if (btn) {
    btn.innerHTML = theme === "dark" ? SUN_ICON : MOON_ICON;
    btn.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
    );
    btn.setAttribute(
      "title",
      theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
    );
  }
}

function updateStorageBanner(store: ScopedStaticStore): void {
  const banner = document.getElementById("grove-storage-banner");
  const isFallback =
    store.isSessionFallback ||
    document.documentElement.getAttribute("data-storage-fallback") ===
      "session";
  if (banner) banner.hidden = !isFallback;
}

function showNotice(text: string | null): void {
  const banner = document.getElementById("grove-notice-banner");
  const span = document.getElementById("grove-notice-text");
  if (!banner || !span) return;
  if (!text) {
    banner.hidden = true;
    span.textContent = "";
    return;
  }
  span.textContent = text;
  banner.hidden = false;
}

function syncHeaderFromIncoming(doc: Document): void {
  const incomingBreadcrumbs = doc.getElementById("grove-breadcrumbs");
  const currentBreadcrumbs = document.getElementById("grove-breadcrumbs");
  if (incomingBreadcrumbs && currentBreadcrumbs) {
    currentBreadcrumbs.innerHTML = incomingBreadcrumbs.innerHTML;
  }
  const meta = readPageMeta(doc);
  const actionsWrap = document.getElementById("grove-article-actions");
  if (actionsWrap) {
    actionsWrap.hidden = meta.routeKind !== "article";
  }
}

function syncSidebarActive(routeKind: string, articleId: string | null): void {
  const currentPath = window.location.pathname;
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;

  sidebar.querySelectorAll(".is-active").forEach((el) => {
    el.classList.remove("is-active");
    el.removeAttribute("aria-current");
  });

  sidebar.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((anchor) => {
    const hrefUrl = new URL(anchor.href, window.location.origin);
    if (hrefUrl.pathname === currentPath) {
      anchor.classList.add("is-active");
      anchor.setAttribute("aria-current", "page");
    }
  });

  if (routeKind === "article" && articleId) {
    const topicLink = sidebar.querySelector<HTMLAnchorElement>(
      `a[data-grove-topic-ids~="${articleId}"]`,
    );
    if (topicLink) {
      topicLink.classList.add("is-active");
      topicLink.setAttribute("aria-current", "page");
    }
  }
}

function syncFavoriteButton(store: ScopedStaticStore): void {
  const btn = document.getElementById("grove-favorite-toggle");
  const meta = readPageMeta(document);
  if (!btn || meta.routeKind !== "article" || !meta.articleId) return;
  const saved = store.isFavorite(meta.articleId);
  btn.setAttribute("aria-pressed", saved ? "true" : "false");
  btn.setAttribute(
    "aria-label",
    saved ? "Remove from favorites" : "Add to favorites",
  );
  btn.setAttribute(
    "title",
    saved ? "Remove from favorites" : "Add to favorites",
  );
  btn.innerHTML = saved ? STAR_FILLED_ICON : STAR_EMPTY_ICON;
}

function syncFocusButton(): void {
  const btn = document.getElementById("grove-focus-toggle");
  if (!btn) return;
  const isFocus =
    document.documentElement.classList.contains("grove-focus-mode");
  btn.setAttribute("aria-pressed", isFocus ? "true" : "false");
  btn.setAttribute("title", isFocus ? "Exit focus mode" : "Enter focus mode");
  btn.setAttribute(
    "aria-label",
    isFocus ? "Exit focus mode" : "Enter focus mode",
  );
}

function hydrateHomeContinueAndOverview(store: ScopedStaticStore): void {
  const meta = readPageMeta(document);
  const records = readAllReadingRecords(store);
  const catalog = readJsonScript<CatalogEntry[]>(
    document,
    "grove-list-catalog",
    [],
  );
  const byId = new Map(catalog.map((c) => [c.articleId, c]));

  if (meta.routeKind === "home") {
    const section = document.getElementById("grove-home-continue-section");
    const grid = document.getElementById("grove-home-continue-grid");
    if (!section || !grid) return;

    const ordered = Object.values(records)
      .sort((a, b) =>
        a.lastActivePoint.updatedAt < b.lastActivePoint.updatedAt
          ? 1
          : a.lastActivePoint.updatedAt > b.lastActivePoint.updatedAt
            ? -1
            : 0,
      )
      .map((rec) => {
        const entry = byId.get(rec.articleId);
        return entry ? { rec, entry } : null;
      })
      .filter(
        (x): x is { rec: ArticleReadingRecord; entry: CatalogEntry } =>
          x !== null,
      )
      .slice(0, 2);

    grid.innerHTML = "";
    if (ordered.length === 0) {
      section.hidden = true;
      return;
    }

    for (const { rec, entry } of ordered) {
      const card = document.createElement("a");
      card.className = "grove-continue-card";
      card.href = `${entry.route}?grove_intent=continue`;
      card.setAttribute("data-grove-intent", "continue");

      const kicker = document.createElement("span");
      kicker.className = "grove-continue-meta";
      kicker.textContent = entry.categoryLabel;

      const title = document.createElement("strong");
      title.textContent = entry.title;

      const farthestPct =
        computeDocumentProgressPercent(rec.farthestActivePoint) ?? 0;
      const metaLine = document.createElement("span");
      metaLine.className = "grove-continue-meta";
      metaLine.textContent = `Farthest position · ${String(farthestPct)}%`;

      const track = document.createElement("div");
      track.className = "grove-progress-track";
      const fill = document.createElement("div");
      fill.className = "grove-progress-fill";
      fill.style.width = `${String(farthestPct)}%`;
      track.appendChild(fill);

      card.append(kicker, title, metaLine, track);
      grid.appendChild(card);
    }
    section.hidden = false;
  }

  if (meta.routeKind === "list" && meta.listKind === "overview") {
    const container = document.getElementById("grove-overview-farthest");
    if (!container) return;
    const items = Object.values(records)
      .map((rec) => {
        const entry = byId.get(rec.articleId);
        const pct = computeDocumentProgressPercent(rec.farthestActivePoint);
        return entry && pct !== null ? { rec, entry, pct } : null;
      })
      .filter(
        (
          x,
        ): x is {
          rec: ArticleReadingRecord;
          entry: CatalogEntry;
          pct: number;
        } => x !== null,
      )
      .sort((a, b) => b.pct - a.pct);

    if (items.length === 0) return;
    container.innerHTML = "";
    const list = document.createElement("div");
    list.className = "grove-list-rows";
    for (const item of items) {
      const a = document.createElement("a");
      a.className = "grove-list-row";
      a.href = `${item.entry.route}?grove_intent=continue`;
      a.setAttribute("data-grove-intent", "continue");
      const title = document.createElement("span");
      title.className = "grove-list-row-title";
      title.textContent = item.entry.title;
      const metaEl = document.createElement("span");
      metaEl.className = "grove-list-row-meta";
      metaEl.textContent = `Farthest ${String(item.pct)}%`;
      a.append(title, metaEl);
      list.appendChild(a);
    }
    container.appendChild(list);
  }
}

function renderListHydration(store: ScopedStaticStore): void {
  const meta = readPageMeta(document);
  if (meta.routeKind !== "list") return;
  const container = document.getElementById("grove-dynamic-list");
  if (!container) return;

  const catalog = readJsonScript<CatalogEntry[]>(
    document,
    "grove-list-catalog",
    [],
  );
  const byId = new Map(catalog.map((c) => [c.articleId, c]));

  const renderRows = (
    items: readonly {
      readonly entry: CatalogEntry;
      readonly metaText: string;
    }[],
    emptyText: string,
  ): void => {
    container.innerHTML = "";
    if (items.length === 0) {
      const box = document.createElement("div");
      box.className = "grove-empty-state";
      const p = document.createElement("p");
      p.textContent = emptyText;
      box.appendChild(p);
      container.appendChild(box);
      return;
    }
    const list = document.createElement("div");
    list.className = "grove-list-rows";
    for (const item of items) {
      const a = document.createElement("a");
      a.className = "grove-list-row";
      a.href = item.entry.route;
      a.setAttribute("data-grove-intent", "ordinary");
      const title = document.createElement("span");
      title.className = "grove-list-row-title";
      title.textContent = item.entry.title;
      const metaEl = document.createElement("span");
      metaEl.className = "grove-list-row-meta";
      metaEl.textContent = item.metaText;
      a.append(title, metaEl);
      list.appendChild(a);
    }
    container.appendChild(list);
  };

  if (meta.listKind === "favorites") {
    const items = store
      .readFavorites()
      .map((fav) => {
        const entry = byId.get(fav.articleId);
        return entry ? { entry, metaText: entry.categoryLabel } : null;
      })
      .filter(
        (x): x is { entry: CatalogEntry; metaText: string } => x !== null,
      );
    renderRows(
      items,
      "No favorites saved in this browser yet. Open an article and select the star button to bookmark it.",
    );
  } else if (meta.listKind === "recent") {
    const items = store
      .readRecent()
      .map((rec) => {
        const entry = byId.get(rec.articleId);
        return entry
          ? {
              entry,
              metaText: `${entry.categoryLabel}${entry.readSeconds > 0 ? ` · ${formatReadMinutes(entry.readSeconds)}` : ""}`,
            }
          : null;
      })
      .filter(
        (x): x is { entry: CatalogEntry; metaText: string } => x !== null,
      );
    renderRows(
      items,
      "No recently viewed articles in this session yet. Foreground article displays are recorded here (up to 100 entries).",
    );
  } else if (meta.listKind === "read-later") {
    const items = store
      .readReadLater()
      .map((id) => {
        const entry = byId.get(id);
        return entry
          ? {
              entry,
              metaText:
                formatReadMinutes(entry.readSeconds) || entry.categoryLabel,
            }
          : null;
      })
      .filter(
        (x): x is { entry: CatalogEntry; metaText: string } => x !== null,
      );
    renderRows(
      items,
      "Your Read Later queue is empty in this browser. Static Mode keeps Read Later strictly local.",
    );
  }
}

function collectArticleBlockElements(): HTMLElement[] {
  const body = document.getElementById("grove-article-body");
  if (!body) return [];
  return [...body.querySelectorAll<HTMLElement>("[data-block-id]")];
}

function collectCanonicalBlocks(): CanonicalBlock[] {
  return collectArticleBlockElements().map((el, idx) => ({
    blockId: el.getAttribute("data-block-id") ?? `blk-${String(idx)}`,
    kind: (el.getAttribute("data-block-kind") ?? "paragraph") as BlockKind,
    order: Number(el.getAttribute("data-block-order") ?? idx),
    text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
}

function collectAvailableHeadingAnchors(): string[] {
  const body = document.getElementById("grove-article-body");
  if (!body) return [];
  return [...body.querySelectorAll<HTMLElement>("h2[id], h3[id], h4[id]")].map(
    (h) => h.id,
  );
}

function collectAllBlockIds(): string[] {
  const article = document.querySelector<HTMLElement>("article.grove-article");
  if (!article) return [];
  const ids: string[] = [];
  article.querySelectorAll<HTMLElement>("[data-block-id]").forEach((el) => {
    const id = el.getAttribute("data-block-id");
    if (id) ids.push(id);
  });
  return ids;
}

function findArticleTargetElement(anchorOrBlockId: string): HTMLElement | null {
  const byId = document.getElementById(anchorOrBlockId);
  if (byId) return byId;
  const article = document.querySelector<HTMLElement>("article.grove-article");
  if (!article) return null;
  const candidates = article.querySelectorAll<HTMLElement>("[data-block-id]");
  for (const el of candidates) {
    if (el.getAttribute("data-block-id") === anchorOrBlockId) {
      return el;
    }
  }
  return null;
}

function findFirstVisibleBlock(): {
  readonly el: HTMLElement;
  readonly index: number;
  readonly viewportOffsetPx: number;
  readonly headerBottom: number;
} | null {
  const header = document.getElementById("grove-header");
  const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
  const blocks = collectArticleBlockElements();
  if (blocks.length === 0) return null;
  for (let i = 0; i < blocks.length; i++) {
    const el = blocks[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > headerBottom + 4) {
      return {
        el,
        index: i,
        viewportOffsetPx: rect.top - headerBottom,
        headerBottom,
      };
    }
  }
  const last = blocks[blocks.length - 1]!;
  return {
    el: last,
    index: blocks.length - 1,
    viewportOffsetPx: last.getBoundingClientRect().top - headerBottom,
    headerBottom,
  };
}

function scrollBlockToOffset(
  blockEl: HTMLElement,
  viewportOffsetPx: number,
): void {
  const viewport = document.getElementById("viewport");
  const header = document.getElementById("grove-header");
  if (!viewport) return;
  const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
  const currentTop = blockEl.getBoundingClientRect().top - headerBottom;
  const delta = currentTop - viewportOffsetPx;
  if (Math.abs(delta) < 0.5) return;
  const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const nextTop = Math.max(0, Math.min(maxScroll, viewport.scrollTop + delta));
  viewport.scrollTop = nextTop;
}

function expandEnclosingDetails(el: HTMLElement): void {
  let cursor: HTMLElement | null = el.parentElement;
  while (cursor) {
    if (cursor.tagName.toLowerCase() === "details") {
      (cursor as HTMLDetailsElement).open = true;
    }
    cursor = cursor.parentElement;
  }
}

function newVisitId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `v-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

function ensureHistoryVisitId(): string {
  const state = (history.state ?? {}) as Record<string, unknown>;
  if (typeof state["groveVisitId"] === "string") {
    return state["groveVisitId"];
  }
  const visitId = newVisitId();
  history.replaceState({ ...state, groveVisitId: visitId }, "");
  return visitId;
}

function readExpandedCategories(): string[] {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return [];
  return [
    ...sidebar.querySelectorAll<HTMLElement>(
      '.grove-tree-branch[data-expanded="true"]',
    ),
  ]
    .map((b) => b.getAttribute("data-category-path") ?? "")
    .filter(Boolean);
}

function applyExpandedCategories(expandedPaths: readonly string[]): void {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;
  const set = new Set(expandedPaths);
  sidebar
    .querySelectorAll<HTMLElement>(".grove-tree-branch")
    .forEach((branch) => {
      const path = branch.getAttribute("data-category-path") ?? "";
      const exp = set.has(path);
      branch.setAttribute("data-expanded", exp ? "true" : "false");
      const btn = branch.querySelector<HTMLButtonElement>(
        ":scope > .grove-tree-branch-row .grove-tree-chevron",
      );
      if (btn) btn.setAttribute("aria-expanded", exp ? "true" : "false");
    });
}

function closeDrawer(): void {
  document.documentElement.classList.remove("grove-drawer-open");
  const shade = document.getElementById("grove-shade");
  if (shade) shade.hidden = true;
  const toggle = document.getElementById("grove-sidebar-toggle");
  if (toggle && window.matchMedia(NARROW_MEDIA).matches) {
    toggle.setAttribute("aria-expanded", "false");
  }
}

function expandAncestorsOf(branch: HTMLElement): void {
  let cursor: HTMLElement | null = branch;
  while (cursor) {
    if (cursor.classList.contains("grove-tree-branch")) {
      cursor.setAttribute("data-expanded", "true");
      const btn = cursor.querySelector<HTMLButtonElement>(
        ":scope > .grove-tree-branch-row .grove-tree-chevron",
      );
      if (btn) btn.setAttribute("aria-expanded", "true");
    }
    cursor = cursor.parentElement;
  }
}

function locateCurrentInTree(): void {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;
  const meta = readPageMeta(document);
  if (window.matchMedia(NARROW_MEDIA).matches) {
    document.documentElement.classList.add("grove-drawer-open");
    const shade = document.getElementById("grove-shade");
    if (shade) shade.hidden = false;
    const toggle = document.getElementById("grove-sidebar-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
  } else {
    document.documentElement.classList.remove("grove-sidebar-collapsed");
  }
  let target: HTMLElement | null = null;
  if (meta.articleId) {
    target = sidebar.querySelector<HTMLElement>(
      `a[data-grove-topic-ids~="${meta.articleId}"]`,
    );
  }
  if (!target) {
    target = sidebar.querySelector<HTMLElement>(".is-active");
  }
  if (target) {
    const parentBranch = target.closest<HTMLElement>(".grove-tree-branch");
    if (parentBranch) expandAncestorsOf(parentBranch);
    const scroller =
      sidebar.querySelector<HTMLElement>(".grove-tree-scroll") ?? sidebar;
    const sbRect = scroller.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    if (tRect.top < sbRect.top || tRect.bottom > sbRect.bottom) {
      scroller.scrollTop += tRect.top - sbRect.top - sbRect.height / 3;
    }
    target.focus({ preventScroll: true });
  }
}

function collapseAllBranches(): void {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;
  const activeEl = document.activeElement;
  sidebar
    .querySelectorAll<HTMLElement>(".grove-tree-branch")
    .forEach((branch) => {
      branch.setAttribute("data-expanded", "false");
      const btn = branch.querySelector<HTMLButtonElement>(
        ":scope > .grove-tree-branch-row .grove-tree-chevron",
      );
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  if (
    activeEl instanceof HTMLElement &&
    sidebar.contains(activeEl) &&
    activeEl.offsetParent === null
  ) {
    document.getElementById("grove-tree-collapse-all")?.focus({
      preventScroll: true,
    });
  }
}

export interface StaticReaderHooks {
  readonly onBeforeSwap?: (event: Event) => void;
  readonly onAfterSwap?: (event: Event) => void;
  readonly onPageLoad?: () => void;
  readonly onOverlayToggle?: (open: boolean) => void;
}

/**
 * Boots the static Grove reader shell inside the browser with M1-03 navigation
 * intent separation, four independent reading channels, per-visit history
 * snapshots, delayed-content anchor retention, and abortable preview loading.
 */
export function bootStaticReader(hooks?: StaticReaderHooks): void {
  const w = window as unknown as {
    __groveBooted?: boolean;
    __groveStaticStore?: ScopedStaticStore;
    __groveLoadPreview?: (
      articleId: string,
      fragment?: string,
    ) => Promise<PreviewLoadOutcome>;
    __groveLastIntent?: NavigationIntent;
    __groveHandlePopState?: (event: PopStateEvent) => boolean;
  };
  if (w.__groveBooted) return;
  w.__groveBooted = true;

  const initMeta = readPageMeta(document);
  const store = createScopedStaticStore({
    libraryId: initMeta.libraryId,
    scopeId: initMeta.scopeId,
    mode: "static",
  });
  const visitStore = createVisitSnapshotStore({
    libraryId: initMeta.libraryId,
    scopeId: initMeta.scopeId,
  });
  const copyFnController = bindCopyAndFootnotes();
  w.__groveStaticStore = store;

  const manifestCache: { value: StaticDiscoveryManifest | null } = {
    value: null,
  };
  let activeOverlay: ActiveOverlay | null = null;
  let pendingNav: PendingNavState | null = null;
  let currentVisitId: string | null = null;
  let lastKnownPathname = window.location.pathname;
  let readingGestureUntil = 0;
  let isProgrammaticPositioning = false;
  let previewAbort: AbortController | null = null;
  let previewRequestGen = 0;
  let bodyResizeObserver: ResizeObserver | null = null;
  let pinnedAnchor: {
    readonly blockId: string;
    readonly viewportOffsetPx: number;
  } | null = null;

  const runProgrammaticScroll = (fn: () => void): void => {
    const prevProg = isProgrammaticPositioning;
    isProgrammaticPositioning = true;
    readingGestureUntil = 0;
    try {
      fn();
    } finally {
      isProgrammaticPositioning = prevProg;
      refreshPinnedAnchor();
    }
  };

  const localFindUi = bindLocalFindUi({ runProgrammaticScroll });

  const compensatePinnedAnchor = (): void => {
    if (isProgrammaticPositioning || !pinnedAnchor) {
      return;
    }
    const el = document.querySelector<HTMLElement>(
      `#grove-article-body [data-block-id="${pinnedAnchor.blockId}"]`,
    );
    if (!el) return;
    isProgrammaticPositioning = true;
    scrollBlockToOffset(el, pinnedAnchor.viewportOffsetPx);
    isProgrammaticPositioning = false;
  };

  const refreshPinnedAnchor = (): void => {
    const meta = readPageMeta(document);
    const viewport = document.getElementById("viewport");
    if (meta.routeKind !== "article" || !viewport || viewport.scrollTop <= 0) {
      pinnedAnchor = null;
      return;
    }
    const vis = findFirstVisibleBlock();
    if (!vis) {
      pinnedAnchor = null;
      return;
    }
    const blockId = vis.el.getAttribute("data-block-id");
    if (!blockId) {
      pinnedAnchor = null;
      return;
    }
    pinnedAnchor = {
      blockId,
      viewportOffsetPx: vis.viewportOffsetPx,
    };
  };

  const attachBodyResizeObserver = (): void => {
    if (bodyResizeObserver) {
      bodyResizeObserver.disconnect();
      bodyResizeObserver = null;
    }
    const body = document.getElementById("grove-article-body");
    if (!body) return;
    if (body.dataset["groveMediaLoadBound"] !== "1") {
      body.dataset["groveMediaLoadBound"] = "1";
      body.addEventListener(
        "load",
        (event) => {
          const target = event.target as HTMLElement | null;
          if (target?.tagName.toLowerCase() === "img") {
            compensatePinnedAnchor();
          }
        },
        true,
      );
    }
    if (typeof ResizeObserver === "undefined") return;
    bodyResizeObserver = new ResizeObserver(() => {
      compensatePinnedAnchor();
    });
    bodyResizeObserver.observe(body);
  };

  let searchUiRef: ReturnType<typeof bindSearchUi> | null = null;

  const captureCurrentVisitSnapshot = (visitIdOverride?: string): void => {
    const visitId = visitIdOverride ?? currentVisitId ?? ensureHistoryVisitId();
    const viewport = document.getElementById("viewport");
    const sidebar = document.getElementById("grove-sidebar");
    const treeScroll =
      sidebar?.querySelector<HTMLElement>(".grove-tree-scroll") ?? sidebar;
    const vis = findFirstVisibleBlock();
    const snap: VisitSnapshot = {
      visitId,
      route:
        window.location.pathname +
        window.location.search +
        window.location.hash,
      scrollTop: viewport ? viewport.scrollTop : 0,
      anchorBlockId: vis?.el.getAttribute("data-block-id") ?? null,
      anchorViewportOffsetPx: vis?.viewportOffsetPx ?? 0,
      sidebarScrollTop: treeScroll ? treeScroll.scrollTop : 0,
      expandedCategories: readExpandedCategories(),
      focusMode:
        document.documentElement.classList.contains("grove-focus-mode"),
      sidebarCollapsed: document.documentElement.classList.contains(
        "grove-sidebar-collapsed",
      ),
      activeElementId:
        document.activeElement instanceof HTMLElement &&
        document.activeElement.id
          ? document.activeElement.id
          : null,
      savedAt: new Date().toISOString(),
      searchState: searchUiRef?.captureSnapshot() ?? null,
    };
    visitStore.set(snap);
  };

  const recordCurrentReadingPoint = (): void => {
    const meta = readPageMeta(document);
    if (
      meta.routeKind !== "article" ||
      !meta.articleId ||
      !meta.contentVersion ||
      document.hidden ||
      activeOverlay !== null ||
      localFindUi.isOpen()
    ) {
      return;
    }
    const blocks = collectArticleBlockElements();
    const vis = findFirstVisibleBlock();
    if (!vis || blocks.length === 0) return;
    const rawText = (vis.el.textContent ?? "").replace(/\s+/g, " ").trim();
    const text =
      rawText ||
      (vis.el.querySelector("img")?.getAttribute("alt") ?? "").trim();
    const snippet = [...text].slice(0, 24).join("");
    const point: ReadingAnchorPoint = {
      articleId: meta.articleId,
      contentVersion: meta.contentVersion,
      textVersion: TEXT_VERSION,
      blockId:
        vis.el.getAttribute("data-block-id") ?? `blk-${String(vis.index)}`,
      blockKind: (vis.el.getAttribute("data-block-kind") ??
        "paragraph") as BlockKind,
      headingPath: [],
      headingAnchor: vis.el.getAttribute("data-grove-heading-anchor"),
      codePointOffset: 0,
      viewportOffsetPx: vis.viewportOffsetPx,
      selectedSnippet: snippet,
      prefixContext: "",
      suffixContext: [...text].slice(24, 48).join(""),
      blockOrder: vis.index,
      totalBlocks: blocks.length,
      actionSequence: store.nextActionSequence(),
      updatedAt: new Date().toISOString(),
    };
    saveActiveReadingPoint(store, point);
  };

  const markActiveReadingGesture = (): void => {
    const meta = readPageMeta(document);
    if (
      meta.routeKind !== "article" ||
      document.hidden ||
      activeOverlay !== null ||
      localFindUi.isOpen()
    ) {
      return;
    }
    readingGestureUntil = performance.now() + 500;
  };

  /**
   * Single positioning owner executed synchronously right after DOM swap
   * (before first paint!) and on initial page load.
   */
  const applyNavigationPositioning = (nav: PendingNavState | null): void => {
    const viewport = document.getElementById("viewport");
    const sidebar = document.getElementById("grove-sidebar");
    const meta = readPageMeta(document);
    const url = new URL(window.location.href);
    const queryIntent =
      nav?.queryIntent ?? url.searchParams.get("grove_intent");
    const hash = nav?.hash ?? url.hash;
    const snapshot =
      nav?.isPopState && nav.popVisitId ? visitStore.get(nav.popVisitId) : null;

    const intent = resolveNavigationIntent({
      triggerIntentAttr: nav?.intentAttr ?? null,
      queryIntent,
      hash,
      isPopState: nav?.isPopState ?? false,
      hasHistorySnapshot: snapshot !== null,
    });
    w.__groveLastIntent = intent;

    // Strip transient ?grove_intent=continue query cleanly without triggering navigation.
    if (url.searchParams.has("grove_intent")) {
      url.searchParams.delete("grove_intent");
      const state = (history.state ?? {}) as Record<string, unknown>;
      history.replaceState(state, "", url.pathname + url.search + url.hash);
    }

    isProgrammaticPositioning = true;
    readingGestureUntil = 0;
    showNotice(null);

    try {
      if (intent === "history" && snapshot) {
        applyExpandedCategories(snapshot.expandedCategories);
        document.documentElement.classList.toggle(
          "grove-focus-mode",
          snapshot.focusMode,
        );
        document.documentElement.classList.toggle(
          "grove-sidebar-collapsed",
          snapshot.sidebarCollapsed,
        );
        if (sidebar) {
          const treeScroll =
            sidebar.querySelector<HTMLElement>(".grove-tree-scroll") ?? sidebar;
          treeScroll.scrollTop = snapshot.sidebarScrollTop;
        }
        if (viewport) {
          viewport.scrollTop = snapshot.scrollTop;
        }
        if (snapshot.searchState?.open && searchUiRef) {
          searchUiRef.restoreSnapshot(snapshot.searchState);
        } else if (snapshot.activeElementId) {
          document.getElementById(snapshot.activeElementId)?.focus({
            preventScroll: true,
          });
        }
        return;
      }

      if (
        intent === "continue" &&
        meta.routeKind === "article" &&
        meta.articleId &&
        meta.contentVersion
      ) {
        const record = readAllReadingRecords(store)[meta.articleId];
        if (!record) {
          if (viewport) viewport.scrollTop = 0;
          return;
        }
        const canonicalBlocks = collectCanonicalBlocks();
        const outcome = relocateReadingPoint(
          record.lastActivePoint,
          canonicalBlocks,
          meta.contentVersion,
        );
        if (outcome.notice) showNotice(outcome.notice);
        if (outcome.blockId) {
          const blockEl = document.querySelector<HTMLElement>(
            `#grove-article-body [data-block-id="${outcome.blockId}"]`,
          );
          if (blockEl) {
            expandEnclosingDetails(blockEl);
            scrollBlockToOffset(blockEl, outcome.viewportOffsetPx);
            return;
          }
        }
        if (viewport) viewport.scrollTop = 0;
        return;
      }

      if (intent === "explicit" && hash) {
        const available = collectAvailableHeadingAnchors();
        const availableBlockIds = collectAllBlockIds();
        const mappings = readJsonScript<SectionMappingEntry[]>(
          document,
          "grove-section-mappings",
          [],
        );
        const target = resolveFragmentTarget(
          hash,
          available,
          mappings,
          availableBlockIds,
        );
        if (target.status === "missing") {
          showNotice(target.notice);
          if (viewport) viewport.scrollTop = 0;
          return;
        }
        const targetEl = findArticleTargetElement(target.targetAnchor);
        if (targetEl) {
          expandEnclosingDetails(targetEl);
          scrollBlockToOffset(targetEl, HEADER_CLEARANCE_PX);
          return;
        }
        if (viewport) viewport.scrollTop = 0;
        return;
      }

      // Ordinary navigation always opens at top with sidebar expansion preserved.
      if (viewport) viewport.scrollTop = 0;
    } finally {
      isProgrammaticPositioning = false;
      refreshPinnedAnchor();
    }
  };

  const recordForegroundDisplayIfArticle = (): void => {
    const meta = readPageMeta(document);
    if (meta.routeKind === "article" && meta.articleId && !document.hidden) {
      store.recordForegroundDisplay(meta.articleId, new Date().toISOString());
      if (meta.groupId) {
        store.setLastGroupVersion(meta.groupId, meta.articleId);
      }
    }
  };

  const openOverlay = (modalId: string, trigger: HTMLElement | null): void => {
    const el = document.getElementById(modalId);
    if (!el) return;
    if (activeOverlay && activeOverlay.el !== el) {
      const prevId = activeOverlay.el.id;
      activeOverlay.el.hidden = true;
      if (prevId === "grove-search-modal") searchUiRef?.onOverlayClosed();
    }
    el.hidden = false;
    activeOverlay = { el, trigger };
    readingGestureUntil = 0;
    if (modalId === "grove-search-modal") {
      if (localFindUi.isOpen()) localFindUi.close();
      searchUiRef?.onOverlayOpened();
    }
    hooks?.onOverlayToggle?.(true);
    const focusTarget =
      el.querySelector<HTMLElement>(
        'input, button:not([disabled]), a[href], [tabindex="0"]',
      ) ?? el;
    focusTarget.focus({ preventScroll: true });
  };

  const closeOverlay = (restoreFocus = true): void => {
    if (!activeOverlay) return;
    const { el, trigger } = activeOverlay;
    el.hidden = true;
    activeOverlay = null;
    if (el.id === "grove-search-modal") {
      searchUiRef?.onOverlayClosed();
    }
    hooks?.onOverlayToggle?.(false);
    if (restoreFocus) {
      trigger?.focus({ preventScroll: true });
    }
  };

  const searchUi = bindSearchUi({
    isSearchModalOpen: () => activeOverlay?.el.id === "grove-search-modal",
    openSearchModal: () => {
      openOverlay(
        "grove-search-modal",
        document.getElementById("grove-search-trigger"),
      );
    },
    onBeforeResultNavigate: () => {
      captureCurrentVisitSnapshot(currentVisitId ?? undefined);
    },
  });
  searchUiRef = searchUi;

  const ensureManifest = async (
    signal: AbortSignal,
  ): Promise<StaticDiscoveryManifest | null> => {
    if (manifestCache.value) return manifestCache.value;
    const url = document.documentElement.getAttribute(
      "data-grove-manifest-url",
    );
    if (!url) return null;
    const res = await fetch(url, { credentials: "omit", signal });
    if (!res.ok) return null;
    const parsed = (await res.json()) as unknown;
    const meta = readPageMeta(document);
    if (
      !validateDiscoveryEnvelope(parsed, {
        libraryId: meta.libraryId,
        scopeId: meta.scopeId,
        buildId: meta.buildId,
      })
    ) {
      return null;
    }
    manifestCache.value = parsed as StaticDiscoveryManifest;
    return manifestCache.value;
  };

  /**
   * Abortable, generation-checked sharded preview loader (V06 / ADR 0003).
   * Late responses from an earlier target A NEVER overwrite a newer target B.
   */
  const loadScopedPreview = async (
    articleId: string,
    fragment?: string,
  ): Promise<PreviewLoadOutcome> => {
    previewRequestGen += 1;
    const myGen = previewRequestGen;
    previewAbort?.abort();
    const controller = new AbortController();
    previewAbort = controller;
    const statusBox = document.getElementById("grove-preview-status");

    try {
      const manifest = await ensureManifest(controller.signal);
      if (myGen !== previewRequestGen || controller.signal.aborted) {
        return {
          ok: false,
          stale: true,
          record: null,
          sectionExcerpt: null,
          error: null,
        };
      }
      if (!manifest) {
        if (statusBox) statusBox.hidden = true;
        return {
          ok: false,
          stale: false,
          record: null,
          sectionExcerpt: null,
          error: "Preview index unavailable",
        };
      }
      const bucket = getShardBucket(articleId);
      if (!manifest.assets.previewBuckets.includes(bucket)) {
        if (statusBox) statusBox.hidden = true;
        return {
          ok: false,
          stale: false,
          record: null,
          sectionExcerpt: null,
          error: "Target not in scope",
        };
      }
      const res = await fetch(
        `${manifest.assets.previewPrefix}${bucket}.json`,
        { credentials: "omit", signal: controller.signal },
      );
      if (!res.ok) {
        if (myGen === previewRequestGen && statusBox) statusBox.hidden = true;
        return {
          ok: false,
          stale: myGen !== previewRequestGen,
          record: null,
          sectionExcerpt: null,
          error: `HTTP ${String(res.status)}`,
        };
      }
      const shard = (await res.json()) as unknown;
      if (myGen !== previewRequestGen || controller.signal.aborted) {
        return {
          ok: false,
          stale: true,
          record: null,
          sectionExcerpt: null,
          error: null,
        };
      }
      const meta = readPageMeta(document);
      if (
        !validateDiscoveryEnvelope(shard, {
          libraryId: meta.libraryId,
          scopeId: meta.scopeId,
          buildId: meta.buildId,
        })
      ) {
        return {
          ok: false,
          stale: false,
          record: null,
          sectionExcerpt: null,
          error: "Envelope mismatch",
        };
      }
      const record = (shard as ScopedPreviewShard).entries[articleId] ?? null;
      if (!record) {
        if (statusBox) statusBox.hidden = true;
        return {
          ok: false,
          stale: false,
          record: null,
          sectionExcerpt: null,
          error: "Target missing from shard",
        };
      }
      const sectionExcerpt = fragment
        ? (record.sections.find((s) => s.fragment === fragment)?.excerpt ??
          record.summary)
        : record.summary;

      if (statusBox) {
        statusBox.textContent = "";
        const strong = document.createElement("strong");
        strong.textContent = record.title;
        strong.style.display = "block";
        const p = document.createElement("p");
        p.textContent = sectionExcerpt;
        p.style.margin = "4px 0 0";
        p.style.color = "var(--grove-muted)";
        statusBox.append(strong, p);
        statusBox.setAttribute("data-preview-article-id", articleId);
        statusBox.hidden = false;
      }

      return {
        ok: true,
        stale: false,
        record,
        sectionExcerpt,
        error: null,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return {
          ok: false,
          stale: true,
          record: null,
          sectionExcerpt: null,
          error: null,
        };
      }
      if (myGen === previewRequestGen && statusBox) statusBox.hidden = true;
      return {
        ok: false,
        stale: myGen !== previewRequestGen,
        record: null,
        sectionExcerpt: null,
        error: err instanceof Error ? err.message : "Preview fetch failed",
      };
    }
  };
  w.__groveLoadPreview = loadScopedPreview;

  const applyPrefsAndChrome = (): void => {
    const prefs = store.readPrefs();
    setThemeOnRoot(prefs.theme);
    document.documentElement.classList.toggle(
      "grove-sidebar-collapsed",
      prefs.sidebarCollapsed,
    );
    document.documentElement.style.setProperty(
      "--grove-reading-size",
      `${prefs.readingSizePx}px`,
    );
    document.documentElement.style.setProperty(
      "--grove-reading-leading",
      String(prefs.readingLeading),
    );
    document.documentElement.style.setProperty(
      "--grove-reading-width",
      `${prefs.readingWidthPx}px`,
    );
    updateStorageBanner(store);
    const meta = readPageMeta(document);
    syncSidebarActive(meta.routeKind, meta.articleId);
    syncFavoriteButton(store);
    syncFocusButton();
    renderListHydration(store);
    hydrateHomeContinueAndOverview(store);
  };

  // Capture navigation intent from link clicks BEFORE Astro starts ClientRouter swap.
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const attr = anchor.getAttribute("data-grove-intent");
      const hrefUrl = new URL(anchor.href, window.location.origin);
      if (hrefUrl.origin !== window.location.origin) return;
      // Same-page fragment jump handled cleanly by single positioning owner
      // (leave footnote preview triggers to RT-07 copy-and-footnotes controller).
      if (
        !anchor.hasAttribute("data-grove-footnote-ref") &&
        hrefUrl.pathname === window.location.pathname &&
        hrefUrl.hash &&
        hrefUrl.hash.length > 1
      ) {
        event.preventDefault();
        event.stopPropagation();
        captureCurrentVisitSnapshot(currentVisitId ?? undefined);
        closeOverlay(false);
        localFindUi.clearOnNavigate();
        const nextId = newVisitId();
        history.pushState(
          {
            ...((history.state ?? {}) as Record<string, unknown>),
            groveVisitId: nextId,
            groveIntraPage: true,
          },
          "",
          hrefUrl.pathname + hrefUrl.search + hrefUrl.hash,
        );
        applyNavigationPositioning({
          intentAttr: "explicit",
          isPopState: false,
          popVisitId: null,
          hash: hrefUrl.hash,
          queryIntent: null,
        });
        currentVisitId = nextId;
        lastKnownPathname = window.location.pathname;
        captureCurrentVisitSnapshot(nextId);
        return;
      }
      pendingNav = {
        intentAttr: attr,
        isPopState: false,
        popVisitId: null,
        hash: hrefUrl.hash,
        queryIntent: hrefUrl.searchParams.get("grove_intent"),
      };
    },
    true,
  );

  // Track popstate (Back/Forward) via pre-ClientRouter bootstrap hook so
  // same-document hash traversals never trigger a redundant Astro fetch/swap.
  w.__groveHandlePopState = (event: PopStateEvent): boolean => {
    if (currentVisitId) {
      captureCurrentVisitSnapshot(currentVisitId);
    }
    const st = (event.state ?? {}) as Record<string, unknown>;
    const visitId =
      typeof st["groveVisitId"] === "string" ? st["groveVisitId"] : null;
    pendingNav = {
      intentAttr: null,
      isPopState: true,
      popVisitId: visitId,
      hash: window.location.hash,
      queryIntent: null,
    };
    if (window.location.pathname === lastKnownPathname) {
      applyNavigationPositioning(pendingNav);
      pendingNav = null;
      currentVisitId = visitId ?? ensureHistoryVisitId();
      lastKnownPathname = window.location.pathname;
      return true;
    }
    return false;
  };

  // Track active reading gestures only inside #viewport.
  const bindViewportListeners = (): void => {
    const viewport = document.getElementById("viewport");
    if (!viewport || viewport.dataset["groveScrollBound"] === "1") return;
    viewport.dataset["groveScrollBound"] = "1";
    viewport.addEventListener("wheel", markActiveReadingGesture, {
      passive: true,
    });
    viewport.addEventListener("touchmove", markActiveReadingGesture, {
      passive: true,
    });
    viewport.addEventListener("pointerdown", (e) => {
      const rect = viewport.getBoundingClientRect();
      if (e.clientX >= rect.left + viewport.clientWidth) {
        markActiveReadingGesture();
      }
    });
    viewport.addEventListener("scroll", () => {
      if (isProgrammaticPositioning) return;
      if (performance.now() <= readingGestureUntil) {
        recordCurrentReadingPoint();
      }
      refreshPinnedAnchor();
    });
  };

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (target.id === "grove-shade") {
      closeDrawer();
      return;
    }

    if (
      activeOverlay &&
      target.classList.contains("grove-modal-backdrop") &&
      target === activeOverlay.el
    ) {
      closeOverlay();
      return;
    }

    const closeBtn = target.closest<HTMLElement>("[data-grove-close-modal]");
    if (closeBtn) {
      closeOverlay();
      return;
    }

    const btn = target.closest<HTMLElement>("button");
    if (!btn) return;

    if (btn.id === "grove-sidebar-toggle") {
      if (window.matchMedia(NARROW_MEDIA).matches) {
        const opening =
          !document.documentElement.classList.contains("grove-drawer-open");
        document.documentElement.classList.toggle("grove-drawer-open", opening);
        const shade = document.getElementById("grove-shade");
        if (shade) shade.hidden = !opening;
        btn.setAttribute("aria-expanded", opening ? "true" : "false");
      } else {
        document.documentElement.classList.remove("grove-focus-mode");
        const prefs = store.readPrefs();
        const nextCollapsed = !document.documentElement.classList.contains(
          "grove-sidebar-collapsed",
        );
        document.documentElement.classList.toggle(
          "grove-sidebar-collapsed",
          nextCollapsed,
        );
        store.writePrefs({ ...prefs, sidebarCollapsed: nextCollapsed });
        syncFocusButton();
      }
      return;
    }

    if (btn.id === "grove-theme-toggle") {
      const prefs = store.readPrefs();
      const current =
        document.documentElement.getAttribute("data-theme") === "dark"
          ? "dark"
          : "light";
      const next = current === "dark" ? "light" : "dark";
      setThemeOnRoot(next);
      store.writePrefs({ ...prefs, theme: next });
      return;
    }

    if (btn.id === "grove-focus-toggle") {
      const nextFocus =
        !document.documentElement.classList.contains("grove-focus-mode");
      document.documentElement.classList.toggle("grove-focus-mode", nextFocus);
      closeDrawer();
      syncFocusButton();
      return;
    }

    if (btn.id === "grove-favorite-toggle") {
      const meta = readPageMeta(document);
      if (meta.routeKind === "article" && meta.articleId) {
        const next = !store.isFavorite(meta.articleId);
        store.setFavorite(meta.articleId, next, new Date().toISOString());
        syncFavoriteButton(store);
      }
      return;
    }

    if (btn.id === "grove-search-trigger") {
      closeDrawer();
      openOverlay("grove-search-modal", btn);
      return;
    }

    if (btn.id === "grove-shortcuts-trigger") {
      openOverlay("grove-shortcuts-modal", btn);
      return;
    }

    if (btn.id === "grove-tree-locate") {
      locateCurrentInTree();
      return;
    }

    if (btn.id === "grove-tree-collapse-all") {
      collapseAllBranches();
      return;
    }

    if (btn.hasAttribute("data-grove-branch-toggle")) {
      const branch = btn.closest<HTMLElement>(".grove-tree-branch");
      if (branch) {
        const expanded = branch.getAttribute("data-expanded") === "true";
        branch.setAttribute("data-expanded", expanded ? "false" : "true");
        btn.setAttribute("aria-expanded", expanded ? "false" : "true");
      }
      return;
    }

    if (btn.id === "grove-random-btn") {
      const pool = readJsonScript<string[]>(document, "grove-random-pool", []);
      if (pool.length === 0) return;
      const meta = readPageMeta(document);
      const candidates =
        pool.length > 1 && meta.articleId
          ? pool.filter((id) => id !== meta.articleId)
          : pool;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      if (picked) {
        closeDrawer();
        const base = meta.basePath || "";
        window.location.assign(`${base}/a/${picked}/`);
      }
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;

    if (
      [
        "ArrowDown",
        "ArrowUp",
        "PageDown",
        "PageUp",
        " ",
        "Home",
        "End",
      ].includes(event.key) &&
      !isEditableElement(document.activeElement) &&
      !activeOverlay &&
      !localFindUi.isOpen()
    ) {
      markActiveReadingGesture();
    }

    if (event.key === "Escape") {
      if (activeOverlay) {
        event.preventDefault();
        closeOverlay();
        return;
      }
      if (localFindUi.isOpen()) {
        event.preventDefault();
        localFindUi.close();
        return;
      }
      if (document.documentElement.classList.contains("grove-drawer-open")) {
        event.preventDefault();
        closeDrawer();
        document.getElementById("grove-sidebar-toggle")?.focus({
          preventScroll: true,
        });
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (activeOverlay?.el.id === "grove-search-modal") {
        closeOverlay();
      } else {
        openOverlay(
          "grove-search-modal",
          document.getElementById("grove-search-trigger"),
        );
      }
      return;
    }

    if (
      event.key === "?" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !isEditableElement(document.activeElement)
    ) {
      event.preventDefault();
      openOverlay(
        "grove-shortcuts-modal",
        document.getElementById("grove-shortcuts-trigger"),
      );
    }
  });

  // Save visit snapshot before leaving & cancel in-flight preview work.
  document.addEventListener("astro:before-preparation", (event) => {
    const prepEvent = event as Event & { navigationType?: string };
    if (prepEvent.navigationType !== "traverse") {
      captureCurrentVisitSnapshot(currentVisitId ?? undefined);
    }
    previewAbort?.abort();
    if (prepEvent.navigationType === "traverse" && pendingNav === null) {
      const st = (history.state ?? {}) as Record<string, unknown>;
      pendingNav = {
        intentAttr: null,
        isPopState: true,
        popVisitId:
          typeof st["groveVisitId"] === "string" ? st["groveVisitId"] : null,
        hash: window.location.hash,
        queryIntent: null,
      };
    }
  });

  document.addEventListener("astro:before-swap", (event) => {
    closeOverlay(false);
    closeDrawer();
    localFindUi.clearOnNavigate();
    copyFnController.dismissAll();
    const statusBox = document.getElementById("grove-preview-status");
    if (statusBox) statusBox.hidden = true;
    const swapEvent = event as Event & { newDocument?: Document };
    const incomingDoc = swapEvent.newDocument;
    if (incomingDoc) {
      const currentMeta = readPageMeta(document);
      const nextMeta = readPageMeta(incomingDoc);
      if (
        nextMeta.libraryId !== currentMeta.libraryId ||
        nextMeta.scopeId !== currentMeta.scopeId ||
        nextMeta.buildId !== currentMeta.buildId
      ) {
        event.preventDefault();
        searchUi.resetForGenerationChange();
        window.location.assign(incomingDoc.URL);
        return;
      }
      const nextRoot = incomingDoc.documentElement;
      const curRoot = document.documentElement;
      nextRoot.setAttribute(
        "data-theme",
        curRoot.getAttribute("data-theme") ?? "light",
      );
      nextRoot.setAttribute(
        "data-storage-fallback",
        curRoot.getAttribute("data-storage-fallback") ?? "none",
      );
      for (const cls of ["grove-sidebar-collapsed", "grove-focus-mode"]) {
        if (curRoot.classList.contains(cls)) nextRoot.classList.add(cls);
      }
      for (const prop of [
        "--grove-reading-size",
        "--grove-reading-leading",
        "--grove-reading-width",
      ]) {
        const val = curRoot.style.getPropertyValue(prop);
        if (val) nextRoot.style.setProperty(prop, val);
      }
      syncHeaderFromIncoming(incomingDoc);
    }
    hooks?.onBeforeSwap?.(event);
  });

  // Synchronous positioning right after swap (BEFORE browser paints the first frame!).
  document.addEventListener("astro:after-swap", (event) => {
    bindViewportListeners();
    const meta = readPageMeta(document);
    syncSidebarActive(meta.routeKind, meta.articleId);
    syncFavoriteButton(store);
    updateStorageBanner(store);
    renderListHydration(store);
    hydrateHomeContinueAndOverview(store);
    applyNavigationPositioning(pendingNav);
    pendingNav = null;
    syncFocusButton();
    currentVisitId = ensureHistoryVisitId();
    lastKnownPathname = window.location.pathname;
    recordForegroundDisplayIfArticle();
    attachBodyResizeObserver();
    hooks?.onAfterSwap?.(event);
  });

  document.addEventListener("astro:page-load", () => {
    bindViewportListeners();
    applyPrefsAndChrome();
    attachBodyResizeObserver();
    hooks?.onPageLoad?.();
  });

  window.addEventListener("pagehide", () => {
    captureCurrentVisitSnapshot(currentVisitId ?? undefined);
  });

  // Initial hard load setup.
  bindViewportListeners();
  applyPrefsAndChrome();
  applyNavigationPositioning(null);
  currentVisitId = ensureHistoryVisitId();
  lastKnownPathname = window.location.pathname;
  recordForegroundDisplayIfArticle();
  attachBodyResizeObserver();
}
