import {
  createStaticSearchClient,
  hasActiveSearchFilters,
  normalizeExact,
  normalizeFolded,
  type SearchFacets,
  type SearchFilters,
  type SearchHit,
  type SearchMode,
  type StaticSearchClient,
} from "../search/browser.js";
import type { SearchOverlaySnapshot } from "./history.js";

export interface SearchUiController {
  captureSnapshot(): SearchOverlaySnapshot | null;
  restoreSnapshot(snapshot: SearchOverlaySnapshot | null | undefined): void;
  onOverlayOpened(): void;
  onOverlayClosed(): void;
  resetForGenerationChange(): void;
  runSearchNow(): Promise<void>;
  getLastLatencyMs(): number | null;
}

interface PageSearchMeta {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly buildId: string;
  readonly manifestUrl: string;
}

function readPageSearchMeta(): PageSearchMeta {
  const root = document.documentElement;
  return {
    libraryId: root.getAttribute("data-grove-library-id") ?? "default",
    scopeId: root.getAttribute("data-grove-scope-id") ?? "full",
    buildId: root.getAttribute("data-grove-build-id") ?? "",
    manifestUrl:
      root.getAttribute("data-grove-manifest-url") ?? "/_grove/manifest.json",
  };
}

function readScopedFacets(): SearchFacets {
  const raw = document.getElementById("grove-search-facets")?.textContent;
  if (!raw) return { tags: [], directories: [], languages: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<SearchFacets>;
    return {
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      directories: Array.isArray(parsed.directories) ? parsed.directories : [],
      languages: Array.isArray(parsed.languages) ? parsed.languages : [],
    };
  } catch {
    return { tags: [], directories: [], languages: [] };
  }
}

/**
 * Safely appends original-spelling text with literal query highlights via DOM
 * text nodes (never `innerHTML`), preserving diacritics and Unicode sequences.
 */
function iterGraphemes(text: string): Array<{
  readonly segment: string;
  readonly start: number;
  readonly end: number;
}> {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
    const out: Array<{ segment: string; start: number; end: number }> = [];
    for (const part of segmenter.segment(text)) {
      out.push({
        segment: part.segment,
        start: part.index,
        end: part.index + part.segment.length,
      });
    }
    return out;
  }
  const out: Array<{ segment: string; start: number; end: number }> = [];
  for (let i = 0; i < text.length;) {
    const start = i;
    const cp = text.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    while (i < text.length) {
      const nextCp = text.codePointAt(i)!;
      const step = nextCp > 0xffff ? 2 : 1;
      const ch = text.slice(i, i + step);
      if (!/\p{M}/u.test(ch)) break;
      i += step;
    }
    out.push({ segment: text.slice(start, i), start, end: i });
  }
  return out;
}

/**
 * Locates the exact-NFC or accent-folded match range in `originalText` using
 * grapheme clusters so NFD combining marks (`e` + `\u0301`) match NFC queries
 * (`é`) and stay intact inside `<mark>` during folded highlighting.
 */
export function findSearchHighlightRange(
  originalText: string,
  query: string,
): { readonly start: number; readonly end: number } | null {
  const trimmed = query.trim();
  if (!trimmed || !originalText) return null;

  const exactNeedle = normalizeExact(trimmed);
  const foldedNeedle = normalizeFolded(trimmed);
  const graphemes = iterGraphemes(originalText);

  const findRange = (
    folded: boolean,
  ): { readonly start: number; readonly end: number } | null => {
    const needle = folded ? foldedNeedle : exactNeedle;
    if (!needle) return null;
    let mapped = "";
    const starts: number[] = [];
    const ends: number[] = [];
    for (const g of graphemes) {
      const norm = folded
        ? normalizeFolded(g.segment)
        : normalizeExact(g.segment);
      for (let j = 0; j < norm.length; j++) {
        starts.push(g.start);
        ends.push(g.end);
      }
      mapped += norm;
    }
    const idx = mapped.indexOf(needle);
    if (idx === -1) return null;
    const start = starts[idx];
    const end = ends[idx + needle.length - 1];
    if (start === undefined || end === undefined) return null;
    return { start, end };
  };

  return findRange(false) ?? findRange(true);
}

