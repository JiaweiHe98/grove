import {
  TEXT_VERSION,
  formatReadMinutes,
  getShardBucket,
  validateDiscoveryEnvelope,
  type BlockKind,
  type CanonicalBlock,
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
import { bindImageViewerUi } from "./image-viewer-ui.js";
import { bindLocalFindUi } from "./local-find-ui.js";
import { bindPreviewUi, type PreviewLoadOutcome } from "./preview-ui.js";
import {
  renderReadLaterList,
  syncArticleReadLaterButton,
  toggleArticleReadLater,
  type ReadLaterViewState,
} from "./read-later-ui.js";
import {
  computeRemainingSeconds,
  formatRemainingTimeLabel,
  type BlockReadingWeight,
} from "./remaining-time.js";
import { bindSearchUi } from "./search-ui.js";
import {
  DEFAULT_VIEW_PREFERENCES,
  createScopedStaticStore,
  type ScopedStaticStore,
  type ViewPreferences,
} from "./storage.js";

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

interface RetiredNoticeEntry {
  readonly articleId: string;
  readonly formerUrl: string;
  readonly route: string;
  readonly retiredAt: string;
  readonly replacementTitle: string | null;
  readonly replacementRoute: string | null;
}

interface RandomGroupEntry {
  readonly groupId: string | null;
  readonly defaultArticleId: string;
  readonly defaultRoute: string;
  readonly versions: readonly { readonly id: string; readonly route: string }[];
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
  const basePath =
    document.documentElement.getAttribute("data-grove-base-path") ?? "";
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;

  sidebar.querySelectorAll(".is-active").forEach((el) => {
    el.classList.remove("is-active");
    el.removeAttribute("aria-current");
  });

  sidebar.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((anchor) => {
    const hrefUrl = new URL(anchor.href, window.location.origin);
    const hrefPath = hrefUrl.pathname;
    if (hrefPath === currentPath) {
      anchor.classList.add("is-active");
      anchor.setAttribute("aria-current", "page");
    } else if (
      hrefPath.endsWith("/") &&
      hrefPath !== "/" &&
      hrefPath !== `${basePath}/` &&
      anchor.classList.contains("grove-nav-item") &&
      currentPath.startsWith(hrefPath)
    ) {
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

function syncFavoriteButton(
  store: ScopedStaticStore,
  usesExternalHost: boolean,
  hostBridge: ReaderHostBridge | null,
): void {
  const btn = document.getElementById("grove-favorite-toggle");
  const meta = readPageMeta(document);
  if (!btn || meta.routeKind !== "article" || !meta.articleId) return;
  const saved = usesExternalHost
    ? (hostBridge?.isFavorite(meta.articleId) ?? false)
    : store.isFavorite(meta.articleId);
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

const FOCUS_ENTER_PATH = "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6";
const FOCUS_EXIT_PATH = "M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6";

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
  const pathEl = btn.querySelector("svg path");
  if (pathEl) {
    pathEl.setAttribute("d", isFocus ? FOCUS_EXIT_PATH : FOCUS_ENTER_PATH);
  }
}

function syncTreeGroupVersions(
  store: ScopedStaticStore,
  usesExternalHost: boolean,
  hostBridge: ReaderHostBridge | null,
): void {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;
  const lastVersions = usesExternalHost
    ? (hostBridge?.readLastGroupVersions() ?? {})
    : store.readLastGroupVersions();
  sidebar
    .querySelectorAll<HTMLAnchorElement>("a[data-grove-topic-versions]")
    .forEach((anchor) => {
      const groupId = anchor.getAttribute("data-grove-group-id");
      if (!groupId) return;
      const preferredId = lastVersions[groupId];
      if (!preferredId) return;
      const raw = anchor.getAttribute("data-grove-topic-versions");
      if (!raw) return;
      let versions: { id: string; route: string; title: string }[];
      try {
        versions = JSON.parse(raw) as {
          id: string;
          route: string;
          title: string;
        }[];
      } catch {
        return;
      }
      const match = versions.find((v) => v.id === preferredId);
      if (!match) return;
      anchor.setAttribute("href", match.route);
      anchor.setAttribute("data-grove-preview-target", match.id);
      const labelSpan = anchor.querySelector("span");
      if (labelSpan) labelSpan.textContent = match.title;
      const previewBtn = anchor
        .closest(".grove-tree-topic-row")
        ?.querySelector<HTMLButtonElement>("button[data-grove-preview-btn]");
      if (previewBtn) {
        previewBtn.setAttribute("data-grove-preview-target", match.id);
        previewBtn.setAttribute("aria-label", `Preview ${match.title}`);
      }
    });
}

function syncReadingSettingsChips(prefs: ViewPreferences): void {
  document
    .querySelectorAll<HTMLButtonElement>("[data-grove-pref-size]")
    .forEach((btn) => {
      const val = Number(btn.getAttribute("data-grove-pref-size"));
      const active = val === prefs.readingSizePx;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    });
  document
    .querySelectorAll<HTMLButtonElement>("[data-grove-pref-leading]")
    .forEach((btn) => {
      const val = Number(btn.getAttribute("data-grove-pref-leading"));
      const active = Math.abs(val - prefs.readingLeading) < 0.01;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    });
  document
    .querySelectorAll<HTMLButtonElement>("[data-grove-pref-width]")
    .forEach((btn) => {
      const val = Number(btn.getAttribute("data-grove-pref-width"));
      const active = val === prefs.readingWidthPx;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    });
}

function hydrateHomeContinueAndOverview(
  store: ScopedStaticStore,
  usesExternalHost: boolean,
  hostBridge: ReaderHostBridge | null,
): void {
  const meta = readPageMeta(document);
  const records = usesExternalHost
    ? (hostBridge?.readReadingRecords() ?? {})
    : readAllReadingRecords(store);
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

      const versionChanged = rec.contentVersion !== entry.contentVersion;
      const metaLine = document.createElement("span");
      metaLine.className = "grove-continue-meta";

      if (versionChanged) {
        metaLine.textContent = "Needs relocation";
        card.append(kicker, title, metaLine);
      } else {
        const farthestPct =
          computeDocumentProgressPercent(rec.farthestActivePoint) ?? 0;
        metaLine.textContent = `Farthest position · ${String(farthestPct)}%`;

        const track = document.createElement("div");
        track.className = "grove-progress-track";
        const fill = document.createElement("div");
        fill.className = "grove-progress-fill";
        fill.style.width = `${String(farthestPct)}%`;
        track.appendChild(fill);

        card.append(kicker, title, metaLine, track);
      }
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
        if (!entry) return null;
        const versionChanged = rec.contentVersion !== entry.contentVersion;
        const pct = versionChanged
          ? null
          : computeDocumentProgressPercent(rec.farthestActivePoint);
        return versionChanged || pct !== null
          ? { rec, entry, pct, versionChanged }
          : null;
      })
      .filter(
        (
          x,
        ): x is {
          rec: ArticleReadingRecord;
          entry: CatalogEntry;
          pct: number | null;
          versionChanged: boolean;
        } => x !== null,
      )
      .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));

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
      metaEl.textContent = item.versionChanged
        ? "Needs relocation"
        : `Farthest ${String(item.pct)}%`;
      a.append(title, metaEl);
      list.appendChild(a);
    }
    container.appendChild(list);
  }
}

