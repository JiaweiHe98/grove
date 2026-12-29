import { formatReadMinutes } from "../core/index.js";
import type { ScopedStaticStore } from "./storage.js";

export interface ReadLaterCatalogEntry {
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

export type ReadLaterSortMode = "manual" | "shortest" | "longest";

export interface ReadLaterViewState {
  readonly maxMinutes: number | null;
  readonly sort: ReadLaterSortMode;
}

export interface ReadLaterFilteredResult {
  readonly visibleEntries: readonly ReadLaterCatalogEntry[];
  readonly totalVisibleCount: number;
  readonly totalVisibleSeconds: number;
  readonly totalVisibleMinutes: number;
  readonly nextEntry: ReadLaterCatalogEntry | null;
  readonly excludedCount: number;
}

/**
 * Pure RT-03 queue filter and sort helper.
 * Excludes out-of-scope or retired IDs BEFORE computing totals, time-budget
 * filters, or `"Open next"`. Never mutates the stored manual queue order.
 */
export function filterAndSortReadLater(
  queueIds: readonly string[],
  catalogById: ReadonlyMap<string, ReadLaterCatalogEntry>,
  options: ReadLaterViewState,
): ReadLaterFilteredResult {
  const uniqueIds = [...new Set(queueIds)];
  const inScope: ReadLaterCatalogEntry[] = [];
  let excludedCount = 0;

  for (const id of uniqueIds) {
    const entry = catalogById.get(id);
    if (entry) {
      inScope.push(entry);
    } else {
      excludedCount += 1;
    }
  }

  const maxSeconds =
    options.maxMinutes !== null && Number.isFinite(options.maxMinutes)
      ? options.maxMinutes * 60
      : null;

  const filtered =
    maxSeconds !== null
      ? inScope.filter(
          (entry) =>
            entry.readSeconds > 0 && entry.readSeconds <= maxSeconds + 0.0001,
        )
      : inScope;

  let ordered: ReadLaterCatalogEntry[];
  if (options.sort === "shortest") {
    ordered = [...filtered].sort((a, b) => a.readSeconds - b.readSeconds);
  } else if (options.sort === "longest") {
    ordered = [...filtered].sort((a, b) => b.readSeconds - a.readSeconds);
  } else {
    ordered = filtered;
  }

  const totalVisibleSeconds = ordered.reduce(
    (sum, item) => sum + (item.readSeconds > 0 ? item.readSeconds : 0),
    0,
  );
  const totalVisibleMinutes =
    totalVisibleSeconds > 0
      ? ordered.reduce(
          (sum, item) =>
            sum + (item.readSeconds > 0 ? Math.ceil(item.readSeconds / 60) : 0),
          0,
        )
      : 0;

  return {
    visibleEntries: ordered,
    totalVisibleCount: ordered.length,
    totalVisibleSeconds,
    totalVisibleMinutes,
    nextEntry: ordered[0] ?? null,
    excludedCount,
  };
}

/**
 * Pure helper that moves `articleId` to a new index (or relative offset) in the
 * persisted manual Read Later queue without introducing duplicates.
 */
export function moveReadLaterItem(
  queueIds: readonly string[],
  articleId: string,
  targetIndex: number,
): string[] {
  const unique = [...new Set(queueIds)];
  const fromIdx = unique.indexOf(articleId);
  if (fromIdx === -1) return unique;
  const clamped = Math.max(0, Math.min(unique.length - 1, targetIndex));
  if (clamped === fromIdx) return unique;
  const next = [...unique];
  const [moved] = next.splice(fromIdx, 1);
  if (moved !== undefined) {
    next.splice(clamped, 0, moved);
  }
  return next;
}

export function syncArticleReadLaterButton(store: ScopedStaticStore): void {
  const btn = document.getElementById("grove-read-later-toggle");
  if (!btn) return;
  const articleId = btn.getAttribute("data-grove-read-later-article");
  if (!articleId) return;
  const queued = store.readReadLater().includes(articleId);
  btn.setAttribute("aria-pressed", queued ? "true" : "false");
  btn.setAttribute(
    "aria-label",
    queued ? "Remove from Read Later" : "Add to Read Later",
  );
  btn.textContent = queued ? "In Read Later" : "Read Later";
}

export function toggleArticleReadLater(
  store: ScopedStaticStore,
  articleId: string,
): boolean {
  const cur = store.readReadLater();
  const adding = !cur.includes(articleId);
  const next = adding
    ? [...cur, articleId]
    : cur.filter((id) => id !== articleId);
  store.writeReadLater(next);
  syncArticleReadLaterButton(store);
  return adding;
}

const TIME_FILTERS: readonly { label: string; value: number | null }[] = [
  { label: "All", value: null },
  { label: "≤ 5 min", value: 5 },
  { label: "≤ 10 min", value: 10 },
  { label: "≤ 15 min", value: 15 },
];

const SORT_OPTIONS: readonly { label: string; value: ReadLaterSortMode }[] = [
  { label: "Manual order", value: "manual" },
  { label: "Shortest first", value: "shortest" },
  { label: "Longest first", value: "longest" },
];

/**
 * Renders the full interactive RT-03 Read Later queue view inside `#grove-dynamic-list`.
 */
export function renderReadLaterList(
  container: HTMLElement,
  store: ScopedStaticStore,
  catalog: readonly ReadLaterCatalogEntry[],
  viewState: ReadLaterViewState,
  onStateChange: (next: ReadLaterViewState) => void,
  focusRestoreId?: {
    readonly articleId: string;
    readonly action: "up" | "down";
  },
): void {
  const catalogById = new Map(catalog.map((c) => [c.articleId, c]));
  const rawQueue = store.readReadLater();
  const result = filterAndSortReadLater(rawQueue, catalogById, viewState);

  container.innerHTML = "";

  // Summary bar + Open next CTA
  const summary = document.createElement("div");
  summary.className = "grove-rl-summary";
  summary.setAttribute("data-rl-count", String(result.totalVisibleCount));
  summary.setAttribute("data-rl-minutes", String(result.totalVisibleMinutes));

  const countText = document.createElement("span");
  countText.className = "grove-rl-summary-text";
  const itemLabel = result.totalVisibleCount === 1 ? "article" : "articles";
  countText.textContent = `${String(result.totalVisibleCount)} ${itemLabel} · ${String(result.totalVisibleMinutes)} min total`;
  summary.appendChild(countText);

  if (result.nextEntry) {
    const nextLink = document.createElement("a");
    nextLink.className = "grove-subtle-action grove-rl-next-btn";
    nextLink.href = result.nextEntry.route;
    nextLink.setAttribute("data-grove-intent", "ordinary");
    nextLink.setAttribute("data-rl-next-id", result.nextEntry.articleId);
    nextLink.textContent = "Open next";
    summary.appendChild(nextLink);
  }
  container.appendChild(summary);

  // Filter & sort toolbar
  const toolbar = document.createElement("div");
  toolbar.className = "grove-rl-toolbar";

  const filterGroup = document.createElement("div");
  filterGroup.className = "grove-rl-group";
  filterGroup.setAttribute("role", "group");
  filterGroup.setAttribute("aria-label", "Filter by reading time");
  for (const opt of TIME_FILTERS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "grove-rl-chip";
    const active = viewState.maxMinutes === opt.value;
    chip.classList.toggle("is-active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
    chip.setAttribute(
      "data-rl-filter",
      opt.value === null ? "all" : String(opt.value),
    );
    chip.textContent = opt.label;
    chip.addEventListener("click", () => {
      onStateChange({ ...viewState, maxMinutes: opt.value });
    });
    filterGroup.appendChild(chip);
  }

  const sortGroup = document.createElement("div");
  sortGroup.className = "grove-rl-group";
  sortGroup.setAttribute("role", "group");
  sortGroup.setAttribute("aria-label", "Sort Read Later queue");
  for (const opt of SORT_OPTIONS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "grove-rl-chip";
    const active = viewState.sort === opt.value;
    chip.classList.toggle("is-active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
    chip.setAttribute("data-rl-sort", opt.value);
    chip.textContent = opt.label;
    chip.addEventListener("click", () => {
      onStateChange({ ...viewState, sort: opt.value });
    });
    sortGroup.appendChild(chip);
  }
  toolbar.append(filterGroup, sortGroup);
  container.appendChild(toolbar);

  if (result.visibleEntries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "grove-empty-state";
    const p = document.createElement("p");
    p.textContent =
      viewState.maxMinutes !== null
        ? `No queued articles fit within ${String(viewState.maxMinutes)} min. Clear the time filter to view all queued entries.`
        : "Your Read Later queue is empty in this browser. Static Mode keeps Read Later strictly local.";
    empty.appendChild(p);
    container.appendChild(empty);
    return;
  }

  const list = document.createElement("div");
  list.className = "grove-list-rows grove-rl-list";
  list.setAttribute("role", "list");

  const manualInScope = rawQueue.filter((id) => catalogById.has(id));
  const isManual = viewState.sort === "manual";
  let draggedId: string | null = null;

  const rerender = (restore?: {
    readonly articleId: string;
    readonly action: "up" | "down";
  }): void => {
    renderReadLaterList(
      container,
      store,
      catalog,
      viewState,
      onStateChange,
      restore,
    );
  };

  for (let i = 0; i < result.visibleEntries.length; i++) {
    const entry = result.visibleEntries[i]!;
    const row = document.createElement("div");
    row.className = "grove-list-row grove-rl-row";
    row.setAttribute("role", "listitem");
    row.setAttribute("data-rl-article-id", entry.articleId);
    if (isManual) {
      row.draggable = true;
      row.addEventListener("dragstart", (e) => {
        draggedId = entry.articleId;
        row.classList.add("is-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", entry.articleId);
        }
      });
      row.addEventListener("dragend", () => {
        draggedId = null;
        row.classList.remove("is-dragging");
      });
      row.addEventListener("dragover", (e) => {
        if (!draggedId || draggedId === entry.articleId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        const sourceId =
          draggedId ?? e.dataTransfer?.getData("text/plain") ?? "";
        if (!sourceId || sourceId === entry.articleId) return;
        const rawTargetIdx = rawQueue.indexOf(entry.articleId);
        if (rawTargetIdx === -1) return;
        const nextQueue = moveReadLaterItem(rawQueue, sourceId, rawTargetIdx);
        store.writeReadLater(nextQueue);
        rerender();
      });
    }

    const link = document.createElement("a");
    link.className = "grove-list-row-title grove-rl-title";
    link.href = entry.route;
    link.setAttribute("data-grove-intent", "ordinary");
    link.textContent = entry.title;

    const metaEl = document.createElement("span");
    metaEl.className = "grove-list-row-meta";
    const dur = formatReadMinutes(entry.readSeconds);
    metaEl.textContent = dur
      ? `${entry.categoryLabel} · ${dur}`
      : entry.categoryLabel;

    const actions = document.createElement("div");
    actions.className = "grove-rl-actions";

    const manualIdx = manualInScope.indexOf(entry.articleId);
    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "grove-icon-btn grove-rl-move";
    upBtn.setAttribute("data-rl-move", "up");
    upBtn.setAttribute("aria-label", `Move ${entry.title} up`);
    upBtn.title = "Move up";
    upBtn.textContent = "↑";
    upBtn.disabled = !isManual || manualIdx <= 0;
    upBtn.addEventListener("click", () => {
      if (manualIdx <= 0) return;
      const targetNeighborId = manualInScope[manualIdx - 1]!;
      const rawTargetIdx = rawQueue.indexOf(targetNeighborId);
      store.writeReadLater(
        moveReadLaterItem(rawQueue, entry.articleId, rawTargetIdx),
      );
      rerender({ articleId: entry.articleId, action: "up" });
    });

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "grove-icon-btn grove-rl-move";
    downBtn.setAttribute("data-rl-move", "down");
    downBtn.setAttribute("aria-label", `Move ${entry.title} down`);
    downBtn.title = "Move down";
    downBtn.textContent = "↓";
    downBtn.disabled = !isManual || manualIdx >= manualInScope.length - 1;
    downBtn.addEventListener("click", () => {
      if (manualIdx >= manualInScope.length - 1) return;
      const targetNeighborId = manualInScope[manualIdx + 1]!;
      const rawTargetIdx = rawQueue.indexOf(targetNeighborId);
      store.writeReadLater(
        moveReadLaterItem(rawQueue, entry.articleId, rawTargetIdx),
      );
      rerender({ articleId: entry.articleId, action: "down" });
    });

    const finishBtn = document.createElement("button");
    finishBtn.type = "button";
    finishBtn.className = "grove-copy-btn grove-rl-finish";
    finishBtn.setAttribute("data-rl-finish", entry.articleId);
    finishBtn.setAttribute(
      "aria-label",
      `Finish and remove ${entry.title} from Read Later`,
    );
    finishBtn.textContent = "Finish";
    finishBtn.addEventListener("click", () => {
      store.writeReadLater(rawQueue.filter((id) => id !== entry.articleId));
      rerender();
    });

    actions.append(upBtn, downBtn, finishBtn);
    row.append(link, metaEl, actions);
    list.appendChild(row);
  }

  container.appendChild(list);

  if (focusRestoreId) {
    const row = container.querySelector<HTMLElement>(
      `[data-rl-article-id="${focusRestoreId.articleId}"]`,
    );
    const btn = row?.querySelector<HTMLButtonElement>(
      `[data-rl-move="${focusRestoreId.action}"]`,
    );
    if (btn && !btn.disabled) {
      btn.focus({ preventScroll: true });
    } else {
      row
        ?.querySelector<HTMLElement>("button:not(:disabled), a[href]")
        ?.focus({ preventScroll: true });
    }
  }
}