function appendHighlightedText(
  container: HTMLElement,
  originalText: string,
  query: string,
): void {
  const range = findSearchHighlightRange(originalText, query);
  if (!range) {
    container.textContent = originalText;
    return;
  }

  // Provide concise context window around distant body hits while preserving full words.
  const ctxRadius = 72;
  const viewStart = Math.max(0, range.start - ctxRadius);
  const viewEnd = Math.min(originalText.length, range.end + ctxRadius);
  const prefixEllipsis = viewStart > 0 ? "…" : "";
  const suffixEllipsis = viewEnd < originalText.length ? "…" : "";

  if (prefixEllipsis) {
    container.append(document.createTextNode(prefixEllipsis));
  }
  if (range.start > viewStart) {
    container.append(
      document.createTextNode(originalText.slice(viewStart, range.start)),
    );
  }
  const mark = document.createElement("mark");
  mark.className = "grove-search-mark";
  mark.textContent = originalText.slice(range.start, range.end);
  container.append(mark);
  if (range.end < viewEnd) {
    container.append(
      document.createTextNode(originalText.slice(range.end, viewEnd)),
    );
  }
  if (suffixEllipsis) {
    container.append(document.createTextNode(suffixEllipsis));
  }
}

function makeSnippetText(hit: SearchHit): string {
  if (hit.matchKind === "alias" && hit.matchedAlias) {
    return `Matched alias: ${hit.matchedAlias}`;
  }
  return hit.preview;
}

/**
 * Wires the accessible Grove Search dialog (`#grove-search-modal`):
 * - Unified `forceLanguage: "zh"` static client with request freshness & build/library guards
 * - IME composition safety (`isComposing` & `compositionstart`/`compositionend`)
 * - D23 scoped Tags / Directories / Languages filters with zero-result clear action
 * - Real `<a href>` result links and safe `textContent` rendering
 * - Session-only `VisitSnapshot` capture/restore for browser Back
 */