function renderListHydration(
  store: ScopedStaticStore,
  readLaterState: ReadLaterViewState,
  onReadLaterStateChange: (next: ReadLaterViewState) => void,
  usesExternalHost: boolean,
  hostBridge: ReaderHostBridge | null,
): void {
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

  const renderMessage = (text: string): void => {
    container.innerHTML = "";
    const box = document.createElement("div");
    box.className = "grove-empty-state";
    const p = document.createElement("p");
    p.textContent = text;
    box.appendChild(p);
    container.appendChild(box);
  };

  const renderRows = (
    items: readonly {
      readonly entry: CatalogEntry;
      readonly metaText: string;
    }[],
    emptyText: string,
  ): void => {
    container.innerHTML = "";
    if (items.length === 0) {
      renderMessage(emptyText);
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
    if (usesExternalHost) {
      const unavailable =
        hostBridge?.getListUnavailableMessage?.("favorites") ??
        (!hostBridge || !hostBridge.isReady()
          ? "Connecting to local service…"
          : null);
      if (unavailable) {
        renderMessage(unavailable);
        return;
      }
    }
    const retired = readJsonScript<RetiredNoticeEntry[]>(
      document,
      "grove-retired-catalog",
      [],
    );
    const retiredById = new Map(retired.map((r) => [r.articleId, r]));
    const favorites = usesExternalHost
      ? hostBridge!.readFavorites()
      : store.readFavorites();
    const visibleFavs = favorites
      .map((fav) => {
        const entry = byId.get(fav.articleId);
        if (entry) {
          return { kind: "active" as const, entry };
        }
        const notice = retiredById.get(fav.articleId);
        if (notice) {
          return { kind: "retired" as const, notice };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    container.innerHTML = "";
    if (visibleFavs.length === 0) {
      renderMessage(
        usesExternalHost
          ? "No favorites saved in this library yet. Open an article and select the star button to bookmark it."
          : "No favorites saved in this browser yet. Open an article and select the star button to bookmark it.",
      );
      return;
    }

    const list = document.createElement("div");
    list.className = "grove-list-rows";
    for (const item of visibleFavs) {
      if (item.kind === "active") {
        const a = document.createElement("a");
        a.className = "grove-list-row";
        a.href = item.entry.route;
        a.setAttribute("data-grove-intent", "ordinary");
        const title = document.createElement("span");
        title.className = "grove-list-row-title";
        title.textContent = item.entry.title;
        const metaEl = document.createElement("span");
        metaEl.className = "grove-list-row-meta";
        metaEl.textContent = item.entry.categoryLabel;
        a.append(title, metaEl);
        list.appendChild(a);
      } else {
        const row = document.createElement("div");
        row.className = "grove-list-row grove-retired-favorite";
        row.setAttribute("data-retired-favorite-id", item.notice.articleId);
        const titleWrap = document.createElement("div");
        titleWrap.className = "grove-list-row-title";
        const badge = document.createElement("span");
        badge.className = "grove-retired-badge";
        badge.textContent = "Retired · Inactive";
        const noticeLink = document.createElement("a");
        noticeLink.className = "grove-retired-link";
        noticeLink.href = item.notice.route;
        noticeLink.setAttribute("data-grove-intent", "ordinary");
        noticeLink.textContent = item.notice.formerUrl;
        titleWrap.append(badge, noticeLink);
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "grove-copy-btn";
        removeBtn.textContent = "Remove";
        removeBtn.setAttribute(
          "aria-label",
          `Remove retired favorite ${item.notice.formerUrl}`,
        );
        removeBtn.addEventListener("click", () => {
          if (usesExternalHost) {
            void hostBridge?.toggleFavorite(item.notice.articleId, false);
          } else {
            store.setFavorite(
              item.notice.articleId,
              false,
              new Date().toISOString(),
            );
            renderListHydration(
              store,
              readLaterState,
              onReadLaterStateChange,
              usesExternalHost,
              hostBridge,
            );
          }
        });
        row.append(titleWrap, removeBtn);
        list.appendChild(row);
      }
    }
    container.appendChild(list);
  } else if (meta.listKind === "recent") {
    if (usesExternalHost) {
      const unavailable =
        hostBridge?.getListUnavailableMessage?.("recent") ??
        (!hostBridge || !hostBridge.isReady()
          ? "Connecting to local service…"
          : null);
      if (unavailable) {
        renderMessage(unavailable);
        return;
      }
    }
    const recentItems = usesExternalHost
      ? hostBridge!.readRecent()
      : store.readRecent();
    const items = recentItems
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
    renderReadLaterList(
      container,
      store,
      catalog,
      readLaterState,
      onReadLaterStateChange,
    );
  }
}

function collectArticleBlockElements(): HTMLElement[] {
  const body = document.getElementById("grove-article-body");
  if (!body) return [];
  return [...body.querySelectorAll<HTMLElement>("[data-block-id]")];
}

function readCleanBlockText(el: HTMLElement): string {
  const hasIgnored = el.querySelector("[data-grove-ignore]") !== null;
  if (!hasIgnored) {
    return (el.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-grove-ignore]").forEach((n) => n.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function extractHeadingPath(blockEl: HTMLElement): string[] {
  const body = document.getElementById("grove-article-body");
  if (!body) return [];
  const headings = [...body.querySelectorAll<HTMLElement>("h2, h3, h4")];
  const stack: { level: number; text: string }[] = [];
  for (const h of headings) {
    const pos = h.compareDocumentPosition(blockEl);
    // Stop once the heading comes strictly after blockEl.
    if (h !== blockEl && pos & Node.DOCUMENT_POSITION_PRECEDING) {
      break;
    }
    const level = Number(h.tagName.slice(1));
    const text = readCleanBlockText(h);
    if (!text) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
      stack.pop();
    }
    stack.push({ level, text });
    if (h === blockEl) break;
  }
  return stack.map((item) => item.text);
}

const PARTIAL_SPLITTABLE_KINDS = new Set<string>([
  "paragraph",
  "li",
  "summary",
  "footnote",
  "table-cell",
]);

function collectBlockReadingWeights(): BlockReadingWeight[] {
  return collectArticleBlockElements().map((el, idx) => {
    const kind = el.getAttribute("data-block-kind") ?? "paragraph";
    const rawSec = Number(el.getAttribute("data-read-seconds") ?? "0");
    const text = readCleanBlockText(el);
    return {
      blockId: el.getAttribute("data-block-id") ?? `blk-${String(idx)}`,
      readSeconds: Number.isFinite(rawSec) && rawSec > 0 ? rawSec : 0,
      totalCodePoints: [...text].length,
      isPartialSplittable: PARTIAL_SPLITTABLE_KINDS.has(kind),
    };
  });
}

function measureCurrentCodePointOffset(
  blockEl: HTMLElement,
  headerBottom: number,
): number {
  const rect = blockEl.getBoundingClientRect();
  if (rect.height <= 0) return 0;
  const targetY = headerBottom + 6;
  if (targetY <= rect.top + 2) return 0;
  const text = readCleanBlockText(blockEl);
  const totalCodePoints = [...text].length;
  if (totalCodePoints === 0) return 0;
  if (targetY >= rect.bottom - 1) return totalCodePoints;

  const probeX = rect.left + Math.min(24, Math.max(2, rect.width / 2));
  const clampedY = Math.max(rect.top + 1, Math.min(rect.bottom - 1, targetY));

  let caretNode: Node | null = null;
  let caretOffset = 0;

  const docWithCaret = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (typeof docWithCaret.caretPositionFromPoint === "function") {
    const pos = docWithCaret.caretPositionFromPoint(probeX, clampedY);
    if (pos && blockEl.contains(pos.offsetNode)) {
      caretNode = pos.offsetNode;
      caretOffset = pos.offset;
    }
  } else if (typeof docWithCaret.caretRangeFromPoint === "function") {
    const range = docWithCaret.caretRangeFromPoint(probeX, clampedY);
    if (range && blockEl.contains(range.startContainer)) {
      caretNode = range.startContainer;
      caretOffset = range.startOffset;
    }
  }

  if (caretNode) {
    try {
      const prefix = document.createRange();
      prefix.setStart(blockEl, 0);
      prefix.setEnd(caretNode, caretOffset);
      const frag = prefix.cloneContents();
      frag.querySelectorAll("[data-grove-ignore]").forEach((n) => n.remove());
      const prefixText = (frag.textContent ?? "").replace(/\s+/g, " ").trim();
      return Math.max(0, Math.min(totalCodePoints, [...prefixText].length));
    } catch {
      // Fall through to linear estimate below.
    }
  }

  const ratio = Math.max(0, Math.min(1, (targetY - rect.top) / rect.height));
  return Math.round(ratio * totalCodePoints);
}

function findDomPositionForCodePoint(
  blockEl: HTMLElement,
  targetOffset: number,
): { readonly node: Text; readonly offset: number } | null {
  if (targetOffset <= 0) return null;
  const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest("[data-grove-ignore]")) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let consumed = 0;
  let seenNonSpace = false;
  let pendingSpace = false;
  let lastText: Text | null = null;
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    lastText = textNode;
    const raw = textNode.nodeValue ?? "";
    const cps = [...raw];
    let utf16 = 0;
    for (let i = 0; i < cps.length; i++) {
      const ch = cps[i]!;
      if (/\s/.test(ch)) {
        if (seenNonSpace) {
          pendingSpace = true;
        }
      } else {
        if (pendingSpace) {
          consumed += 1;
          pendingSpace = false;
          if (consumed >= targetOffset) {
            return { node: textNode, offset: utf16 };
          }
        }
        seenNonSpace = true;
        consumed += 1;
        if (consumed >= targetOffset) {
          return { node: textNode, offset: utf16 + ch.length };
        }
      }
      utf16 += ch.length;
    }
    current = walker.nextNode();
  }
  if (lastText) {
    return { node: lastText, offset: (lastText.nodeValue ?? "").length };
  }
  return null;
}

function collectCanonicalBlocks(): CanonicalBlock[] {
  return collectArticleBlockElements().map((el, idx) => ({
    blockId: el.getAttribute("data-block-id") ?? `blk-${String(idx)}`,
    kind: (el.getAttribute("data-block-kind") ?? "paragraph") as BlockKind,
    order: Number(el.getAttribute("data-block-order") ?? idx),
    text: readCleanBlockText(el),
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

const COLLAPSE_ALL_PATH = "M6 3l6 6 6-6M6 21l6-6 6 6";
const EXPAND_ALL_PATH = "M6 9l6-6 6 6M6 15l6 6 6-6";

function syncTreeCollapseToggle(): void {
  const sidebar = document.getElementById("grove-sidebar");
  const toggleBtn = document.getElementById("grove-tree-collapse-all");
  if (!sidebar || !toggleBtn) return;
  const branches = sidebar.querySelectorAll<HTMLElement>(".grove-tree-branch");
  if (branches.length === 0) return;
  let anyExpanded = false;
  branches.forEach((branch) => {
    if (branch.getAttribute("data-expanded") === "true") {
      anyExpanded = true;
    }
  });
  const nextLabel = anyExpanded
    ? "Collapse all categories"
    : "Expand all categories";
  const nextTitle = anyExpanded ? "Collapse all" : "Expand all";
  toggleBtn.setAttribute("aria-label", nextLabel);
  toggleBtn.setAttribute("title", nextTitle);
  toggleBtn.setAttribute(
    "data-tree-all-state",
    anyExpanded ? "expanded" : "collapsed",
  );
  const pathEl = toggleBtn.querySelector("svg path");
  if (pathEl) {
    pathEl.setAttribute("d", anyExpanded ? COLLAPSE_ALL_PATH : EXPAND_ALL_PATH);
  }
}

function toggleAllBranches(): void {
  const sidebar = document.getElementById("grove-sidebar");
  if (!sidebar) return;
  const branches = sidebar.querySelectorAll<HTMLElement>(".grove-tree-branch");
  if (branches.length === 0) return;
  let anyExpanded = false;
  branches.forEach((branch) => {
    if (branch.getAttribute("data-expanded") === "true") {
      anyExpanded = true;
    }
  });
  const targetExpanded = anyExpanded ? "false" : "true";
  const activeEl = document.activeElement;
  branches.forEach((branch) => {
    branch.setAttribute("data-expanded", targetExpanded);
    const btn = branch.querySelector<HTMLButtonElement>(
      ":scope > .grove-tree-branch-row .grove-tree-chevron",
    );
    if (btn) btn.setAttribute("aria-expanded", targetExpanded);
  });
  syncTreeCollapseToggle();
  if (
    targetExpanded === "false" &&
    activeEl instanceof HTMLElement &&
    sidebar.contains(activeEl) &&
    activeEl.offsetParent === null
  ) {
    document.getElementById("grove-tree-collapse-all")?.focus({
      preventScroll: true,
    });
  }
}

export interface HostFavoriteEntry {
  readonly articleId: string;
  readonly savedAt: string;
  readonly retired?: boolean;
}

export interface HostRecentEntry {
  readonly articleId: string;
  readonly displayedAt: string;
}

export interface ReaderHostBridge {
  isFavorite(articleId: string): boolean;
  toggleFavorite(articleId: string, nextSaved: boolean): Promise<void> | void;
  readFavorites(): readonly HostFavoriteEntry[];
  readRecent(): readonly HostRecentEntry[];
  readReadingRecords(): Readonly<Record<string, ArticleReadingRecord>>;
  readLastGroupVersions(): Readonly<Record<string, string>>;
  recordForegroundDisplay(
    articleId: string,
    displayedAt: string,
    groupId: string | null,
  ): void;
  recordActiveReadingPoint(point: ReadingAnchorPoint): void;
  onRouteChanged(meta: {
    readonly routeKind: string;
    readonly articleId: string | null;
    readonly contentVersion: string | null;
    readonly listKind: string | null;
    readonly pathname: string;
    readonly hash: string;
  }): void;
  onBeforeSwap(event: Event): void;
  onEscape(): boolean;
  hasBlockingOverlay(): boolean;
  captureExtraSnapshot(): Readonly<Record<string, unknown>> | null;
  restoreExtraSnapshot(extra: Readonly<Record<string, unknown>> | null): void;
  isReady(): boolean;
  getListUnavailableMessage?(listKind: "favorites" | "recent"): string | null;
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
    __groveRegisterHostBridge?: (bridge: ReaderHostBridge) => void;
    __groveRefreshHostChrome?: () => void;
  };
  if (w.__groveBooted) return;
  w.__groveBooted = true;

  const initMeta = readPageMeta(document);
  const storeMode =
    document.documentElement.getAttribute("data-grove-store-mode") || "static";
  const usesExternalHost = storeMode !== "static";
  let hostBridge: ReaderHostBridge | null = null;
  let pendingContinueAfterHost = false;

  const store = createScopedStaticStore({
    libraryId: initMeta.libraryId,
    scopeId: initMeta.scopeId,
    mode: storeMode,
  });
  const visitStore = createVisitSnapshotStore({
    libraryId: initMeta.libraryId,
    scopeId: initMeta.scopeId,
  });
  const copyFnController = bindCopyAndFootnotes();
  const imageViewerUi = bindImageViewerUi();
  w.__groveStaticStore = store;

  const manifestCache: { value: StaticDiscoveryManifest | null } = {
    value: null,
  };
  let activeOverlay: ActiveOverlay | null = null;
  let pendingNav: PendingNavState | null = null;
  let currentVisitId: string | null = null;
  let lastKnownPathname = window.location.pathname;
  let readingGestureUntil = 0;
  let isDraggingViewportScrollbar = false;
  let isProgrammaticPositioning = false;
  let isAnchorUncertain = false;
  let previewAbort: AbortController | null = null;
  let previewRequestGen = 0;
  let bodyResizeObserver: ResizeObserver | null = null;
  let readingSettingsTrigger: HTMLElement | null = null;
  let readLaterViewState: ReadLaterViewState = {
    maxMinutes: null,
    sort: "manual",
  };
  let pinnedAnchor: {
    readonly blockId: string;
    readonly viewportOffsetPx: number;
  } | null = null;

  let previewUiRef: ReturnType<typeof bindPreviewUi> | null = null;

  const isReadingSettingsOpen = (): boolean => {
    const panel = document.getElementById("grove-reading-settings-panel");
    return Boolean(panel && !panel.hidden);
  };

  const closeReadingSettings = (restoreFocus = false): void => {
    const panel = document.getElementById("grove-reading-settings-panel");
    const toggle = document.getElementById("grove-reading-settings-toggle");
    if (panel) panel.hidden = true;
    if (toggle) toggle.setAttribute("aria-expanded", "false");
    const prev = readingSettingsTrigger ?? toggle;
    readingSettingsTrigger = null;
    if (restoreFocus && prev) {
      prev.focus({ preventScroll: true });
    }
  };

  const handleReadLaterStateChange = (next: ReadLaterViewState): void => {
    readLaterViewState = next;
    renderListHydration(
      store,
      readLaterViewState,
      handleReadLaterStateChange,
      usesExternalHost,
      hostBridge,
    );
  };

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

  const updateRemainingTimeBadge = (anchorOverride?: {
    readonly blockIndex: number;
    readonly codePointOffset: number;
  }): void => {
    const headerBadge = document.getElementById("grove-remaining-time");
    const settingsBadge = document.getElementById("grove-settings-remaining");
    const meta = readPageMeta(document);
    const articleEl = document.querySelector<HTMLElement>(
      "article.grove-article",
    );
    if (meta.routeKind !== "article" || !articleEl) {
      if (headerBadge) {
        headerBadge.hidden = true;
        headerBadge.textContent = "";
      }
      if (settingsBadge) {
        settingsBadge.hidden = true;
        settingsBadge.textContent = "";
      }
      return;
    }

    const isUncalibratedLanguage =
      articleEl.getAttribute("data-uncalibrated-language") === "true";
    const weights = collectBlockReadingWeights();
    let anchor: {
      readonly blockIndex: number;
      readonly codePointOffset: number;
      readonly isUncertain: boolean;
    } | null = null;

    if (anchorOverride) {
      anchor = {
        blockIndex: anchorOverride.blockIndex,
        codePointOffset: anchorOverride.codePointOffset,
        isUncertain: isAnchorUncertain,
      };
    } else {
      const vis = findFirstVisibleBlock();
      if (vis) {
        anchor = {
          blockIndex: vis.index,
          codePointOffset: measureCurrentCodePointOffset(
            vis.el,
            vis.headerBottom,
          ),
          isUncertain: isAnchorUncertain,
        };
      }
    }

    const seconds = computeRemainingSeconds(weights, anchor, {
      isUncalibratedLanguage,
    });
    const label = formatRemainingTimeLabel(seconds);
    if (headerBadge) {
      if (label) {
        headerBadge.textContent = label;
        headerBadge.hidden = false;
      } else {
        headerBadge.textContent = "";
        headerBadge.hidden = true;
      }
    }
    if (settingsBadge) {
      if (label) {
        settingsBadge.textContent = `Estimated remaining: ${label}`;
        settingsBadge.hidden = false;
      } else {
        settingsBadge.textContent = "";
        settingsBadge.hidden = true;
      }
    }
  };

  const openReadingSettings = (trigger: HTMLElement | null): void => {
    const panel = document.getElementById("grove-reading-settings-panel");
    const toggle = document.getElementById("grove-reading-settings-toggle");
    if (!panel) return;
    previewUiRef?.dismiss(false);
    copyFnController.dismissAll();
    if (localFindUi.isOpen()) localFindUi.close();
    closeOverlay(false);
    syncReadingSettingsChips(store.readPrefs());
    updateRemainingTimeBadge();
    panel.hidden = false;
    if (toggle) toggle.setAttribute("aria-expanded", "true");
    readingSettingsTrigger = trigger ?? toggle;
    readingGestureUntil = 0;
    document.getElementById("grove-reading-settings-close")?.focus({
      preventScroll: true,
    });
  };

  const preserveReadingPointAcrossReflow = (
    applyMutation: () => void,
  ): void => {
    const viewport = document.getElementById("viewport");
    const meta = readPageMeta(document);
    if (!viewport || meta.routeKind !== "article") {
      applyMutation();
      return;
    }

    const wasUncertain = isAnchorUncertain;
    const vis = findFirstVisibleBlock();
    const shouldRestore = Boolean(vis && viewport.scrollTop > 0);
    let capturedOffset = 0;
    let capturedCaretRelativeTop: number | null = null;

    if (shouldRestore && vis) {
      capturedOffset = measureCurrentCodePointOffset(vis.el, vis.headerBottom);
      if (capturedOffset > 0) {
        const pos = findDomPositionForCodePoint(vis.el, capturedOffset);
        if (pos) {
          const range = document.createRange();
          range.setStart(pos.node, pos.offset);
          range.setEnd(pos.node, pos.offset);
          const rect =
            range.getClientRects()[0] ?? range.getBoundingClientRect();
          if (rect.height > 0 || rect.top !== 0) {
            capturedCaretRelativeTop = rect.top - vis.headerBottom;
          }
        }
      }
    }

    applyMutation();
    void viewport.offsetHeight;

    runProgrammaticScroll(() => {
      if (!shouldRestore || !vis) return;
      const header = document.getElementById("grove-header");
      const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
      if (capturedCaretRelativeTop !== null && capturedOffset > 0) {
        const pos = findDomPositionForCodePoint(vis.el, capturedOffset);
        if (pos) {
          const range = document.createRange();
          range.setStart(pos.node, pos.offset);
          range.setEnd(pos.node, pos.offset);
          const rect =
            range.getClientRects()[0] ?? range.getBoundingClientRect();
          if (rect.height > 0 || rect.top !== 0) {
            const delta = rect.top - headerBottom - capturedCaretRelativeTop;
            if (Math.abs(delta) >= 0.5) {
              const maxScroll = Math.max(
                0,
                viewport.scrollHeight - viewport.clientHeight,
              );
              viewport.scrollTop = Math.max(
                0,
                Math.min(maxScroll, viewport.scrollTop + delta),
              );
            }
            return;
          }
        }
      }
      scrollBlockToOffset(vis.el, vis.viewportOffsetPx);
    });

    isAnchorUncertain = wasUncertain;
    if (vis) {
      updateRemainingTimeBadge({
        blockIndex: vis.index,
        codePointOffset: shouldRestore ? capturedOffset : 0,
      });
    } else {
      updateRemainingTimeBadge();
    }
  };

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
      extraState: hostBridge?.captureExtraSnapshot() ?? null,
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
      isReadingSettingsOpen() ||
      imageViewerUi.isOpen() ||
      localFindUi.isOpen() ||
      hostBridge?.hasBlockingOverlay()
    ) {
      return;
    }
    const blocks = collectArticleBlockElements();
    const vis = findFirstVisibleBlock();
    if (!vis || blocks.length === 0) return;
    isAnchorUncertain = false;
    const rawText = readCleanBlockText(vis.el);
    const text =
      rawText ||
      (vis.el.querySelector("img")?.getAttribute("alt") ?? "").trim();
    const snippet = [...text].slice(0, 24).join("");
    const codePointOffset = measureCurrentCodePointOffset(
      vis.el,
      vis.headerBottom,
    );
    const point: ReadingAnchorPoint = {
      articleId: meta.articleId,
      contentVersion: meta.contentVersion,
      textVersion: TEXT_VERSION,
      blockId:
        vis.el.getAttribute("data-block-id") ?? `blk-${String(vis.index)}`,
      blockKind: (vis.el.getAttribute("data-block-kind") ??
        "paragraph") as BlockKind,
      headingPath: extractHeadingPath(vis.el),
      headingAnchor: vis.el.getAttribute("data-grove-heading-anchor"),
      codePointOffset,
      viewportOffsetPx: vis.viewportOffsetPx,
      selectedSnippet: snippet,
      prefixContext: "",
      suffixContext: [...text].slice(24, 48).join(""),
      blockOrder: vis.index,
      totalBlocks: blocks.length,
      actionSequence: store.nextActionSequence(),
      updatedAt: new Date().toISOString(),
    };
    if (usesExternalHost) {
      hostBridge?.recordActiveReadingPoint(point);
    } else {
      saveActiveReadingPoint(store, point);
    }
  };

  const markActiveReadingGesture = (): void => {
    const meta = readPageMeta(document);
    if (
      meta.routeKind !== "article" ||
      document.hidden ||
      activeOverlay !== null ||
      isReadingSettingsOpen() ||
      imageViewerUi.isOpen() ||
      localFindUi.isOpen() ||
      hostBridge?.hasBlockingOverlay()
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
    isAnchorUncertain = false;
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
        hostBridge?.restoreExtraSnapshot(snapshot.extraState ?? null);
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
        if (usesExternalHost && (!hostBridge || !hostBridge.isReady())) {
          pendingContinueAfterHost = true;
          return;
        }
        pendingContinueAfterHost = false;
        const records = usesExternalHost
          ? hostBridge!.readReadingRecords()
          : readAllReadingRecords(store);
        const record = records[meta.articleId];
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
        if (outcome.status === "needs-relocation") {
          isAnchorUncertain = true;
        }
        if (outcome.notice) showNotice(outcome.notice);
        if (outcome.blockId) {
          const blockEl = document.querySelector<HTMLElement>(
            `#grove-article-body [data-block-id="${outcome.blockId}"]`,
          );
          if (blockEl) {
            expandEnclosingDetails(blockEl);
            const targetIdx = canonicalBlocks.findIndex(
              (b) => b.blockId === outcome.blockId,
            );
            updateRemainingTimeBadge({
              blockIndex: targetIdx >= 0 ? targetIdx : 0,
              codePointOffset: record.lastActivePoint.codePointOffset,
            });
            scrollBlockToOffset(blockEl, outcome.viewportOffsetPx);
            return;
          }
        }
        if (viewport) viewport.scrollTop = 0;
        return;
      }

      if (intent === "explicit" && hash && meta.routeKind === "article") {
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
          updateRemainingTimeBadge({ blockIndex: 0, codePointOffset: 0 });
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
      updateRemainingTimeBadge();
    }
  };

  const recordForegroundDisplayIfArticle = (): void => {
    const meta = readPageMeta(document);
    if (meta.routeKind === "article" && meta.articleId && !document.hidden) {
      const nowIso = new Date().toISOString();
      if (usesExternalHost) {
        hostBridge?.recordForegroundDisplay(
          meta.articleId,
          nowIso,
          meta.groupId,
        );
      } else {
        store.recordForegroundDisplay(meta.articleId, nowIso);
        if (meta.groupId) {
          store.setLastGroupVersion(meta.groupId, meta.articleId);
          syncTreeGroupVersions(store, usesExternalHost, hostBridge);
        }
      }
    }
  };

  const openOverlay = (modalId: string, trigger: HTMLElement | null): void => {
    const el = document.getElementById(modalId);
    if (!el) return;
    closeReadingSettings(false);
    previewUiRef?.dismiss(false);
    imageViewerUi.close(false);
    copyFnController.dismissAll();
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
    showStatusBox = true,
  ): Promise<PreviewLoadOutcome> => {
    previewRequestGen += 1;
    const myGen = previewRequestGen;
    previewAbort?.abort();
    const controller = new AbortController();
    previewAbort = controller;
    const statusBox = showStatusBox
      ? document.getElementById("grove-preview-status")
      : null;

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
  w.__groveLoadPreview = (articleId, fragment) =>
    loadScopedPreview(articleId, fragment, true);

  previewUiRef = bindPreviewUi({
    loadPreview: (articleId, fragment) =>
      loadScopedPreview(articleId, fragment, false),
    store,
    onReadLaterChanged: () => {
      syncArticleReadLaterButton(store);
    },
  });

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
    syncReadingSettingsChips(prefs);
    updateStorageBanner(store);
    const meta = readPageMeta(document);
    syncSidebarActive(meta.routeKind, meta.articleId);
    syncTreeGroupVersions(store, usesExternalHost, hostBridge);
    syncFavoriteButton(store, usesExternalHost, hostBridge);
    syncArticleReadLaterButton(store);
    syncFocusButton();
    renderListHydration(
      store,
      readLaterViewState,
      handleReadLaterStateChange,
      usesExternalHost,
      hostBridge,
    );
    hydrateHomeContinueAndOverview(store, usesExternalHost, hostBridge);
    imageViewerUi.enhanceFigures();
    updateRemainingTimeBadge();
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
        closeReadingSettings(false);
        previewUiRef?.dismiss(false);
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

  window.addEventListener("pointerup", () => {
    isDraggingViewportScrollbar = false;
  });
  window.addEventListener("pointercancel", () => {
    isDraggingViewportScrollbar = false;
  });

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
        isDraggingViewportScrollbar = true;
        markActiveReadingGesture();
      }
    });
    viewport.addEventListener("scroll", () => {
      if (isProgrammaticPositioning) return;
      if (
        isDraggingViewportScrollbar ||
        performance.now() <= readingGestureUntil
      ) {
        recordCurrentReadingPoint();
      }
      refreshPinnedAnchor();
      updateRemainingTimeBadge();
    });
  };

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (
      isReadingSettingsOpen() &&
      !target.closest("#grove-reading-settings-panel") &&
      !target.closest("#grove-reading-settings-toggle")
    ) {
      closeReadingSettings(false);
    }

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

    if (btn.id === "grove-reading-settings-toggle") {
      if (isReadingSettingsOpen()) {
        closeReadingSettings(true);
      } else {
        openReadingSettings(btn);
      }
      return;
    }

    if (btn.id === "grove-reading-settings-close") {
      closeReadingSettings(true);
      return;
    }

    if (btn.hasAttribute("data-grove-pref-size")) {
      const nextSize = Number(btn.getAttribute("data-grove-pref-size"));
      if (Number.isFinite(nextSize)) {
        preserveReadingPointAcrossReflow(() => {
          const prefs = { ...store.readPrefs(), readingSizePx: nextSize };
          store.writePrefs(prefs);
          document.documentElement.style.setProperty(
            "--grove-reading-size",
            `${nextSize}px`,
          );
          syncReadingSettingsChips(prefs);
        });
      }
      return;
    }

    if (btn.hasAttribute("data-grove-pref-leading")) {
      const nextLeading = Number(btn.getAttribute("data-grove-pref-leading"));
      if (Number.isFinite(nextLeading)) {
        preserveReadingPointAcrossReflow(() => {
          const prefs = { ...store.readPrefs(), readingLeading: nextLeading };
          store.writePrefs(prefs);
          document.documentElement.style.setProperty(
            "--grove-reading-leading",
            String(nextLeading),
          );
          syncReadingSettingsChips(prefs);
        });
      }
      return;
    }

    if (btn.hasAttribute("data-grove-pref-width")) {
      const nextWidth = Number(btn.getAttribute("data-grove-pref-width"));
      if (Number.isFinite(nextWidth)) {
        preserveReadingPointAcrossReflow(() => {
          const prefs = { ...store.readPrefs(), readingWidthPx: nextWidth };
          store.writePrefs(prefs);
          document.documentElement.style.setProperty(
            "--grove-reading-width",
            `${nextWidth}px`,
          );
          syncReadingSettingsChips(prefs);
        });
      }
      return;
    }

    if (btn.id === "grove-settings-reset") {
      preserveReadingPointAcrossReflow(() => {
        const cur = store.readPrefs();
        const prefs: ViewPreferences = {
          ...cur,
          readingSizePx: DEFAULT_VIEW_PREFERENCES.readingSizePx,
          readingLeading: DEFAULT_VIEW_PREFERENCES.readingLeading,
          readingWidthPx: DEFAULT_VIEW_PREFERENCES.readingWidthPx,
        };
        store.writePrefs(prefs);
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
        syncReadingSettingsChips(prefs);
      });
      return;
    }

    if (btn.id === "grove-settings-locate") {
      closeReadingSettings(false);
      locateCurrentInTree();
      return;
    }

    if (btn.id === "grove-read-later-toggle") {
      const articleId = btn.getAttribute("data-grove-read-later-article");
      if (articleId) {
        toggleArticleReadLater(store, articleId);
        previewUiRef?.syncReadLaterState();
      }
      return;
    }

    if (btn.id === "grove-sidebar-toggle") {
      if (window.matchMedia(NARROW_MEDIA).matches) {
        const opening =
          !document.documentElement.classList.contains("grove-drawer-open");
        document.documentElement.classList.toggle("grove-drawer-open", opening);
        const shade = document.getElementById("grove-shade");
        if (shade) shade.hidden = !opening;
        btn.setAttribute("aria-expanded", opening ? "true" : "false");
      } else {
        preserveReadingPointAcrossReflow(() => {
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
        });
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
      preserveReadingPointAcrossReflow(() => {
        const nextFocus =
          !document.documentElement.classList.contains("grove-focus-mode");
        document.documentElement.classList.toggle(
          "grove-focus-mode",
          nextFocus,
        );
        closeDrawer();
        syncFocusButton();
      });
      return;
    }

    if (btn.id === "grove-favorite-toggle") {
      const meta = readPageMeta(document);
      if (meta.routeKind === "article" && meta.articleId) {
        if (usesExternalHost) {
          const next = !(hostBridge?.isFavorite(meta.articleId) ?? false);
          void hostBridge?.toggleFavorite(meta.articleId, next);
        } else {
          const next = !store.isFavorite(meta.articleId);
          store.setFavorite(meta.articleId, next, new Date().toISOString());
          syncFavoriteButton(store, usesExternalHost, hostBridge);
        }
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
      syncTreeCollapseToggle();
      return;
    }

    if (btn.id === "grove-tree-collapse-all") {
      toggleAllBranches();
      return;
    }

    if (btn.hasAttribute("data-grove-branch-toggle")) {
      const branch = btn.closest<HTMLElement>(".grove-tree-branch");
      if (branch) {
        const expanded = branch.getAttribute("data-expanded") === "true";
        branch.setAttribute("data-expanded", expanded ? "false" : "true");
        btn.setAttribute("aria-expanded", expanded ? "false" : "true");
        syncTreeCollapseToggle();
      }
      return;
    }

    if (btn.id === "grove-random-btn") {
      const meta = readPageMeta(document);
      const groups = readJsonScript<RandomGroupEntry[]>(
        document,
        "grove-random-groups",
        [],
      );
      if (groups.length > 0) {
        const lastVersions = usesExternalHost
          ? (hostBridge?.readLastGroupVersions() ?? {})
          : store.readLastGroupVersions();
        const resolved = groups.map((g) => {
          const pref = g.groupId ? lastVersions[g.groupId] : undefined;
          const match = pref
            ? g.versions.find((v) => v.id === pref)
            : undefined;
          return {
            groupId: g.groupId,
            articleId: match?.id ?? g.defaultArticleId,
            route: match?.route ?? g.defaultRoute,
          };
        });
        const candidates =
          resolved.length > 1
            ? resolved.filter((item) => {
                if (meta.groupId && item.groupId === meta.groupId) return false;
                if (meta.articleId && item.articleId === meta.articleId)
                  return false;
                return true;
              })
            : resolved;
        const pool = candidates.length > 0 ? candidates : resolved;
        const picked = pool[Math.floor(Math.random() * pool.length)];
        if (picked) {
          closeDrawer();
          window.location.assign(picked.route);
        }
        return;
      }

      const pool = readJsonScript<string[]>(document, "grove-random-pool", []);
      if (pool.length === 0) return;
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
      !isReadingSettingsOpen() &&
      !imageViewerUi.isOpen() &&
      !localFindUi.isOpen() &&
      !hostBridge?.hasBlockingOverlay()
    ) {
      markActiveReadingGesture();
    }

    if (event.key === "Escape") {
      if (hostBridge?.onEscape()) {
        event.preventDefault();
        return;
      }
      if (imageViewerUi.isOpen()) {
        event.preventDefault();
        imageViewerUi.close(true);
        return;
      }
      if (activeOverlay) {
        event.preventDefault();
        closeOverlay();
        return;
      }
      if (isReadingSettingsOpen()) {
        event.preventDefault();
        closeReadingSettings(true);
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
      !isEditableElement(document.activeElement) &&
      !imageViewerUi.isOpen() &&
      !previewUiRef?.isOpen() &&
      !hostBridge?.hasBlockingOverlay()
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
    closeReadingSettings(false);
    closeDrawer();
    previewUiRef?.dismiss(false);
    imageViewerUi.close(false);
    localFindUi.clearOnNavigate();
    copyFnController.dismissAll();
    hostBridge?.onBeforeSwap(event);
    readLaterViewState = { maxMinutes: null, sort: "manual" };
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
      const curStoreMode = curRoot.getAttribute("data-grove-store-mode");
      if (curStoreMode) {
        nextRoot.setAttribute("data-grove-store-mode", curStoreMode);
      }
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

  const notifyHostRouteChanged = (): void => {
    const meta = readPageMeta(document);
    hostBridge?.onRouteChanged({
      routeKind: meta.routeKind,
      articleId: meta.articleId,
      contentVersion: meta.contentVersion,
      listKind: meta.listKind,
      pathname: window.location.pathname,
      hash: window.location.hash,
    });
  };

  // Synchronous positioning right after swap (BEFORE browser paints the first frame!).
  document.addEventListener("astro:after-swap", (event) => {
    bindViewportListeners();
    const meta = readPageMeta(document);
    syncSidebarActive(meta.routeKind, meta.articleId);
    syncTreeGroupVersions(store, usesExternalHost, hostBridge);
    syncFavoriteButton(store, usesExternalHost, hostBridge);
    syncArticleReadLaterButton(store);
    syncReadingSettingsChips(store.readPrefs());
    updateStorageBanner(store);
    renderListHydration(
      store,
      readLaterViewState,
      handleReadLaterStateChange,
      usesExternalHost,
      hostBridge,
    );
    hydrateHomeContinueAndOverview(store, usesExternalHost, hostBridge);
    applyNavigationPositioning(pendingNav);
    pendingNav = null;
    syncFocusButton();
    imageViewerUi.enhanceFigures();
    updateRemainingTimeBadge();
    currentVisitId = ensureHistoryVisitId();
    lastKnownPathname = window.location.pathname;
    recordForegroundDisplayIfArticle();
    attachBodyResizeObserver();
    notifyHostRouteChanged();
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

  w.__groveRegisterHostBridge = (bridge: ReaderHostBridge) => {
    hostBridge = bridge;
    applyPrefsAndChrome();
    if (pendingContinueAfterHost && bridge.isReady()) {
      pendingContinueAfterHost = false;
      applyNavigationPositioning({
        intentAttr: "continue",
        isPopState: false,
        popVisitId: null,
        hash: window.location.hash,
        queryIntent: "continue",
      });
    }
    notifyHostRouteChanged();
  };

  w.__groveRefreshHostChrome = () => {
    applyPrefsAndChrome();
    if (pendingContinueAfterHost && hostBridge?.isReady()) {
      pendingContinueAfterHost = false;
      applyNavigationPositioning({
        intentAttr: "continue",
        isPopState: false,
        popVisitId: null,
        hash: window.location.hash,
        queryIntent: "continue",
      });
    }
  };

  // Initial hard load setup.
  bindViewportListeners();
  applyPrefsAndChrome();
  applyNavigationPositioning(null);
  currentVisitId = ensureHistoryVisitId();
  lastKnownPathname = window.location.pathname;
  recordForegroundDisplayIfArticle();
  attachBodyResizeObserver();
  notifyHostRouteChanged();
}