export function bindSearchUi(options: {
  readonly isSearchModalOpen: () => boolean;
  readonly openSearchModal: () => void;
  readonly onBeforeResultNavigate: () => void;
}): SearchUiController {
  let client: StaticSearchClient | null = null;
  let clientGenKey = "";
  let requestCounter = 0;
  let isComposing = false;
  let isOpen = false;
  let mode: SearchMode = "default";
  let filtersExpanded = false;
  let selectedTags = new Set<string>();
  let selectedDirs = new Set<string>();
  let selectedLangs = new Set<string>();
  let currentHits: readonly SearchHit[] = [];
  let selectedIndex = -1;
  let pendingResultsScrollTop: number | null = null;
  let lastLatencyMs: number | null = null;
  let facetsBuiltForGen = "";

  const ensureClient = (): StaticSearchClient => {
    const meta = readPageSearchMeta();
    const key = `${meta.libraryId}::${meta.scopeId}::${meta.buildId}::${meta.manifestUrl}`;
    if (!client || clientGenKey !== key) {
      client?.invalidate();
      client = createStaticSearchClient({
        manifestUrl: meta.manifestUrl,
        libraryId: meta.libraryId,
        scopeId: meta.scopeId,
        buildId: meta.buildId,
      });
      clientGenKey = key;
    }
    return client;
  };

  const getCurrentFilters = (): SearchFilters => ({
    tags: [...selectedTags].sort(),
    directories: [...selectedDirs].sort(),
    languages: [...selectedLangs].sort(),
  });

  const activeFilterCount = (): number =>
    selectedTags.size + selectedDirs.size + selectedLangs.size;

  const syncControlState = (): void => {
    const defaultBtn = document.getElementById("grove-search-mode-default");
    const titleBtn = document.getElementById("grove-search-mode-title");
    if (defaultBtn) {
      const active = mode === "default";
      defaultBtn.classList.toggle("is-active", active);
      defaultBtn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    if (titleBtn) {
      const active = mode === "title-only";
      titleBtn.classList.toggle("is-active", active);
      titleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    const filterToggle = document.getElementById("grove-search-filters-toggle");
    const filterPanel = document.getElementById("grove-search-filters-panel");
    const count = activeFilterCount();
    if (filterToggle) {
      filterToggle.textContent =
        count > 0 ? `Filters (${String(count)})` : "Filters";
      filterToggle.setAttribute(
        "aria-expanded",
        filtersExpanded ? "true" : "false",
      );
      filterToggle.classList.toggle("has-active", count > 0);
    }
    if (filterPanel) {
      filterPanel.hidden = !filtersExpanded;
    }

    const clearBtn = document.getElementById("grove-search-clear-filters");
    if (clearBtn) {
      clearBtn.hidden = count === 0;
    }

    const mount = document.getElementById("grove-search-facets-mount");
    if (mount) {
      mount
        .querySelectorAll<HTMLButtonElement>("button[data-facet-kind]")
        .forEach((chip) => {
          const kind = chip.getAttribute("data-facet-kind");
          const val = chip.getAttribute("data-facet-value") ?? "";
          const on =
            kind === "tag"
              ? selectedTags.has(val)
              : kind === "dir"
                ? selectedDirs.has(val)
                : selectedLangs.has(val);
          chip.setAttribute("aria-pressed", on ? "true" : "false");
          chip.classList.toggle("is-active", on);
        });
    }
  };

  const buildFacetsUi = (): void => {
    const meta = readPageSearchMeta();
    const key = `${meta.libraryId}::${meta.scopeId}::${meta.buildId}`;
    const mount = document.getElementById("grove-search-facets-mount");
    if (!mount) return;
    if (facetsBuiltForGen === key && mount.childElementCount > 0) {
      syncControlState();
      return;
    }
    facetsBuiltForGen = key;
    mount.textContent = "";
    const facets = readScopedFacets();

    const addGroup = (
      label: string,
      hint: string,
      kind: "tag" | "dir" | "lang",
      values: readonly string[],
    ): void => {
      if (values.length === 0) return;
      const group = document.createElement("div");
      group.className = "grove-search-facet-group";

      const head = document.createElement("div");
      head.className = "grove-search-facet-label";
      head.textContent = `${label} (${hint})`;
      group.append(head);

      const list = document.createElement("div");
      list.className = "grove-search-facet-chips";
      for (const value of values) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "grove-search-chip";
        chip.setAttribute("data-facet-kind", kind);
        chip.setAttribute("data-facet-value", value);
        chip.setAttribute("aria-pressed", "false");
        chip.textContent = kind === "lang" ? value.toUpperCase() : value;
        list.append(chip);
      }
      group.append(list);
      mount.append(group);
    };

    addGroup("Tags", "match all", "tag", facets.tags);
    addGroup("Directories", "any, incl. nested", "dir", facets.directories);
    addGroup("Languages", "any", "lang", facets.languages);
    syncControlState();
  };

  const setStatus = (
    state: "idle" | "loading" | "results" | "empty" | "error",
    message: string,
    showZeroClear: boolean,
  ): void => {
    const status = document.getElementById("grove-search-status");
    const zeroWrap = document.getElementById("grove-search-zero-actions");
    if (status) {
      status.setAttribute("data-search-state", state);
      status.textContent = message;
    }
    if (zeroWrap) {
      zeroWrap.hidden = !showZeroClear;
    }
  };

  const syncSelectedOption = (): void => {
    const resultsEl = document.getElementById("grove-search-results");
    if (!resultsEl) return;
    const links = [
      ...resultsEl.querySelectorAll<HTMLAnchorElement>("a.grove-search-result"),
    ];
    links.forEach((link, idx) => {
      const selected = idx === selectedIndex;
      link.classList.toggle("is-selected", selected);
      link.setAttribute("aria-selected", selected ? "true" : "false");
      if (selected) {
        link.scrollIntoView({ block: "nearest" });
      }
    });
  };

  const renderHits = (hits: readonly SearchHit[], query: string): void => {
    const resultsEl = document.getElementById("grove-search-results");
    if (!resultsEl) return;
    resultsEl.textContent = "";

    hits.forEach((hit, idx) => {
      const link = document.createElement("a");
      link.className = "grove-search-result";
      link.href = hit.href;
      link.setAttribute("role", "option");
      link.setAttribute("data-grove-intent", "explicit");
      link.setAttribute("data-article-id", hit.articleId);
      link.setAttribute("data-match-tier", hit.matchTier);
      link.setAttribute("data-match-kind", hit.matchKind);
      link.setAttribute("data-accent-tier", hit.accentTier);
      if (hit.blockId) {
        link.setAttribute("data-block-id", hit.blockId);
      }
      if (hit.matchedAlias) {
        link.setAttribute("data-matched-alias", hit.matchedAlias);
      }
      link.setAttribute(
        "aria-selected",
        idx === selectedIndex ? "true" : "false",
      );

      const topRow = document.createElement("div");
      topRow.className = "grove-search-result-top";

      const title = document.createElement("span");
      title.className = "grove-search-result-title";
      appendHighlightedText(title, hit.title, query);
      topRow.append(title);

      const badges = document.createElement("span");
      badges.className = "grove-search-result-badges";

      const langBadge = document.createElement("span");
      langBadge.className = "grove-search-badge";
      langBadge.textContent = hit.language.toUpperCase();
      badges.append(langBadge);

      if (hit.matchKind === "alias") {
        const aliasBadge = document.createElement("span");
        aliasBadge.className = "grove-search-badge is-alias";
        aliasBadge.textContent = `Alias: ${hit.matchedAlias ?? query}`;
        badges.append(aliasBadge);
      } else if (hit.matchTier === "section-heading") {
        const secBadge = document.createElement("span");
        secBadge.className = "grove-search-badge";
        secBadge.textContent = "Section";
        badges.append(secBadge);
      } else if (hit.isCollapsed) {
        const colBadge = document.createElement("span");
        colBadge.className = "grove-search-badge";
        colBadge.textContent = "Collapsed";
        badges.append(colBadge);
      }

      if (hit.accentTier === "folded") {
        const foldBadge = document.createElement("span");
        foldBadge.className = "grove-search-badge";
        foldBadge.textContent = "Unaccented";
        badges.append(foldBadge);
      }

      topRow.append(badges);

      const metaRow = document.createElement("div");
      metaRow.className = "grove-search-result-meta";
      metaRow.textContent = hit.categoryPath || "Library";

      const preview = document.createElement("div");
      preview.className = "grove-search-result-preview";
      appendHighlightedText(preview, makeSnippetText(hit), query);

      link.append(topRow, metaRow, preview);
      resultsEl.append(link);
    });

    if (pendingResultsScrollTop !== null) {
      resultsEl.scrollTop = pendingResultsScrollTop;
      pendingResultsScrollTop = null;
    }
    syncSelectedOption();
  };

  const clearAllFilters = (): void => {
    selectedTags = new Set<string>();
    selectedDirs = new Set<string>();
    selectedLangs = new Set<string>();
    syncControlState();
  };

  const executeSearch = async (
    preserveSelectedIndex = false,
  ): Promise<void> => {
    const inputEl = document.getElementById(
      "grove-search-input",
    ) as HTMLInputElement | null;
    const rawQuery = inputEl?.value ?? "";
    const trimmed = rawQuery.trim();
    const resultsEl = document.getElementById("grove-search-results");

    if (trimmed.length === 0) {
      requestCounter += 1;
      currentHits = [];
      selectedIndex = -1;
      if (resultsEl) resultsEl.textContent = "";
      setStatus(
        "idle",
        "Search covers approved articles and aliases in this scope.",
        false,
      );
      return;
    }

    requestCounter += 1;
    const myRequestId = requestCounter;
    setStatus("loading", "Searching…", false);

    const filters = getCurrentFilters();
    const searchClient = ensureClient();
    const response = await searchClient.search({
      query: rawQuery,
      mode,
      filters,
      requestId: myRequestId,
      getLatestRequestId: () => requestCounter,
    });

    // Discard stale, superseded, or mismatched library/scope/build responses.
    if (response.discarded || myRequestId !== requestCounter) {
      return;
    }

    if (response.error) {
      currentHits = [];
      selectedIndex = -1;
      if (resultsEl) resultsEl.textContent = "";
      setStatus("error", response.error, false);
      return;
    }

    if (typeof response.latencyMs === "number") {
      lastLatencyMs = response.latencyMs;
    }

    currentHits = response.hits;
    if (currentHits.length === 0) {
      selectedIndex = -1;
      if (resultsEl) resultsEl.textContent = "";
      const hasFilters = hasActiveSearchFilters(filters);
      const msg = hasFilters
        ? `No results for "${trimmed}" with active filters. Clear filters to search all articles in this scope.`
        : `No results found for "${trimmed}".`;
      setStatus("empty", msg, hasFilters);
      return;
    }

    if (!preserveSelectedIndex || selectedIndex >= currentHits.length) {
      selectedIndex = 0;
    }
    const label =
      currentHits.length === 1
        ? "1 result"
        : `${String(currentHits.length)} results`;
    setStatus("results", label, false);
    renderHits(currentHits, trimmed);
  };

  // Delegated UI events bound once on document.
  document.addEventListener("input", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || target.id !== "grove-search-input") return;
    if (isComposing || (event as InputEvent).isComposing) return;
    void executeSearch(false);
  });

  document.addEventListener("compositionstart", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === "grove-search-input") {
      isComposing = true;
    }
  });

  document.addEventListener("compositionend", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === "grove-search-input") {
      isComposing = false;
      void executeSearch(false);
    }
  });

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const modal = document.getElementById("grove-search-modal");
    if (!modal || modal.hidden) return;

    const resultLink = target.closest<HTMLAnchorElement>(
      "a.grove-search-result",
    );
    if (resultLink) {
      const links = [
        ...modal.querySelectorAll<HTMLAnchorElement>("a.grove-search-result"),
      ];
      const idx = links.indexOf(resultLink);
      if (idx >= 0) selectedIndex = idx;
      options.onBeforeResultNavigate();
      return;
    }

    const modeBtn = target.closest<HTMLButtonElement>(
      "button[data-grove-search-mode]",
    );
    if (modeBtn) {
      const nextMode = modeBtn.getAttribute("data-grove-search-mode");
      if (nextMode === "default" || nextMode === "title-only") {
        mode = nextMode;
        syncControlState();
        void executeSearch(false);
      }
      return;
    }

    if (target.closest("#grove-search-filters-toggle")) {
      filtersExpanded = !filtersExpanded;
      syncControlState();
      return;
    }

    if (
      target.closest("#grove-search-clear-filters") ||
      target.closest("#grove-search-zero-clear")
    ) {
      clearAllFilters();
      void executeSearch(false);
      return;
    }

    const chip = target.closest<HTMLButtonElement>("button[data-facet-kind]");
    if (chip) {
      const kind = chip.getAttribute("data-facet-kind");
      const val = chip.getAttribute("data-facet-value") ?? "";
      const set =
        kind === "tag"
          ? selectedTags
          : kind === "dir"
            ? selectedDirs
            : selectedLangs;
      if (set.has(val)) set.delete(val);
      else set.add(val);
      syncControlState();
      void executeSearch(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!options.isSearchModalOpen()) return;
    const modal = document.getElementById("grove-search-modal");
    if (!modal || modal.hidden) return;

    // Strict IME composition guard: never navigate or select while composing.
    if (event.isComposing || isComposing || event.keyCode === 229) {
      return;
    }

    if (event.key === "ArrowDown") {
      if (currentHits.length === 0) return;
      event.preventDefault();
      selectedIndex = (selectedIndex + 1) % currentHits.length;
      syncSelectedOption();
      return;
    }

    if (event.key === "ArrowUp") {
      if (currentHits.length === 0) return;
      event.preventDefault();
      selectedIndex =
        selectedIndex <= 0 ? currentHits.length - 1 : selectedIndex - 1;
      syncSelectedOption();
      return;
    }

    if (event.key === "Enter") {
      const target = event.target as HTMLElement | null;
      if (target?.id !== "grove-search-input") return;
      if (currentHits.length === 0) return;
      event.preventDefault();
      const idx = selectedIndex >= 0 ? selectedIndex : 0;
      const links = modal.querySelectorAll<HTMLAnchorElement>(
        "a.grove-search-result",
      );
      const chosen = links[idx];
      if (chosen) {
        selectedIndex = idx;
        options.onBeforeResultNavigate();
        chosen.click();
      }
    }
  });

  return {
    captureSnapshot: () => {
      const inputEl = document.getElementById(
        "grove-search-input",
      ) as HTMLInputElement | null;
      const resultsEl = document.getElementById("grove-search-results");
      const query = inputEl?.value ?? "";
      if (!isOpen && !query && activeFilterCount() === 0) return null;
      return {
        open: isOpen,
        query,
        mode,
        filters: {
          tags: [...selectedTags].sort(),
          directories: [...selectedDirs].sort(),
          languages: [...selectedLangs].sort(),
        },
        filtersExpanded,
        selectedIndex,
        resultsScrollTop: resultsEl ? resultsEl.scrollTop : 0,
      };
    },
    restoreSnapshot: (snapshot) => {
      if (!snapshot) return;
      buildFacetsUi();
      const inputEl = document.getElementById(
        "grove-search-input",
      ) as HTMLInputElement | null;
      if (inputEl) inputEl.value = snapshot.query;
      mode = snapshot.mode;
      selectedTags = new Set(snapshot.filters.tags);
      selectedDirs = new Set(snapshot.filters.directories);
      selectedLangs = new Set(snapshot.filters.languages);
      filtersExpanded = snapshot.filtersExpanded;
      selectedIndex = snapshot.selectedIndex;
      pendingResultsScrollTop = snapshot.resultsScrollTop;
      syncControlState();
      if (snapshot.open) {
        options.openSearchModal();
      }
      if (snapshot.query.trim().length > 0) {
        void executeSearch(true);
      }
    },
    onOverlayOpened: () => {
      isOpen = true;
      buildFacetsUi();
      syncControlState();
    },
    onOverlayClosed: () => {
      isOpen = false;
      isComposing = false;
    },
    resetForGenerationChange: () => {
      client?.invalidate();
      client = null;
      clientGenKey = "";
      facetsBuiltForGen = "";
      requestCounter += 1;
      currentHits = [];
      selectedIndex = -1;
      clearAllFilters();
    },
    runSearchNow: () => executeSearch(false),
    getLastLatencyMs: () => lastLatencyMs,
  };
}
