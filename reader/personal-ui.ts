import {
  HIGHLIGHT_COLORS,
  TEXT_VERSION,
  createWholeBlockAnchor,
  isIndivisibleBlock,
  type Anchor,
  type AttachmentState,
  type HighlightColor,
  type IndivisibleBlockKind,
  type NoteCategory,
  type NoteDraftRecord,
  type NoteRecord,
  type ProcessingState,
} from "../core/index.js";
import {
  captureDomSelectionAnchor,
  collectArticleCanonicalBlocks,
  renderArticleAnnotations,
  verifyAndResolveNoteAnchor,
  type ResolvedNoteForArticle,
} from "./personal-anchors.js";
import {
  PersonalApiError,
  createOperationId,
  type ListNotesParams,
  type PersonalApiClient,
} from "./personal-api.js";

const NOTE_CATEGORIES: readonly NoteCategory[] = [
  "Personal Note",
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
  "Bookmark",
];

const FEEDBACK_CATEGORIES: readonly NoteCategory[] = [
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
];

const NOTE_HINTS: Readonly<Record<NoteCategory, string>> = {
  "Personal Note": "Private note for your own reference.",
  Question: "Ask for an explanation or answer.",
  Correction: "Point out an error and suggest a correction.",
  Improvement: "Suggest an addition or clearer wording.",
  Discussion: "Open a topic for discussion.",
  Bookmark: "Mark this passage or article. Comment is optional.",
};

interface CatalogEntry {
  readonly articleId: string;
  readonly title: string;
  readonly route: string;
  readonly categoryPath: string;
  readonly categoryLabel: string;
}

interface RetiredEntry {
  readonly articleId: string;
  readonly formerUrl: string;
  readonly route: string;
}

interface DraftMetaRecord {
  readonly anchor: Anchor;
  readonly parentNoteId?: string | undefined;
  readonly highlightColor?: HighlightColor | undefined;
  readonly agentKeepOut?: boolean | undefined;
}

interface NotesFilterState {
  category: string;
  attachmentState: string;
  articleId: string;
  libraryCategory: string;
  color: string;
  dateFrom: string;
  dateTo: string;
}

function emptyFilters(): NotesFilterState {
  return {
    category: "",
    attachmentState: "",
    articleId: "",
    libraryCategory: "",
    color: "",
    dateFrom: "",
    dateTo: "",
  };
}

function hasSelectionEvidence(anchor: Anchor): boolean {
  return (
    anchor.scope === "selection" &&
    typeof anchor.selectedText === "string" &&
    anchor.selectedText.length > 0 &&
    typeof anchor.startBlockId === "string" &&
    anchor.startBlockId.length > 0
  );
}

function readCatalogs(): {
  readonly activeById: Map<string, CatalogEntry>;
  readonly retiredById: Map<string, RetiredEntry>;
  readonly libraryCategories: readonly string[];
} {
  const active: CatalogEntry[] = (() => {
    try {
      const raw = document.getElementById("grove-list-catalog")?.textContent;
      return raw ? (JSON.parse(raw) as CatalogEntry[]) : [];
    } catch {
      return [];
    }
  })();
  const retired: RetiredEntry[] = (() => {
    try {
      const raw = document.getElementById("grove-retired-catalog")?.textContent;
      return raw ? (JSON.parse(raw) as RetiredEntry[]) : [];
    } catch {
      return [];
    }
  })();
  const cats = new Set<string>();
  for (const item of active) {
    if (item.categoryLabel) cats.add(item.categoryLabel);
  }
  return {
    activeById: new Map(active.map((a) => [a.articleId, a])),
    retiredById: new Map(retired.map((r) => [r.articleId, r])),
    libraryCategories: [...cats].sort(),
  };
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const CLOSE_ICON_SVG =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const SHIELD_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6l7-3z"/></svg>';
const HIGHLIGHT_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 4.5 19.5 8.5 9 19H5v-4L15.5 4.5zM4 21h16"/></svg>';
const CHECK_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
const NOTE_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5z"/></svg>';
const QUOTE_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 11H6a2 2 0 0 1 2-4h1V5H8a4 4 0 0 0-4 4v6h6v-4zm10 0h-4a2 2 0 0 1 2-4h1V5h-1a4 4 0 0 0-4 4v6h6v-4z"/></svg>';
const ALERT_ICON_SVG =
  '<svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/></svg>';
const REFRESH_ICON_SVG =
  '<svg class="grove-icon grove-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>';
const EMPTY_ICON_SVG =
  '<svg class="grove-icon grove-notes-empty-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13h4l2 3h4l2-3h4"/><path d="M5.5 5h13L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5l1.5-8z"/></svg>';
const CHEVRON_RIGHT_ICON_SVG =
  '<svg class="grove-icon grove-icon-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

const EMPTY_VIEW_COPY: Readonly<
  Record<string, { readonly title: string; readonly desc: string }>
> = {
  active: {
    title: "No active notes yet",
    desc: "Select text or use the article note button to add one.",
  },
  highlights: {
    title: "No highlights yet",
    desc: "Select text in an article and pick a highlight color to save it here.",
  },
  updates: {
    title: "No updates yet",
    desc: "Resolved answers and article updates will appear here.",
  },
  withdrawn: {
    title: "No withdrawn notes",
    desc: "Notes you withdraw stay here and can be restored anytime.",
  },
  archive: {
    title: "Archive is empty",
    desc: "Processed notes and their recorded outcomes will appear here.",
  },
};

function countActiveFilters(view: string, filters: NotesFilterState): number {
  let count = 0;
  if (filters.articleId) count++;
  if (view === "highlights") {
    if (filters.libraryCategory) count++;
    if (filters.color) count++;
    if (filters.attachmentState) count++;
    if (filters.dateFrom) count++;
    if (filters.dateTo) count++;
  } else if (view === "updates") {
    if (filters.category) count++;
  } else {
    if (filters.category) count++;
    if (filters.attachmentState) count++;
  }
  return count;
}

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  article: "Article",
  section: "Section",
  selection: "Selection",
  block: "Block",
};

const BLOCK_KIND_LABELS: Readonly<Record<string, string>> = {
  heading: "Heading",
  paragraph: "Paragraph",
  code: "Code",
  "table-cell": "Table",
  caption: "Caption",
  disclosure: "Details",
  footnote: "Footnote",
  "display-math": "Formula",
  figure: "Figure",
  "mermaid-diagram": "Diagram",
};

function toneForNoteRecord(note: {
  readonly category: NoteCategory;
  readonly highlightColor?: HighlightColor | undefined;
}): string {
  if (note.highlightColor) {
    return note.highlightColor.toLowerCase();
  }
  switch (note.category) {
    case "Personal Note":
      return "note";
    case "Question":
      return "question";
    case "Correction":
      return "correction";
    case "Improvement":
      return "improvement";
    case "Discussion":
      return "discussion";
    case "Bookmark":
      return "bookmark";
  }
}

function makeBadge(text: string, variant?: string): HTMLSpanElement {
  return el(
    "span",
    variant ? `grove-note-badge ${variant}` : "grove-note-badge",
    text,
  );
}

function makePrimaryNoteBadge(note: {
  readonly category: NoteCategory;
  readonly highlightColor?: HighlightColor | undefined;
}): HTMLSpanElement {
  if (note.highlightColor) {
    const c = note.highlightColor.toLowerCase();
    const badge = el("span", `grove-note-badge is-${c}`);
    const mark = el("span", `grove-swatch-mark is-${c}`);
    mark.setAttribute("aria-hidden", "true");
    badge.append(
      mark,
      document.createTextNode(`${note.highlightColor} Highlight`),
    );
    return badge;
  }
  return makeBadge(note.category, `is-${toneForNoteRecord(note)}`);
}

function makeCloseIconBtn(
  ariaLabel: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = el("button", "grove-icon-btn");
  btn.type = "button";
  btn.setAttribute("aria-label", ariaLabel);
  btn.title = ariaLabel;
  btn.innerHTML = CLOSE_ICON_SVG;
  btn.addEventListener("click", onClick);
  return btn;
}

function resolveArticleDisplayTitle(
  articleId: string,
  catalogs?: ReturnType<typeof readCatalogs>,
): string {
  const liveArticle = document.querySelector<HTMLElement>(
    "article.grove-article",
  );
  if (liveArticle?.getAttribute("data-article-id") === articleId) {
    const title = liveArticle.getAttribute("data-article-title")?.trim();
    if (title) return title;
  }
  const cats = catalogs ?? readCatalogs();
  const active = cats.activeById.get(articleId);
  if (active?.title) return active.title;
  const retired = cats.retiredById.get(articleId);
  if (retired?.formerUrl) return `${retired.formerUrl} (Retired)`;
  return articleId;
}

export interface PersonalUiController {
  onRouteChanged(meta: {
    readonly routeKind: string;
    readonly articleId: string | null;
    readonly contentVersion: string | null;
    readonly pathname: string;
    readonly hash: string;
  }): Promise<void>;
  onBeforeSwap(): void;
  onEscape(): boolean;
  hasBlockingOverlay(): boolean;
  isEditing(): boolean;
  onRevoked(reason: string): void;
  onBuildUpdated(changedArticleIds: readonly string[]): void;
  onBuildError(message: string): void;
  captureFilterSnapshot(): Readonly<Record<string, unknown>> | null;
  restoreFilterSnapshot(extra: Readonly<Record<string, unknown>> | null): void;
  showToast(
    message: string,
    opts?: {
      readonly isError?: boolean;
      readonly actionLabel?: string;
      readonly onAction?: () => void;
    },
  ): void;
  clearForRebind(): void;
}

export interface CreatePersonalUiOptions {
  readonly libraryId: string;
  readonly scopeId: string;
  readonly basePath: string;
  readonly api: PersonalApiClient;
}

export function createPersonalUi(
  options: CreatePersonalUiOptions,
): PersonalUiController {
  const basePath = options.basePath.replace(/\/+$/, "");
  const draftMetaKey = `grove:personal:${options.libraryId}:${options.scopeId}:draftMeta`;

  const readDraftMetaMap = (): Record<string, DraftMetaRecord> => {
    try {
      const raw = window.localStorage.getItem(draftMetaKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, DraftMetaRecord>;
      }
    } catch {
      // Ignore restricted localStorage; editor still works in memory.
    }
    return {};
  };

  const writeDraftMeta = (
    draftId: string,
    meta: DraftMetaRecord | null,
  ): void => {
    try {
      const map = readDraftMetaMap();
      if (meta === null) {
        delete map[draftId];
      } else {
        map[draftId] = meta;
      }
      window.localStorage.setItem(draftMetaKey, JSON.stringify(map));
    } catch {
      // Ignore restricted storage.
    }
  };

  // --- Shared runtime state ---
  let currentArticleId: string | null = null;
  let currentContentVersion: string | null = null;
  let currentRouteKind = "home";
  let currentNotesView: string | null = null;
  let articleNotes: ResolvedNoteForArticle[] = [];
  let notesById = new Map<string, ResolvedNoteForArticle>();
  let articleRequestGen = 0;
  let listRequestGen = 0;
  let filterState: NotesFilterState = emptyFilters();
  let restoredFilterForNextRoute = false;
  let lastListItems: NoteRecord[] = [];
  let lastListCursor = "";
  let revokedState = false;

  // Selection toolbar state
  let currentSelectionAnchor: Anchor | null = null;
  let currentSelectionArticleId: string | null = null;
  let pendingHighlightOp: {
    readonly operationId: string;
    readonly articleId: string;
    readonly anchor: Anchor;
    readonly color: HighlightColor;
  } | null = null;

  // Popover state
  let activePopoverTrigger: HTMLElement | null = null;
  let activePopoverNoteIds: readonly string[] = [];
  let activePopoverSelectedId: string | null = null;

  // Editor state
  interface EditorSession {
    draftId: string;
    draftRevision: number;
    articleId: string;
    existingNote: NoteRecord | null;
    anchor: Anchor;
    parentNoteId: string | undefined;
    category: NoteCategory;
    body: string;
    highlightColor: HighlightColor | undefined;
    agentKeepOut: boolean;
    pendingRemoveConfirm: boolean;
    operationId: string;
    lastSaveFingerprint: string;
    autosaveTimer: ReturnType<typeof setTimeout> | null;
    conflictCurrent: NoteRecord | null;
    trigger: HTMLElement | null;
    dirty: boolean;
  }
  let editor: EditorSession | null = null;

  // Reattach state
  let reattachNote: NoteRecord | null = null;
  let reattachTrigger: HTMLElement | null = null;

  // --- Persistent fixed overlay containers (zero layout shift) ---
  const ensureEl = (id: string, cls: string, role?: string): HTMLElement => {
    let existing = document.getElementById(id);
    if (!existing) {
      existing = document.createElement("div");
      existing.id = id;
      existing.className = cls;
      existing.setAttribute("data-pagefind-ignore", "true");
      existing.setAttribute("data-grove-ignore", "true");
      if (role) existing.setAttribute("role", role);
      existing.hidden = true;
      document.body.appendChild(existing);
    }
    return existing;
  };

  const getSelectionToolbar = (): HTMLElement => {
    let tb = document.getElementById("grove-selection-toolbar");
    if (tb) return tb;
    tb = ensureEl(
      "grove-selection-toolbar",
      "grove-selection-toolbar",
      "toolbar",
    );
    tb.setAttribute("aria-label", "Selection annotation tools");

    const hlBtn = el("button", "grove-sel-btn");
    hlBtn.type = "button";
    hlBtn.id = "grove-sel-highlight-btn";
    hlBtn.innerHTML = HIGHLIGHT_ICON_SVG;
    hlBtn.appendChild(document.createTextNode("Highlight"));
    hlBtn.title = "Highlight (Yellow)";

    const swatches = el("div", "grove-sel-swatches");
    swatches.setAttribute("role", "group");
    swatches.setAttribute("aria-label", "Highlight color");
    for (const color of HIGHLIGHT_COLORS) {
      const c = color.toLowerCase();
      const sBtn = el("button", `grove-sel-swatch is-${c}`, "A");
      sBtn.type = "button";
      sBtn.setAttribute("data-grove-hl-color", color);
      sBtn.setAttribute("aria-label", `Highlight ${color}`);
      sBtn.title = `Highlight ${color}`;
      sBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void createQuickHighlight(color);
      });
      swatches.appendChild(sBtn);
    }

    const divider = el("span", "grove-sel-divider");
    divider.setAttribute("aria-hidden", "true");

    const addNoteBtn = el("button", "grove-sel-btn");
    addNoteBtn.type = "button";
    addNoteBtn.id = "grove-sel-add-note-btn";
    addNoteBtn.innerHTML = NOTE_ICON_SVG;
    addNoteBtn.appendChild(document.createTextNode("Add note"));

    const quoteBtn = el("button", "grove-sel-btn");
    quoteBtn.type = "button";
    quoteBtn.id = "grove-sel-quote-btn";
    quoteBtn.innerHTML = QUOTE_ICON_SVG;
    quoteBtn.appendChild(document.createTextNode("Copy quote"));

    hlBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void createQuickHighlight("Yellow");
    });
    addNoteBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (currentSelectionAnchor && currentSelectionArticleId) {
        const anchor = currentSelectionAnchor;
        const artId = currentSelectionArticleId;
        hideSelectionToolbar();
        window.getSelection()?.removeAllRanges();
        openEditor({
          articleId: artId,
          anchor,
          existingNote: null,
          trigger: document.getElementById("grove-add-note-btn"),
        });
      }
    });
    quoteBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const text = currentSelectionAnchor?.selectedText ?? "";
      if (!text) return;
      const articleTitle =
        document
          .querySelector("article.grove-article")
          ?.getAttribute("data-article-title") ?? document.title;
      const url = window.location.origin + window.location.pathname;
      const md = `> ${text.replace(/\n/g, "\n> ")}\n\n[${articleTitle}](${url})`;
      void copyWithFallback(md, "Quote citation copied");
      hideSelectionToolbar();
    });

    tb.append(hlBtn, swatches, divider, addNoteBtn, quoteBtn);
    return tb;
  };

  const getPopover = (): HTMLElement => {
    const p = ensureEl("grove-note-popover", "grove-note-popover", "dialog");
    p.setAttribute("aria-label", "Annotation details");
    p.tabIndex = -1;
    return p;
  };

  const getEditorBackdrop = (): HTMLElement => {
    const b = ensureEl(
      "grove-note-editor-modal",
      "grove-personal-modal-backdrop",
      "dialog",
    );
    b.setAttribute("aria-modal", "true");
    b.setAttribute("aria-label", "Note editor");
    return b;
  };

  const getReattachBackdrop = (): HTMLElement => {
    const b = ensureEl(
      "grove-reattach-modal",
      "grove-personal-modal-backdrop",
      "dialog",
    );
    b.setAttribute("aria-modal", "true");
    b.setAttribute("aria-label", "Reattach note");
    return b;
  };

  const getToast = (): HTMLElement =>
    ensureEl("grove-personal-toast", "grove-personal-toast", "status");

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const showToast: PersonalUiController["showToast"] = (message, opts) => {
    const toast = getToast();
    toast.innerHTML = "";
    toast.classList.toggle("is-error", opts?.isError === true);
    toast.appendChild(el("span", undefined, message));
    if (opts?.actionLabel && opts?.onAction) {
      const actionBtn = el(
        "button",
        "grove-btn grove-btn-sm",
        opts.actionLabel,
      );
      actionBtn.type = "button";
      actionBtn.addEventListener("click", () => {
        toast.hidden = true;
        opts.onAction!();
      });
      toast.appendChild(actionBtn);
    }
    const closeBtn = el("button", "grove-btn grove-btn-sm", "Dismiss");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      toast.hidden = true;
    });
    toast.appendChild(closeBtn);
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    if (!opts?.isError && !opts?.actionLabel) {
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, 3600);
    }
  };

  const copyWithFallback = async (
    text: string,
    okMsg: string,
  ): Promise<void> => {
    try {
      if (
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
        return;
      }
    } catch {
      // Fall through to selectable fallback toast.
    }
    const toast = getToast();
    toast.innerHTML = "";
    toast.classList.remove("is-error");
    toast.appendChild(el("span", undefined, "Copy unavailable — select text:"));
    const ta = el("textarea", "grove-editor-textarea");
    ta.readOnly = true;
    ta.value = text;
    ta.style.minHeight = "64px";
    toast.appendChild(ta);
    const closeBtn = el("button", "grove-btn grove-btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      toast.hidden = true;
    });
    toast.appendChild(closeBtn);
    toast.hidden = false;
    ta.select();
  };

  const updateHeaderNoteBadge = (): void => {
    const badge = document.getElementById("grove-article-note-count");
    if (!badge) return;
    const count = articleNotes.length;
    if (count > 0) {
      badge.textContent = String(count);
      badge.hidden = false;
    } else {
      badge.textContent = "";
      badge.hidden = true;
    }
  };

  const hideSelectionToolbar = (): void => {
    const tb = document.getElementById("grove-selection-toolbar");
    if (tb) {
      tb.hidden = true;
    }
    currentSelectionAnchor = null;
    currentSelectionArticleId = null;
  };

  const hidePopover = (restoreFocus = true): void => {
    const pop = document.getElementById("grove-note-popover");
    if (!pop || pop.hidden) {
      activePopoverTrigger = null;
      activePopoverNoteIds = [];
      activePopoverSelectedId = null;
      return;
    }
    pop.hidden = true;
    document
      .querySelectorAll('[data-grove-note-ids][aria-expanded="true"]')
      .forEach((node) => node.setAttribute("aria-expanded", "false"));
    const trigger = activePopoverTrigger;
    activePopoverTrigger = null;
    activePopoverNoteIds = [];
    activePopoverSelectedId = null;
    if (restoreFocus && trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
    }
  };

  const rerenderCurrentArticle = (): void => {
    const bodyEl = document.getElementById("grove-article-body");
    if (!bodyEl || !currentArticleId || !currentContentVersion) return;
    renderArticleAnnotations(bodyEl, currentContentVersion, articleNotes, {
      onOpenNotes: (ids, trigger) => showPopover(ids, trigger),
      onAddSectionNote: (_el, anchor) => {
        if (currentArticleId) {
          openEditor({
            articleId: currentArticleId,
            anchor,
            existingNote: null,
            trigger: _el,
          });
        }
      },
      onAddBlockNote: (_el, anchor) => {
        if (currentArticleId) {
          openEditor({
            articleId: currentArticleId,
            anchor,
            existingNote: null,
            trigger: _el,
          });
        }
      },
    });
    updateHeaderNoteBadge();
  };

  const refreshAfterNoteMutation = async (
    updated: NoteRecord,
  ): Promise<void> => {
    if (
      currentRouteKind === "article" &&
      currentArticleId === updated.articleId
    ) {
      await loadArticleNotes(currentArticleId, currentContentVersion ?? "");
    } else if (currentRouteKind === "notes" && currentNotesView) {
      await loadNotesView(currentNotesView);
    }
  };

  const createQuickHighlight = async (color: HighlightColor): Promise<void> => {
    if (revokedState) {
      showToast("Binding changed — reload to connect", { isError: true });
      return;
    }
    const anchor = currentSelectionAnchor;
    const articleId = currentSelectionArticleId;
    if (!anchor || !articleId || !hasSelectionEvidence(anchor)) {
      showToast("Select text inside an article paragraph to highlight.", {
        isError: true,
      });
      return;
    }

    const op =
      pendingHighlightOp &&
      pendingHighlightOp.articleId === articleId &&
      pendingHighlightOp.color === color &&
      pendingHighlightOp.anchor.selectedText === anchor.selectedText
        ? pendingHighlightOp
        : {
            operationId: createOperationId("op"),
            articleId,
            anchor,
            color,
          };
    pendingHighlightOp = op;
    hideSelectionToolbar();
    window.getSelection()?.removeAllRanges();

    try {
      const created = await options.api.createNote({
        operationId: op.operationId,
        articleId: op.articleId,
        category: "Bookmark",
        body: "",
        highlightColor: op.color,
        anchor: op.anchor,
      });
      pendingHighlightOp = null;
      await refreshAfterNoteMutation(created);
      showToast(`${color} highlight saved`);
    } catch (err) {
      const msg =
        err instanceof PersonalApiError
          ? err.message
          : "Could not save highlight";
      showToast(`Highlight failed: ${msg}`, {
        isError: true,
        actionLabel: "Retry",
        onAction: () => {
          void retryPendingHighlight(op);
        },
      });
    }
  };

  const retryPendingHighlight = async (op: {
    readonly operationId: string;
    readonly articleId: string;
    readonly anchor: Anchor;
    readonly color: HighlightColor;
  }): Promise<void> => {
    try {
      const created = await options.api.createNote({
        operationId: op.operationId,
        articleId: op.articleId,
        category: "Bookmark",
        body: "",
        highlightColor: op.color,
        anchor: op.anchor,
      });
      pendingHighlightOp = null;
      await refreshAfterNoteMutation(created);
      showToast(`${op.color} highlight saved`);
    } catch (err) {
      const msg =
        err instanceof PersonalApiError
          ? err.message
          : "Could not save highlight";
      showToast(`Highlight failed: ${msg}`, {
        isError: true,
        actionLabel: "Retry",
        onAction: () => {
          void retryPendingHighlight(op);
        },
      });
    }
  };

  // --- Inline Popover / Mobile Sheet ---
  const showPopover = (
    noteIds: readonly string[],
    trigger: HTMLElement,
  ): void => {
    const pop = getPopover();
    const isSame =
      !pop.hidden &&
      activePopoverTrigger === trigger &&
      activePopoverNoteIds.join(",") === noteIds.join(",");
    if (isSame) {
      hidePopover(true);
      return;
    }
    hidePopover(false);
    activePopoverTrigger = trigger;
    activePopoverNoteIds = [...noteIds];
    activePopoverSelectedId = noteIds[0] ?? null;
    trigger.setAttribute("aria-expanded", "true");
    renderPopoverContents();

    const narrow = window.matchMedia("(max-width: 760px)").matches;
    pop.classList.toggle("is-sheet", narrow);
    pop.hidden = false;

    if (!narrow) {
      const tRect = trigger.getBoundingClientRect();
      const rail = document.getElementById("grove-right-rail");
      const maxRight =
        rail && rail.offsetParent !== null
          ? rail.getBoundingClientRect().left - 12
          : window.innerWidth - 16;
      const width = pop.offsetWidth || 340;
      const height = pop.offsetHeight || 220;
      const left = Math.max(12, Math.min(tRect.left, maxRight - width));
      const below = tRect.bottom + 8;
      const above = tRect.top - height - 8;
      const top =
        below + height <= window.innerHeight - 12 ? below : Math.max(64, above);
      pop.style.left = `${String(Math.round(left))}px`;
      pop.style.top = `${String(Math.round(top))}px`;
    } else {
      pop.style.removeProperty("left");
      pop.style.removeProperty("top");
    }
    pop.focus({ preventScroll: true });
  };

  const renderPopoverContents = (): void => {
    const pop = getPopover();
    pop.innerHTML = "";
    const resolvedList = activePopoverNoteIds
      .map((id) => notesById.get(id))
      .filter((x): x is ResolvedNoteForArticle => x !== undefined);
    if (resolvedList.length === 0) {
      pop.appendChild(el("p", "grove-note-pop-body", "Note unavailable."));
      return;
    }
    const selected =
      resolvedList.find((r) => r.note.noteId === activePopoverSelectedId) ??
      resolvedList[0]!;
    const activeIndex = resolvedList.findIndex(
      (r) => r.note.noteId === selected.note.noteId,
    );
    activePopoverSelectedId = selected.note.noteId;

    const head = el("div", "grove-note-pop-head");
    const badges = el("div", "grove-note-badges");
    badges.appendChild(makePrimaryNoteBadge(selected.note));
    if (selected.note.agentKeepOut) {
      badges.appendChild(makeBadge("Agent Keep Out", "is-protected"));
    }
    const closeBtn = makeCloseIconBtn("Close note details", () =>
      hidePopover(true),
    );
    head.append(badges, closeBtn);
    pop.appendChild(head);

    if (resolvedList.length > 1) {
      const overlapBar = el("div", "grove-note-overlap-bar");
      const tabs = el("div", "grove-note-overlap-tabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "Overlapping annotations");
      resolvedList.forEach((item, idx) => {
        const isActive = item.note.noteId === selected.note.noteId;
        const tone = toneForNoteRecord(item.note);
        let tab: HTMLButtonElement;
        if (item.note.highlightColor) {
          tab = el(
            "button",
            `grove-note-overlap-tab is-swatch is-${tone}${isActive ? " is-active" : ""}`,
          );
          if (isActive) {
            tab.innerHTML = CHECK_ICON_SVG;
          } else {
            tab.textContent = "A";
          }
          const desc = `${item.note.highlightColor} highlight`;
          tab.setAttribute(
            "aria-label",
            `${desc} (${String(idx + 1)} of ${String(resolvedList.length)})`,
          );
          tab.title = desc;
        } else {
          tab = el(
            "button",
            `grove-note-overlap-tab is-tone-chip is-${tone}${isActive ? " is-active" : ""}`,
          );
          if (isActive) {
            tab.innerHTML = CHECK_ICON_SVG;
            tab.appendChild(document.createTextNode(item.note.category));
          } else {
            const dot = el("span", `grove-tone-dot is-${tone}`);
            dot.setAttribute("aria-hidden", "true");
            tab.append(dot, document.createTextNode(item.note.category));
          }
          tab.setAttribute(
            "aria-label",
            `${item.note.category} (${String(idx + 1)} of ${String(resolvedList.length)})`,
          );
          tab.title = item.note.category;
        }
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", isActive ? "true" : "false");
        tab.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const nextId = item.note.noteId;
          activePopoverSelectedId = nextId;
          renderPopoverContents();
          const activeBtn = pop.querySelector<HTMLElement>(
            '.grove-note-overlap-tab[aria-selected="true"]',
          );
          activeBtn?.focus({ preventScroll: true });
        });
        tabs.appendChild(tab);
      });
      const counter = el(
        "span",
        "grove-note-overlap-count",
        `${String(activeIndex + 1)} / ${String(resolvedList.length)}`,
      );
      counter.setAttribute("aria-live", "polite");
      overlapBar.append(tabs, counter);
      pop.appendChild(overlapBar);
    }

    if (selected.note.anchor.selectedText) {
      pop.appendChild(
        el(
          "blockquote",
          `grove-note-pop-quote is-${toneForNoteRecord(selected.note)}`,
          selected.note.anchor.selectedText,
        ),
      );
    }
    if (selected.note.body) {
      pop.appendChild(el("p", "grove-note-pop-body", selected.note.body));
    } else if (selected.note.category === "Bookmark") {
      pop.appendChild(el("p", "grove-note-card-date", "No note added yet."));
    }

    const actions = el("div", "grove-note-pop-actions");
    if (selected.note.processingState === "Active") {
      const editBtn = el("button", "grove-btn grove-btn-sm", "Edit");
      editBtn.type = "button";
      editBtn.addEventListener("click", () => {
        const trig = activePopoverTrigger;
        hidePopover(false);
        openEditor({
          articleId: selected.note.articleId,
          anchor: selected.note.anchor,
          existingNote: selected.note,
          trigger: trig,
        });
      });
      actions.appendChild(editBtn);

      if (selected.effectiveAttachment === "Detached") {
        const reBtn = el("button", "grove-btn grove-btn-sm", "Reattach");
        reBtn.type = "button";
        reBtn.addEventListener("click", () => {
          const trig = activePopoverTrigger;
          hidePopover(false);
          openReattachModal(selected.note, trig);
        });
        actions.appendChild(reBtn);
      }

      const wdBtn = el(
        "button",
        "grove-btn grove-btn-sm grove-btn-danger",
        "Withdraw",
      );
      wdBtn.type = "button";
      wdBtn.addEventListener("click", () => {
        void (async () => {
          try {
            const updated = await options.api.withdrawNote(
              selected.note.noteId,
              {
                operationId: createOperationId("op"),
                expectedRevision: selected.note.revision,
              },
            );
            hidePopover(false);
            await refreshAfterNoteMutation(updated);
            showToast("Note withdrawn");
          } catch (err) {
            showToast(
              err instanceof PersonalApiError ? err.message : "Withdraw failed",
              { isError: true },
            );
          }
        })();
      });
      actions.appendChild(wdBtn);
    }

    const viewAll = el("a", "grove-inline-link", "View all notes");
    viewAll.href = `${basePath}/notes/`;
    viewAll.setAttribute("data-grove-intent", "ordinary");
    viewAll.style.marginLeft = "auto";
    actions.appendChild(viewAll);
    pop.appendChild(actions);
  };

  // --- Shared Note Editor Modal (D12, D13, D14, D29, V03 visualViewport) ---
  const flushDraftAutosave = async (
    session: EditorSession,
    statusEl: HTMLElement | null,
  ): Promise<void> => {
    if (session.autosaveTimer) {
      clearTimeout(session.autosaveTimer);
      session.autosaveTimer = null;
    }
    if (revokedState) return;
    if (statusEl) {
      statusEl.textContent = "Saving draft…";
      statusEl.classList.remove("is-error");
    }
    try {
      const savedDraft = await options.api.putDraft(session.draftId, {
        articleId: session.articleId,
        ...(session.existingNote
          ? { targetNoteId: session.existingNote.noteId }
          : {}),
        ...(session.existingNote
          ? { baseRevision: session.existingNote.revision }
          : {}),
        category: session.category,
        body: session.body,
        ...(session.draftRevision > 0
          ? { expectedDraftRevision: session.draftRevision }
          : { expectedDraftRevision: 0 }),
      });
      if (editor && editor.draftId === session.draftId) {
        editor.draftRevision = savedDraft.draftRevision;
        const discardEl = document.getElementById("grove-editor-discard");
        if (discardEl) discardEl.hidden = false;
      }
      if (!session.existingNote) {
        writeDraftMeta(session.draftId, {
          anchor: session.anchor,
          parentNoteId: session.parentNoteId,
          highlightColor: session.highlightColor,
          agentKeepOut: session.agentKeepOut,
        });
      }
      if (statusEl && editor?.draftId === session.draftId) {
        statusEl.textContent = "Draft saved on this device";
        statusEl.classList.remove("is-error");
      }
    } catch {
      if (statusEl && editor?.draftId === session.draftId) {
        statusEl.textContent = "Save failed — input kept in memory";
        statusEl.classList.add("is-error");
      }
    }
  };

  const scheduleDraftAutosave = (
    session: EditorSession,
    statusEl: HTMLElement,
  ): void => {
    if (session.autosaveTimer) clearTimeout(session.autosaveTimer);
    statusEl.textContent = "Saving draft…";
    statusEl.classList.remove("is-error");
    session.autosaveTimer = setTimeout(() => {
      void flushDraftAutosave(session, statusEl);
    }, 350);
  };

  const openEditor = (input: {
    readonly articleId: string;
    readonly anchor: Anchor;
    readonly existingNote: NoteRecord | null;
    readonly parentNote?: NoteRecord;
    readonly draft?: NoteDraftRecord;
    readonly trigger: HTMLElement | null;
  }): void => {
    hidePopover(false);
    hideSelectionToolbar();
    const metaMap = readDraftMetaMap();
    const draftMeta = input.draft ? metaMap[input.draft.draftId] : undefined;
    const inheritedProtected =
      input.existingNote?.agentKeepOut ??
      draftMeta?.agentKeepOut ??
      input.parentNote?.agentKeepOut ??
      false;

    const draftId =
      input.draft?.draftId ??
      (input.existingNote
        ? `draft-${input.existingNote.noteId}`
        : createOperationId("draft"));

    editor = {
      draftId,
      draftRevision: input.draft?.draftRevision ?? 0,
      articleId: input.articleId,
      existingNote: input.existingNote,
      anchor: draftMeta?.anchor ?? input.anchor,
      parentNoteId:
        input.parentNote?.noteId ??
        draftMeta?.parentNoteId ??
        input.existingNote?.parentNoteId,
      category:
        input.draft?.category ??
        input.existingNote?.category ??
        "Personal Note",
      body: input.draft?.body ?? input.existingNote?.body ?? "",
      highlightColor:
        input.existingNote?.highlightColor ?? draftMeta?.highlightColor,
      agentKeepOut: inheritedProtected,
      pendingRemoveConfirm: false,
      operationId: createOperationId("op"),
      lastSaveFingerprint: "",
      autosaveTimer: null,
      conflictCurrent: null,
      trigger: input.trigger,
      dirty: Boolean(input.draft),
    };

    renderEditor();
    const modal = getEditorBackdrop();
    modal.hidden = false;
    modal
      .querySelector<HTMLTextAreaElement>("textarea")
      ?.focus({ preventScroll: true });
  };

  const closeEditor = (opts?: {
    readonly keepDraft?: boolean;
    readonly restoreFocus?: boolean;
  }): void => {
    const modal = document.getElementById("grove-note-editor-modal");
    if (editor?.autosaveTimer) {
      clearTimeout(editor.autosaveTimer);
      editor.autosaveTimer = null;
    }
    if (editor && opts?.keepDraft && editor.dirty) {
      // Flush best-effort on Cancel so D12 retains the latest typed draft.
      void flushDraftAutosave(editor, null);
    }
    const trig = editor?.trigger ?? null;
    editor = null;
    if (modal) {
      modal.hidden = true;
      modal.innerHTML = "";
    }
    if (opts?.restoreFocus !== false && trig?.isConnected) {
      trig.focus({ preventScroll: true });
    }
  };

  const renderEditor = (): void => {
    if (!editor) return;
    const session = editor;
    const backdrop = getEditorBackdrop();
    backdrop.innerHTML = "";

    const panel = el("div", "grove-personal-modal");
    const head = el("div", "grove-modal-header");
    const titleText = session.existingNote
      ? "Edit note"
      : session.parentNoteId
        ? "New follow-up note"
        : "Add note";
    head.appendChild(el("h2", "grove-modal-title", titleText));
    const closeBtn = makeCloseIconBtn("Cancel and keep draft", () =>
      closeEditor({ keepDraft: true, restoreFocus: true }),
    );
    head.appendChild(closeBtn);
    panel.appendChild(head);

    panel.appendChild(
      el(
        "p",
        "grove-editor-hint grove-editor-target",
        `${SCOPE_LABELS[session.anchor.scope] ?? session.anchor.scope} · ${resolveArticleDisplayTitle(session.articleId)}`,
      ),
    );
    if (session.anchor.selectedText) {
      panel.appendChild(
        el(
          "blockquote",
          `grove-note-pop-quote is-${toneForNoteRecord({
            category: session.category,
            highlightColor: session.highlightColor,
          })}`,
          session.anchor.selectedText,
        ),
      );
    }

    // Category picker (custom Grove-styled accessible dropdown)
    const catRow = el("div", "grove-editor-row");
    const catLabel = el("label", "grove-editor-label", "Category");
    catLabel.id = "grove-editor-category-label";
    catLabel.setAttribute("for", "grove-editor-category");
    const catPicker = el("div", "grove-custom-select");
    const catTrigger = document.createElement("button");
    catTrigger.type = "button";
    catTrigger.id = "grove-editor-category";
    catTrigger.className = "grove-custom-select-trigger";
    catTrigger.setAttribute("role", "combobox");
    catTrigger.setAttribute("aria-labelledby", "grove-editor-category-label");
    catTrigger.setAttribute("aria-haspopup", "listbox");
    catTrigger.setAttribute("aria-expanded", "false");
    catTrigger.setAttribute("aria-controls", "grove-editor-category-list");
    catTrigger.setAttribute("data-value", session.category);
    catTrigger.value = session.category;

    const catValueWrap = el("span", "grove-custom-select-value");
    const catValueDot = el(
      "span",
      `grove-tone-dot is-${session.category.toLowerCase()}`,
    );
    catValueDot.setAttribute("aria-hidden", "true");
    const catValueText = el("span", undefined, session.category);
    catValueWrap.append(catValueDot, catValueText);

    const catChevron = el("span", "grove-custom-select-chevron");
    catChevron.setAttribute("aria-hidden", "true");
    catChevron.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';
    catTrigger.append(catValueWrap, catChevron);

    const catMenu = el("div", "grove-custom-select-menu");
    catMenu.id = "grove-editor-category-list";
    catMenu.setAttribute("role", "listbox");
    catMenu.setAttribute("aria-labelledby", "grove-editor-category-label");
    catMenu.hidden = true;

    const catOptionButtons: HTMLButtonElement[] = [];
    for (const c of NOTE_CATEGORIES) {
      const optBtn = el(
        "button",
        `grove-custom-select-option${c === session.category ? " is-selected" : ""}`,
      );
      optBtn.type = "button";
      optBtn.setAttribute("role", "option");
      optBtn.setAttribute(
        "aria-selected",
        c === session.category ? "true" : "false",
      );
      optBtn.setAttribute("data-value", c);
      const optMain = el("span", "grove-custom-select-option-main");
      const optDot = el("span", `grove-tone-dot is-${c.toLowerCase()}`);
      optDot.setAttribute("aria-hidden", "true");
      const optText = el("span", "grove-custom-select-option-label", c);
      optMain.append(optDot, optText);
      const optCheck = el("span", "grove-custom-select-check");
      optCheck.setAttribute("aria-hidden", "true");
      optCheck.innerHTML = CHECK_ICON_SVG;
      optBtn.append(optMain, optCheck);
      catOptionButtons.push(optBtn);
      catMenu.appendChild(optBtn);
    }

    catPicker.append(catTrigger, catMenu);
    const hintEl = el("p", "grove-editor-hint", NOTE_HINTS[session.category]);
    catRow.append(catLabel, catPicker, hintEl);
    panel.appendChild(catRow);

    // Optional Highlight color selector for selection Bookmarks.
    const colorRow = el("div", "grove-editor-row");
    const colorEligible = hasSelectionEvidence(
      session.existingNote?.initialAnchor ?? session.anchor,
    );
    const updateColorRow = (): void => {
      colorRow.hidden = !(session.category === "Bookmark" && colorEligible);
    };
    const colorLabel = el(
      "span",
      "grove-editor-label",
      "Highlight color (optional)",
    );
    const colorBtns = el("div", "grove-note-badges");
    const makeColorChip = (
      color: HighlightColor | undefined,
      label: string,
    ): HTMLButtonElement => {
      const key = color ? color.toLowerCase() : "none";
      const isActive = session.highlightColor === color;
      const b = el(
        "button",
        `grove-color-chip is-${key}${isActive ? " is-active" : ""}`,
      );
      b.type = "button";
      b.setAttribute("aria-pressed", isActive ? "true" : "false");
      const tile = el("span", `grove-chip-tile is-${key}`, color ? "A" : "∅");
      tile.setAttribute("aria-hidden", "true");
      b.append(tile, document.createTextNode(label));
      b.addEventListener("click", () => {
        session.highlightColor = color;
        renderEditor();
      });
      return b;
    };
    colorBtns.appendChild(makeColorChip(undefined, "None"));
    for (const col of HIGHLIGHT_COLORS) {
      colorBtns.appendChild(makeColorChip(col, col));
    }
    colorRow.append(colorLabel, colorBtns);
    updateColorRow();
    panel.appendChild(colorRow);

    // Body textarea
    const bodyRow = el("div", "grove-editor-row");
    const bodyLabel = el("label", "grove-editor-label", "Note text");
    bodyLabel.setAttribute("for", "grove-editor-body");
    const textarea = document.createElement("textarea");
    textarea.id = "grove-editor-body";
    textarea.className = "grove-editor-textarea";
    textarea.value = session.body;
    textarea.placeholder =
      session.category === "Bookmark"
        ? "Add an optional comment…"
        : "Write your note…";
    bodyRow.append(bodyLabel, textarea);
    panel.appendChild(bodyRow);

    // Independent Agent Keep Out control (D13)
    const protBox = el(
      "div",
      `grove-editor-protection${session.agentKeepOut ? " is-protected" : ""}`,
    );
    const protLabel = document.createElement("label");
    const protCheck = document.createElement("input");
    protCheck.type = "checkbox";
    protCheck.id = "grove-editor-keep-out";
    protCheck.checked = session.agentKeepOut;
    protLabel.appendChild(protCheck);
    protLabel.insertAdjacentHTML("beforeend", SHIELD_ICON_SVG);
    protLabel.appendChild(document.createTextNode("Agent Keep Out"));
    const protStatus = el(
      "p",
      "grove-editor-hint",
      session.agentKeepOut
        ? "Protected: excluded from all agent queues and reads."
        : FEEDBACK_CATEGORIES.includes(session.category)
          ? "Eligible for IDE review queue only when you initiate processing."
          : "Requires explicit individual selection for any IDE review.",
    );
    protBox.append(protLabel, protStatus);

    if (session.pendingRemoveConfirm && session.existingNote) {
      const confirmWrap = el("div", "grove-note-pop-actions");
      confirmWrap.appendChild(
        el("span", "grove-editor-hint", "Confirm removing Agent Keep Out?"),
      );
      const confirmBtn = el(
        "button",
        "grove-btn grove-btn-sm grove-btn-danger",
        "Confirm remove",
      );
      confirmBtn.type = "button";
      confirmBtn.id = "grove-editor-confirm-unprotect";
      confirmBtn.addEventListener("click", () => {
        void applyProtectionChange(session, false, true, protStatus, protCheck);
      });
      const keepBtn = el("button", "grove-btn grove-btn-sm", "Keep protected");
      keepBtn.type = "button";
      keepBtn.addEventListener("click", () => {
        session.pendingRemoveConfirm = false;
        renderEditor();
      });
      confirmWrap.append(confirmBtn, keepBtn);
      protBox.appendChild(confirmWrap);
    }
    panel.appendChild(protBox);

    // Conflict comparison banner (409 REVISION_CONFLICT)
    if (session.conflictCurrent) {
      const srv = session.conflictCurrent;
      const box = el("div", "grove-editor-conflict");
      box.id = "grove-editor-conflict-box";
      box.appendChild(
        el(
          "strong",
          undefined,
          `Updated elsewhere (Revision ${String(srv.revision)} · ${srv.category}${srv.agentKeepOut ? " · Agent Keep Out" : ""})`,
        ),
      );
      box.appendChild(el("pre", undefined, srv.body || "(empty body)"));
      const adoptBtn = el(
        "button",
        "grove-btn grove-btn-sm",
        "Use latest & retry",
      );
      adoptBtn.type = "button";
      adoptBtn.id = "grove-editor-adopt-revision";
      adoptBtn.addEventListener("click", () => {
        session.existingNote = srv;
        session.agentKeepOut = srv.agentKeepOut;
        session.conflictCurrent = null;
        session.operationId = createOperationId("op");
        renderEditor();
      });
      box.appendChild(adoptBtn);
      panel.appendChild(box);
    }

    // Status + Footer
    const footer = el("div", "grove-editor-footer");
    const statusEl = el(
      "span",
      "grove-editor-status",
      session.draftRevision > 0
        ? "Draft saved on this device"
        : session.dirty
          ? "Draft in memory"
          : "",
    );
    statusEl.id = "grove-editor-status";
    statusEl.setAttribute("role", "status");

    const btnGroup = el("div", "grove-note-pop-actions");
    const discardBtn = el(
      "button",
      "grove-btn grove-btn-danger",
      "Discard draft",
    );
    discardBtn.type = "button";
    discardBtn.id = "grove-editor-discard";
    discardBtn.hidden = !(session.draftRevision > 0 || session.dirty);
    discardBtn.addEventListener("click", () => {
      void (async () => {
        try {
          if (session.draftRevision > 0) {
            await options.api.deleteDraft(
              session.draftId,
              session.draftRevision,
            );
          }
        } catch {
          // Best-effort clear.
        }
        writeDraftMeta(session.draftId, null);
        closeEditor({ keepDraft: false, restoreFocus: true });
        showToast("Draft discarded");
      })();
    });
    btnGroup.appendChild(discardBtn);

    const cancelBtn = el("button", "grove-btn", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.id = "grove-editor-cancel";
    cancelBtn.addEventListener("click", () =>
      closeEditor({ keepDraft: true, restoreFocus: true }),
    );

    const saveBtn = el("button", "grove-primary-btn", "Save note");
    saveBtn.type = "button";
    saveBtn.id = "grove-editor-save";
    const syncSaveDisabled = (): void => {
      saveBtn.disabled =
        session.category !== "Bookmark" && session.body.trim().length === 0;
    };
    syncSaveDisabled();

    const closeCatMenu = (restoreFocus = false): void => {
      if (catMenu.hidden) return;
      catMenu.hidden = true;
      catTrigger.setAttribute("aria-expanded", "false");
      catPicker.classList.remove("is-open");
      if (restoreFocus) {
        catTrigger.focus({ preventScroll: true });
      }
    };

    const applyCategorySelection = (nextCat: NoteCategory): void => {
      session.category = nextCat;
      catTrigger.setAttribute("data-value", nextCat);
      catTrigger.value = nextCat;
      catValueDot.className = `grove-tone-dot is-${nextCat.toLowerCase()}`;
      catValueText.textContent = nextCat;
      for (const btn of catOptionButtons) {
        const selected = btn.getAttribute("data-value") === nextCat;
        btn.classList.toggle("is-selected", selected);
        btn.setAttribute("aria-selected", selected ? "true" : "false");
      }
      if (session.category !== "Bookmark") {
        session.highlightColor = undefined;
      }
      session.dirty = true;
      discardBtn.hidden = false;
      hintEl.textContent = NOTE_HINTS[session.category];
      textarea.placeholder =
        session.category === "Bookmark"
          ? "Add an optional comment…"
          : "Write your note…";
      updateColorRow();
      syncSaveDisabled();
      scheduleDraftAutosave(session, statusEl);
    };

    const openCatMenu = (): void => {
      catMenu.hidden = false;
      catTrigger.setAttribute("aria-expanded", "true");
      catPicker.classList.add("is-open");
      const activeOpt =
        catOptionButtons.find(
          (b) => b.getAttribute("data-value") === session.category,
        ) ?? catOptionButtons[0];
      activeOpt?.focus({ preventScroll: true });
    };

    catTrigger.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (catMenu.hidden) {
        openCatMenu();
      } else {
        closeCatMenu(true);
      }
    });

    catTrigger.addEventListener("keydown", (ev) => {
      if (
        ev.key === "ArrowDown" ||
        ev.key === "ArrowUp" ||
        ev.key === "Enter" ||
        ev.key === " "
      ) {
        ev.preventDefault();
        openCatMenu();
      } else if (ev.key === "Escape" && !catMenu.hidden) {
        ev.preventDefault();
        ev.stopPropagation();
        closeCatMenu(true);
      }
    });

    for (let idx = 0; idx < catOptionButtons.length; idx++) {
      const optBtn = catOptionButtons[idx]!;
      optBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const val = optBtn.getAttribute("data-value") as NoteCategory | null;
        if (val) applyCategorySelection(val);
        closeCatMenu(true);
      });
      optBtn.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          catOptionButtons[(idx + 1) % catOptionButtons.length]?.focus({
            preventScroll: true,
          });
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          catOptionButtons[
            (idx - 1 + catOptionButtons.length) % catOptionButtons.length
          ]?.focus({ preventScroll: true });
        } else if (ev.key === "Home") {
          ev.preventDefault();
          catOptionButtons[0]?.focus({ preventScroll: true });
        } else if (ev.key === "End") {
          ev.preventDefault();
          catOptionButtons[catOptionButtons.length - 1]?.focus({
            preventScroll: true,
          });
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeCatMenu(true);
        } else if (ev.key === "Tab") {
          closeCatMenu(false);
        }
      });
    }

    panel.addEventListener("click", (ev) => {
      if (!catMenu.hidden && !catPicker.contains(ev.target as Node | null)) {
        closeCatMenu(false);
      }
    });

    textarea.addEventListener("input", () => {
      session.body = textarea.value;
      session.dirty = true;
      discardBtn.hidden = false;
      syncSaveDisabled();
      scheduleDraftAutosave(session, statusEl);
    });

    protCheck.addEventListener("change", () => {
      const wantProtected = protCheck.checked;
      if (!session.existingNote) {
        session.agentKeepOut = wantProtected;
        protBox.classList.toggle("is-protected", wantProtected);
        protStatus.textContent = wantProtected
          ? "Will save with Agent Keep Out enabled."
          : "Not protected until you enable Agent Keep Out.";
        return;
      }
      if (session.existingNote.agentKeepOut && !wantProtected) {
        // Require explicit confirmation before lifting protection (D13).
        protCheck.checked = true;
        session.pendingRemoveConfirm = true;
        renderEditor();
        return;
      }
      void applyProtectionChange(
        session,
        wantProtected,
        false,
        protStatus,
        protCheck,
      );
    });

    saveBtn.addEventListener("click", () => {
      void saveEditorSession(session, statusEl, saveBtn);
    });

    btnGroup.append(cancelBtn, saveBtn);
    footer.append(statusEl, btnGroup);
    panel.appendChild(footer);
    backdrop.appendChild(panel);
  };

  const applyProtectionChange = async (
    session: EditorSession,
    nextProtected: boolean,
    confirmRemoval: boolean,
    statusEl: HTMLElement,
    checkbox: HTMLInputElement,
  ): Promise<void> => {
    if (!session.existingNote) return;
    if (revokedState) {
      statusEl.textContent = "Binding changed — reload to connect";
      checkbox.checked = session.existingNote.agentKeepOut;
      return;
    }
    statusEl.textContent = "Updating protection…";
    try {
      const updated = await options.api.updateProtection(
        session.existingNote.noteId,
        {
          operationId: createOperationId("op"),
          expectedRevision: session.existingNote.revision,
          agentKeepOut: nextProtected,
          ...(confirmRemoval ? { confirmRemoval: true } : {}),
        },
      );
      // Advance ONLY this editor's base revision for its own confirmed protection change.
      session.existingNote = updated;
      session.agentKeepOut = updated.agentKeepOut;
      session.pendingRemoveConfirm = false;
      await refreshAfterNoteMutation(updated);
      if (editor?.draftId === session.draftId) {
        renderEditor();
      }
      showToast(
        updated.agentKeepOut
          ? "Agent Keep Out enabled"
          : "Agent Keep Out removed",
      );
    } catch (err) {
      checkbox.checked = session.existingNote.agentKeepOut;
      session.agentKeepOut = session.existingNote.agentKeepOut;
      session.pendingRemoveConfirm = false;
      if (
        err instanceof PersonalApiError &&
        err.code === "REVISION_CONFLICT" &&
        err.current
      ) {
        session.conflictCurrent = err.current as NoteRecord;
        renderEditor();
      } else {
        const msg =
          err instanceof PersonalApiError
            ? err.message
            : "Protection update failed";
        statusEl.textContent = msg;
        showToast(msg, { isError: true });
      }
    }
  };

  const saveEditorSession = async (
    session: EditorSession,
    statusEl: HTMLElement,
    saveBtn: HTMLButtonElement,
  ): Promise<void> => {
    if (session.autosaveTimer) {
      clearTimeout(session.autosaveTimer);
      session.autosaveTimer = null;
    }
    if (revokedState) {
      statusEl.textContent = "Binding changed — reload to connect";
      statusEl.classList.add("is-error");
      return;
    }
    if (session.category !== "Bookmark" && session.body.trim().length === 0) {
      statusEl.textContent = "Non-Bookmark notes require nonblank text.";
      statusEl.classList.add("is-error");
      return;
    }

    const fp = JSON.stringify([
      session.existingNote?.noteId ?? "new",
      session.existingNote?.revision ?? 0,
      session.category,
      session.body,
      session.highlightColor ?? null,
    ]);
    if (session.lastSaveFingerprint && session.lastSaveFingerprint !== fp) {
      session.operationId = createOperationId("op");
    }
    session.lastSaveFingerprint = fp;

    saveBtn.disabled = true;
    statusEl.textContent = "Saving…";
    statusEl.classList.remove("is-error");

    try {
      let saved: NoteRecord;
      if (session.existingNote) {
        saved = await options.api.patchNote(session.existingNote.noteId, {
          operationId: session.operationId,
          expectedRevision: session.existingNote.revision,
          category: session.category,
          body: session.body,
          ...(session.category === "Bookmark" &&
          hasSelectionEvidence(session.existingNote.initialAnchor)
            ? { highlightColor: session.highlightColor ?? null }
            : {}),
        });
        if (session.draftRevision > 0) {
          try {
            await options.api.deleteDraft(
              session.draftId,
              session.draftRevision,
            );
          } catch {
            // Preserve newer concurrent draft if revision moved.
          }
        }
      } else {
        saved = await options.api.createNote({
          operationId: session.operationId,
          articleId: session.articleId,
          category: session.category,
          body: session.body,
          agentKeepOut: session.agentKeepOut,
          ...(session.highlightColor
            ? { highlightColor: session.highlightColor }
            : {}),
          ...(session.parentNoteId
            ? { parentNoteId: session.parentNoteId }
            : {}),
          anchor: session.anchor,
          ...(session.draftRevision > 0
            ? {
                draftId: session.draftId,
                expectedDraftRevision: session.draftRevision,
              }
            : {}),
        });
      }
      writeDraftMeta(session.draftId, null);
      closeEditor({ keepDraft: false, restoreFocus: true });
      await refreshAfterNoteMutation(saved);
      showToast("Saved");
    } catch (err) {
      saveBtn.disabled = false;
      if (
        err instanceof PersonalApiError &&
        err.code === "REVISION_CONFLICT" &&
        err.current
      ) {
        session.conflictCurrent = err.current as NoteRecord;
        renderEditor();
        return;
      }
      const msg = err instanceof PersonalApiError ? err.message : "Save failed";
      statusEl.textContent = `Save failed — input kept in memory (${msg})`;
      statusEl.classList.add("is-error");
      saveBtn.textContent = "Retry";
    }
  };

  // --- Manual Reattachment Modal (D30) ---
  const openReattachModal = (
    note: NoteRecord,
    trigger: HTMLElement | null,
  ): void => {
    reattachNote = note;
    reattachTrigger = trigger;
    const backdrop = getReattachBackdrop();
    backdrop.innerHTML = "";

    const panel = el("div", "grove-personal-modal");
    const head = el("div", "grove-modal-header");
    head.appendChild(el("h2", "grove-modal-title", "Reattach note"));
    const closeBtn = makeCloseIconBtn("Close reattach dialog", () =>
      closeReattachModal(),
    );
    head.appendChild(closeBtn);
    panel.appendChild(head);

    panel.appendChild(
      el("p", "grove-editor-hint", "Original evidence (immutable):"),
    );
    panel.appendChild(
      el(
        "blockquote",
        `grove-note-pop-quote is-${toneForNoteRecord(note)}`,
        note.initialAnchor.selectedText ??
          SCOPE_LABELS[note.initialAnchor.scope] ??
          note.initialAnchor.scope,
      ),
    );

    const bodyEl = document.getElementById("grove-article-body");
    if (
      currentRouteKind !== "article" ||
      currentArticleId !== note.articleId ||
      !bodyEl ||
      !currentContentVersion
    ) {
      const goBtn = el("a", "grove-primary-btn", "Open article to reattach");
      goBtn.href = `${basePath}/a/${note.articleId}/?grove_reattach=${encodeURIComponent(note.noteId)}`;
      goBtn.setAttribute("data-grove-intent", "ordinary");
      goBtn.addEventListener("click", () => closeReattachModal());
      panel.appendChild(
        el(
          "p",
          "grove-editor-hint",
          "Open the target article to choose the current passage or block.",
        ),
      );
      panel.appendChild(goBtn);
      backdrop.appendChild(panel);
      backdrop.hidden = false;
      return;
    }

    const collected = collectArticleCanonicalBlocks(bodyEl);
    panel.appendChild(
      el("p", "grove-editor-hint", "Choose the current passage or block:"),
    );
    const list = el("div", "grove-reattach-list");
    for (const blk of collected.blocks) {
      const kindLabel = BLOCK_KIND_LABELS[blk.kind] ?? blk.kind;
      const blockEl = collected.blockElements.get(blk.blockId);
      let summary = blk.text.slice(0, 140) || kindLabel;
      if (blk.kind === "display-math") {
        summary =
          blockEl
            ?.querySelector("[data-grove-copy-source]")
            ?.getAttribute("data-grove-copy-source")
            ?.trim()
            .slice(0, 120) ||
          blk.headingPath?.at(-1) ||
          "Display formula";
      } else if (blk.kind === "figure") {
        summary =
          blockEl?.querySelector("figcaption")?.textContent?.trim() ||
          blockEl?.querySelector("img")?.getAttribute("alt")?.trim() ||
          "Figure";
      } else if (blk.kind === "mermaid-diagram") {
        summary = blk.headingPath?.at(-1) || "Mermaid diagram";
      }
      const opt = el("button", "grove-reattach-option");
      opt.type = "button";
      opt.append(
        el("span", "grove-reattach-kind", kindLabel),
        el("span", "grove-reattach-text", summary),
      );
      opt.addEventListener("click", () => {
        void (async () => {
          let nextAnchor: Anchor;
          if (isIndivisibleBlock(blk.kind)) {
            nextAnchor = createWholeBlockAnchor({
              contentVersion: currentContentVersion!,
              blockId: blk.blockId,
              blockKind: blk.kind as IndivisibleBlockKind,
              ...(blk.headingPath ? { headingPath: blk.headingPath } : {}),
            });
          } else {
            nextAnchor = {
              scope: "selection",
              contentVersion: currentContentVersion!,
              textVersion: TEXT_VERSION,
              ...(blk.headingPath ? { headingPath: blk.headingPath } : {}),
              startBlockId: blk.blockId,
              endBlockId: blk.blockId,
              startOffset: 0,
              endOffset: [...blk.text].length,
              selectedText: blk.text,
            };
          }
          try {
            const updated = await options.api.patchNote(note.noteId, {
              operationId: createOperationId("op"),
              expectedRevision: note.revision,
              anchor: nextAnchor,
            });
            closeReattachModal();
            await refreshAfterNoteMutation(updated);
            showToast("Note reattached (original evidence preserved)");
          } catch (err) {
            showToast(
              err instanceof PersonalApiError ? err.message : "Reattach failed",
              { isError: true },
            );
          }
        })();
      });
      list.appendChild(opt);
    }
    panel.appendChild(list);
    backdrop.appendChild(panel);
    backdrop.hidden = false;
  };

  const closeReattachModal = (): void => {
    const backdrop = document.getElementById("grove-reattach-modal");
    if (backdrop) {
      backdrop.hidden = true;
      backdrop.innerHTML = "";
    }
    const trig = reattachTrigger;
    reattachNote = null;
    reattachTrigger = null;
    if (trig?.isConnected) trig.focus({ preventScroll: true });
  };

  // --- Article loading ---
  const loadArticleNotes = async (
    articleId: string,
    contentVersion: string,
  ): Promise<void> => {
    const myGen = ++articleRequestGen;
    const bodyEl = document.getElementById("grove-article-body");
    if (!bodyEl || revokedState) return;
    try {
      const [notesRes, drafts] = await Promise.all([
        options.api.listNotes({
          articleId,
          processingState: "Active",
          limit: 200,
        }),
        options.api.listDrafts(articleId).catch(() => [] as NoteDraftRecord[]),
      ]);
      if (myGen !== articleRequestGen || currentArticleId !== articleId) return;

      const collected = collectArticleCanonicalBlocks(bodyEl);
      articleNotes = notesRes.items.map((note) =>
        verifyAndResolveNoteAnchor(note, contentVersion, collected.blocks),
      );
      notesById = new Map(articleNotes.map((r) => [r.note.noteId, r]));
      rerenderCurrentArticle();

      const detached = articleNotes.filter(
        (r) => r.effectiveAttachment === "Detached",
      );
      if (detached.length > 0) {
        showToast(
          `${String(detached.length)} note${detached.length === 1 ? "" : "s"} could not be relocated on this version.`,
          {
            actionLabel: "Reattach",
            onAction: () => openReattachModal(detached[0]!.note, null),
          },
        );
      }

      const reattachParam = new URL(window.location.href).searchParams.get(
        "grove_reattach",
      );
      if (reattachParam) {
        const target = notesById.get(reattachParam);
        if (target) {
          openReattachModal(target.note, null);
        }
      } else if (drafts.length > 0 && !editor) {
        const latestDraft = drafts[0]!;
        showToast("Recovered device draft for this article", {
          actionLabel: "Resume draft",
          onAction: () => {
            const existing = latestDraft.targetNoteId
              ? (notesById.get(latestDraft.targetNoteId)?.note ?? null)
              : null;
            openEditor({
              articleId,
              anchor: existing?.anchor ?? {
                scope: "article",
                contentVersion,
                textVersion: TEXT_VERSION,
              },
              existingNote: existing,
              draft: latestDraft,
              trigger: document.getElementById("grove-add-note-btn"),
            });
          },
        });
      }
    } catch (err) {
      if (myGen !== articleRequestGen) return;
      if (err instanceof PersonalApiError && err.code === "BINDING_REVOKED") {
        return;
      }
      showToast(
        err instanceof PersonalApiError
          ? `Could not load notes: ${err.message}`
          : "Could not load notes from local service",
        { isError: true },
      );
    }
  };

  // --- Five Notes Workspace Views ---
  const renderFiltersBar = (view: string): void => {
    const mount = document.getElementById("grove-notes-filters");
    if (!mount) return;
    mount.innerHTML = "";
    mount.classList.toggle("is-highlights", view === "highlights");
    mount.classList.toggle("is-updates", view === "updates");
    mount.classList.toggle(
      "is-three-col",
      view !== "highlights" && view !== "updates",
    );
    const catalogs = readCatalogs();

    let syncClearButton = (): void => {};

    const makeSelectField = (
      id: string,
      labelText: string,
      items: readonly { value: string; label: string }[],
      value: string,
      onChange: (next: string) => void,
      extraClass?: string,
    ): HTMLElement => {
      const wrap = el(
        "div",
        extraClass ? `grove-filter-field ${extraClass}` : "grove-filter-field",
      );
      const lbl = el("label", undefined, labelText);
      lbl.setAttribute("for", id);
      const sel = document.createElement("select");
      sel.id = id;
      sel.className = "grove-filter-select";
      const allOpt = document.createElement("option");
      allOpt.value = "";
      allOpt.textContent = "All";
      sel.appendChild(allOpt);
      for (const item of items) {
        const opt = document.createElement("option");
        opt.value = item.value;
        opt.textContent = item.label;
        opt.selected = item.value === value;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        onChange(sel.value);
        syncClearButton();
        void loadNotesView(view);
      });
      wrap.append(lbl, sel);
      return wrap;
    };

    const articleOpts = [...catalogs.activeById.values()]
      .map((a) => ({ value: a.articleId, label: a.title }))
      .concat(
        [...catalogs.retiredById.values()].map((r) => ({
          value: r.articleId,
          label: `${r.articleId} (Retired)`,
        })),
      );
    mount.appendChild(
      makeSelectField(
        "grove-filter-article",
        "Article",
        articleOpts,
        filterState.articleId,
        (v) => {
          filterState.articleId = v;
        },
        "is-article",
      ),
    );

    if (view === "highlights") {
      mount.appendChild(
        makeSelectField(
          "grove-filter-lib-cat",
          "Library category",
          catalogs.libraryCategories.map((c) => ({ value: c, label: c })),
          filterState.libraryCategory,
          (v) => {
            filterState.libraryCategory = v;
          },
        ),
      );
      mount.appendChild(
        makeSelectField(
          "grove-filter-color",
          "Color",
          HIGHLIGHT_COLORS.map((c) => ({ value: c, label: c })),
          filterState.color,
          (v) => {
            filterState.color = v;
          },
        ),
      );
      mount.appendChild(
        makeSelectField(
          "grove-filter-attachment",
          "Attachment",
          [
            { value: "Attached", label: "Attached" },
            { value: "Detached", label: "Detached" },
          ],
          filterState.attachmentState,
          (v) => {
            filterState.attachmentState = v;
          },
        ),
      );
      const fromWrap = el("div", "grove-filter-field is-date");
      const fromLbl = el("label", undefined, "From date");
      fromLbl.setAttribute("for", "grove-filter-date-from");
      const fromInput = document.createElement("input");
      fromInput.type = "date";
      fromInput.id = "grove-filter-date-from";
      fromInput.className = "grove-filter-input";
      fromInput.value = filterState.dateFrom;
      fromInput.addEventListener("change", () => {
        filterState.dateFrom = fromInput.value;
        syncClearButton();
        void loadNotesView(view);
      });
      fromWrap.append(fromLbl, fromInput);
      mount.appendChild(fromWrap);

      const toWrap = el("div", "grove-filter-field is-date");
      const toLbl = el("label", undefined, "To date");
      toLbl.setAttribute("for", "grove-filter-date-to");
      const toInput = document.createElement("input");
      toInput.type = "date";
      toInput.id = "grove-filter-date-to";
      toInput.className = "grove-filter-input";
      toInput.value = filterState.dateTo;
      toInput.addEventListener("change", () => {
        filterState.dateTo = toInput.value;
        syncClearButton();
        void loadNotesView(view);
      });
      toWrap.append(toLbl, toInput);
      mount.appendChild(toWrap);
    } else {
      const catChoices =
        view === "updates" ? FEEDBACK_CATEGORIES : NOTE_CATEGORIES;
      mount.appendChild(
        makeSelectField(
          "grove-filter-category",
          "Note category",
          catChoices.map((c) => ({ value: c, label: c })),
          filterState.category,
          (v) => {
            filterState.category = v;
          },
        ),
      );
    }

    if (view !== "updates" && view !== "highlights") {
      mount.appendChild(
        makeSelectField(
          "grove-filter-attachment",
          "Attachment",
          [
            { value: "Attached", label: "Attached" },
            { value: "Detached", label: "Detached" },
          ],
          filterState.attachmentState,
          (v) => {
            filterState.attachmentState = v;
          },
          "is-attachment",
        ),
      );
    }

    const clearBtn = el("button", "grove-btn", "Clear");
    clearBtn.type = "button";
    clearBtn.id = "grove-notes-clear-filters";
    syncClearButton = (): void => {
      const n = countActiveFilters(view, filterState);
      mount.classList.toggle("has-active-filters", n > 0);
      clearBtn.disabled = n === 0;
      clearBtn.classList.toggle("is-idle", n === 0);
      clearBtn.textContent = n > 0 ? `Clear (${String(n)})` : "Clear";
      clearBtn.setAttribute(
        "aria-label",
        n > 0
          ? `Clear ${String(n)} active filter${n === 1 ? "" : "s"}`
          : "No active filters to clear",
      );
    };
    syncClearButton();
    clearBtn.addEventListener("click", () => {
      if (countActiveFilters(view, filterState) === 0) return;
      filterState = emptyFilters();
      renderFiltersBar(view);
      void loadNotesView(view);
    });
    mount.appendChild(clearBtn);
  };

  const renderNoteCard = (
    note: NoteRecord,
    view: string,
    catalogs: ReturnType<typeof readCatalogs>,
  ): HTMLElement => {
    const card = el("section", "grove-note-card");
    card.id = `note-${note.noteId}`;
    card.setAttribute("data-note-id", note.noteId);

    const head = el("div", "grove-note-card-head");
    const badges = el("div", "grove-note-badges");
    badges.appendChild(makePrimaryNoteBadge(note));
    if (note.attachmentState === "Detached") {
      badges.appendChild(makeBadge("Detached", "is-detached"));
    }
    if (note.agentKeepOut) {
      badges.appendChild(makeBadge("Agent Keep Out", "is-protected"));
    }
    if (note.parentNoteId) {
      badges.appendChild(makeBadge("Follow-up"));
    }
    if (note.resolution) {
      badges.appendChild(
        note.resolution.knowledgeCommitRef
          ? makeBadge("Knowledge updated", "is-commit")
          : makeBadge("Answer recorded", "is-answer"),
      );
    }
    const dateStr =
      view === "updates" && note.resolution
        ? `Processed ${formatDate(note.resolution.processedAt)}`
        : formatDate(note.updatedAt);
    head.append(badges, el("span", "grove-note-card-date", dateStr));
    card.appendChild(head);

    if (note.anchor.selectedText) {
      card.appendChild(
        el(
          "blockquote",
          `grove-note-pop-quote is-${toneForNoteRecord(note)}`,
          note.anchor.selectedText,
        ),
      );
    }
    if (note.body) {
      card.appendChild(el("p", "grove-note-pop-body", note.body));
    }
    if (
      note.initialAnchor.selectedText &&
      note.initialAnchor.selectedText !== note.anchor.selectedText
    ) {
      const det = document.createElement("details");
      const sum = document.createElement("summary");
      sum.textContent = "Original excerpt";
      det.append(
        sum,
        el("p", "grove-note-pop-body", note.initialAnchor.selectedText),
      );
      card.appendChild(det);
    }

    if (note.resolution) {
      const fullRef = note.resolution.knowledgeCommitRef;
      const resBox = el(
        "div",
        `grove-note-card-resolution ${fullRef ? "is-commit" : "is-answer"}`,
      );
      const resHead = el("div", "grove-note-resolution-head");
      if (fullRef) {
        resHead.appendChild(el("strong", undefined, "Knowledge updated"));
        const shortRef = /^[0-9a-f]{12,40}$/i.test(fullRef)
          ? fullRef.slice(0, 7)
          : fullRef;
        const refBtn = el("button", "grove-commit-ref", shortRef);
        refBtn.type = "button";
        refBtn.title = fullRef;
        refBtn.setAttribute("data-commit-ref", fullRef);
        refBtn.setAttribute("aria-label", `Copy commit ${fullRef}`);
        refBtn.addEventListener("click", () => {
          void (async () => {
            try {
              await navigator.clipboard?.writeText(fullRef);
              showToast("Commit reference copied");
            } catch {
              showToast("Could not copy commit reference", { isError: true });
            }
          })();
        });
        resHead.appendChild(refBtn);
      } else {
        resHead.appendChild(
          el("strong", undefined, "Answer recorded (no article edit)"),
        );
      }
      resBox.appendChild(resHead);
      resBox.appendChild(
        el("p", "grove-note-resolution-summary", note.resolution.resultSummary),
      );
      card.appendChild(resBox);
    }

    const foot = el("div", "grove-note-card-foot");
    const activeEntry = catalogs.activeById.get(note.articleId);
    const retiredEntry = catalogs.retiredById.get(note.articleId);
    const targetWrap = el("div", "grove-note-badges");
    if (activeEntry) {
      const link = el(
        "a",
        "grove-note-target-link",
        `${activeEntry.title}${activeEntry.categoryLabel ? ` · ${activeEntry.categoryLabel}` : ""}`,
      );
      const frag =
        note.attachmentState === "Attached" && note.anchor.startBlockId
          ? `#${note.anchor.startBlockId}`
          : "";
      link.href = `${activeEntry.route}${frag}`;
      link.setAttribute("data-grove-intent", frag ? "explicit" : "ordinary");
      targetWrap.appendChild(link);
    } else if (retiredEntry) {
      // Never redirect to a replacement automatically (RT-12, D31).
      const link = el("a", "grove-note-target-link is-retired");
      link.href = retiredEntry.route;
      link.setAttribute("data-grove-intent", "ordinary");
      const badge = el("span", "grove-retired-badge", "Retired");
      const pathSpan = el("span", undefined, retiredEntry.formerUrl);
      link.append(badge, pathSpan);
      targetWrap.appendChild(link);
    } else {
      targetWrap.appendChild(
        el("span", "grove-note-card-date", note.articleId),
      );
    }

    const actions = el("div", "grove-note-pop-actions");
    if (view === "updates") {
      const recLink = el("a", "grove-btn grove-btn-sm", "View record");
      recLink.href = `${basePath}/notes/archive/#note-${encodeURIComponent(note.noteId)}`;
      recLink.setAttribute("data-grove-intent", "ordinary");
      recLink.insertAdjacentHTML("beforeend", CHEVRON_RIGHT_ICON_SVG);
      actions.appendChild(recLink);
    } else {
      if (note.processingState === "Active") {
        const editBtn = el("button", "grove-btn grove-btn-sm", "Edit");
        editBtn.type = "button";
        editBtn.addEventListener("click", () =>
          openEditor({
            articleId: note.articleId,
            anchor: note.anchor,
            existingNote: note,
            trigger: editBtn,
          }),
        );
        actions.appendChild(editBtn);

        if (note.attachmentState === "Detached") {
          const reBtn = el("button", "grove-btn grove-btn-sm", "Reattach");
          reBtn.type = "button";
          reBtn.addEventListener("click", () => openReattachModal(note, reBtn));
          actions.appendChild(reBtn);
        }

        const wdBtn = el(
          "button",
          "grove-btn grove-btn-sm grove-btn-danger",
          "Withdraw",
        );
        wdBtn.type = "button";
        wdBtn.addEventListener("click", () => {
          void (async () => {
            try {
              const updated = await options.api.withdrawNote(note.noteId, {
                operationId: createOperationId("op"),
                expectedRevision: note.revision,
              });
              await refreshAfterNoteMutation(updated);
              showToast("Note withdrawn");
            } catch (err) {
              showToast(
                err instanceof PersonalApiError
                  ? err.message
                  : "Withdraw failed",
                { isError: true },
              );
            }
          })();
        });
        actions.appendChild(wdBtn);
      } else if (note.processingState === "Withdrawn") {
        const restBtn = el("button", "grove-btn grove-btn-sm", "Restore");
        restBtn.type = "button";
        restBtn.addEventListener("click", () => {
          void (async () => {
            try {
              const updated = await options.api.restoreNote(note.noteId, {
                operationId: createOperationId("op"),
                expectedRevision: note.revision,
              });
              await refreshAfterNoteMutation(updated);
              showToast("Note restored to Active");
            } catch (err) {
              showToast(
                err instanceof PersonalApiError
                  ? err.message
                  : "Restore failed",
                { isError: true },
              );
            }
          })();
        });
        actions.appendChild(restBtn);
      } else if (note.processingState === "Archived") {
        const followBtn = el("button", "grove-btn grove-btn-sm", "Follow up");
        followBtn.type = "button";
        followBtn.addEventListener("click", () =>
          openEditor({
            articleId: note.articleId,
            anchor: note.anchor,
            existingNote: null,
            parentNote: note,
            trigger: followBtn,
          }),
        );
        actions.appendChild(followBtn);
      }

      const protBtn = el(
        "button",
        `grove-btn grove-btn-sm grove-protection-btn${note.agentKeepOut ? " is-protected" : ""}`,
      );
      protBtn.type = "button";
      protBtn.innerHTML = SHIELD_ICON_SVG;
      protBtn.appendChild(
        document.createTextNode(
          note.agentKeepOut ? "Remove Agent Keep Out" : "Enable Agent Keep Out",
        ),
      );
      const runProtectionToggle = async (
        confirmRemoval: boolean,
      ): Promise<void> => {
        try {
          const updated = await options.api.updateProtection(note.noteId, {
            operationId: createOperationId("op"),
            expectedRevision: note.revision,
            agentKeepOut: !note.agentKeepOut,
            ...(confirmRemoval ? { confirmRemoval: true } : {}),
          });
          await refreshAfterNoteMutation(updated);
          showToast(
            updated.agentKeepOut
              ? "Agent Keep Out enabled"
              : "Agent Keep Out removed",
          );
        } catch (err) {
          showToast(
            err instanceof PersonalApiError
              ? err.message
              : "Protection update failed",
            { isError: true },
          );
        }
      };
      protBtn.addEventListener("click", () => {
        if (!note.agentKeepOut) {
          void runProtectionToggle(false);
          return;
        }
        const confirmGroup = el("div", "grove-inline-confirm");
        confirmGroup.appendChild(
          el("span", "grove-inline-confirm-label", "Remove protection?"),
        );
        const confirmBtn = el(
          "button",
          "grove-btn grove-btn-sm grove-btn-danger",
          "Confirm",
        );
        confirmBtn.type = "button";
        confirmBtn.addEventListener("click", () => {
          void runProtectionToggle(true);
        });
        const keepBtn = el("button", "grove-btn grove-btn-sm", "Keep");
        keepBtn.type = "button";
        keepBtn.addEventListener("click", () => {
          confirmGroup.replaceWith(protBtn);
          protBtn.focus({ preventScroll: true });
        });
        confirmGroup.append(confirmBtn, keepBtn);
        protBtn.replaceWith(confirmGroup);
        keepBtn.focus({ preventScroll: true });
      });
      actions.appendChild(protBtn);
    }

    foot.append(targetWrap, actions);
    card.appendChild(foot);
    return card;
  };

  const renderListItems = (
    items: readonly NoteRecord[],
    view: string,
    nextCursor: string,
  ): void => {
    const statusEl = document.getElementById("grove-notes-status");
    const listEl = document.getElementById("grove-notes-list");
    const pagerEl = document.getElementById("grove-notes-pager");
    if (!statusEl || !listEl || !pagerEl) return;

    const catalogs = readCatalogs();
    const visible =
      view === "highlights" && filterState.libraryCategory
        ? items.filter(
            (n) =>
              catalogs.activeById.get(n.articleId)?.categoryLabel ===
              filterState.libraryCategory,
          )
        : items;

    const activeFilterCount = countActiveFilters(view, filterState);
    statusEl.textContent =
      visible.length === 0
        ? activeFilterCount > 0
          ? "0 matching records"
          : "0 records"
        : `${String(visible.length)} record${visible.length === 1 ? "" : "s"}${nextCursor ? " (more available)" : ""}`;

    listEl.innerHTML = "";
    if (visible.length === 0) {
      const box = el("div", "grove-empty-state grove-notes-empty-card");
      box.insertAdjacentHTML("beforeend", EMPTY_ICON_SVG);
      const copy =
        activeFilterCount > 0
          ? {
              title: "No matching notes",
              desc: "Try adjusting or clearing your active filters.",
            }
          : (EMPTY_VIEW_COPY[view] ?? {
              title: "No records in this view",
              desc: "Matching notes will appear here.",
            });
      box.appendChild(el("strong", "grove-notes-empty-title", copy.title));
      box.appendChild(el("p", "grove-notes-empty-desc", copy.desc));
      if (activeFilterCount > 0) {
        const clearCta = el(
          "button",
          "grove-btn grove-notes-empty-clear",
          "Clear filters",
        );
        clearCta.type = "button";
        clearCta.addEventListener("click", () => {
          filterState = emptyFilters();
          renderFiltersBar(view);
          void loadNotesView(view);
        });
        box.appendChild(clearCta);
      }
      listEl.appendChild(box);
    } else {
      for (const note of visible) {
        listEl.appendChild(renderNoteCard(note, view, catalogs));
      }
    }

    pagerEl.innerHTML = "";
    if (nextCursor) {
      const moreBtn = el("button", "grove-btn", "Load more");
      moreBtn.type = "button";
      moreBtn.id = "grove-notes-load-more";
      moreBtn.addEventListener("click", () => {
        void loadNotesView(view, nextCursor);
      });
      pagerEl.appendChild(moreBtn);
      pagerEl.hidden = false;
    } else {
      pagerEl.hidden = true;
    }

    // Scroll to #note-{id} or #{id} deep-link target if present.
    const rawHash = window.location.hash.replace(/^#/, "");
    if (rawHash) {
      const targetId = rawHash.startsWith("note-")
        ? rawHash
        : `note-${rawHash}`;
      const elTarget = document.getElementById(targetId);
      if (elTarget) {
        elTarget.classList.add("is-highlighted");
        elTarget.scrollIntoView({ block: "center" });
      }
    }
  };

  const loadNotesView = async (
    view: string,
    cursor?: string,
  ): Promise<void> => {
    const statusEl = document.getElementById("grove-notes-status");
    const listEl = document.getElementById("grove-notes-list");
    const pagerEl = document.getElementById("grove-notes-pager");
    if (!statusEl || !listEl || !pagerEl) return;

    if (revokedState) {
      statusEl.textContent = "Binding changed — reload to connect.";
      listEl.innerHTML = "";
      pagerEl.hidden = true;
      return;
    }

    const myGen = ++listRequestGen;
    if (!cursor) {
      statusEl.textContent = "Loading notes…";
      listEl.innerHTML = "";
      pagerEl.hidden = true;
    }

    const params: ListNotesParams = {
      ...(filterState.articleId ? { articleId: filterState.articleId } : {}),
      ...(view === "highlights"
        ? {
            view: "highlights" as const,
            ...(filterState.color
              ? { color: filterState.color as HighlightColor }
              : {}),
            ...(filterState.dateFrom ? { dateFrom: filterState.dateFrom } : {}),
            ...(filterState.dateTo ? { dateTo: filterState.dateTo } : {}),
            ...(filterState.attachmentState
              ? {
                  attachmentState:
                    filterState.attachmentState as AttachmentState,
                }
              : {}),
          }
        : view === "updates"
          ? {
              view: "updates" as const,
              ...(filterState.category
                ? { category: filterState.category as NoteCategory }
                : {}),
            }
          : {
              processingState: (view === "withdrawn"
                ? "Withdrawn"
                : view === "archive"
                  ? "Archived"
                  : "Active") as ProcessingState,
              ...(filterState.category
                ? { category: filterState.category as NoteCategory }
                : {}),
              ...(filterState.attachmentState
                ? {
                    attachmentState:
                      filterState.attachmentState as AttachmentState,
                  }
                : {}),
            }),
      ...(cursor ? { cursor } : {}),
    };

    try {
      const res = await options.api.listNotes(params);
      if (myGen !== listRequestGen || currentNotesView !== view) return;
      lastListItems = cursor
        ? [...lastListItems, ...res.items]
        : [...res.items];
      lastListCursor = res.nextCursor;
      renderListItems(lastListItems, view, lastListCursor);
    } catch (err) {
      if (myGen !== listRequestGen || currentNotesView !== view) return;
      const msg =
        err instanceof PersonalApiError
          ? err.message
          : "Could not load records from local service";
      statusEl.textContent = "Unable to load records";
      listEl.innerHTML = "";
      const errBox = el("div", "grove-notes-error-state");
      errBox.setAttribute("role", "alert");
      const errMain = el("div", "grove-notes-error-main");
      const iconWrap = el("span", "grove-notes-error-icon");
      iconWrap.innerHTML = ALERT_ICON_SVG;
      const copyWrap = el("div", "grove-notes-error-copy");
      copyWrap.appendChild(
        el("strong", "grove-notes-error-title", "Could not load notes"),
      );
      copyWrap.appendChild(el("p", "grove-notes-error-msg", msg));
      errMain.append(iconWrap, copyWrap);
      const retryBtn = el("button", "grove-btn grove-notes-retry-btn");
      retryBtn.type = "button";
      retryBtn.innerHTML = REFRESH_ICON_SVG;
      retryBtn.appendChild(document.createTextNode("Retry"));
      retryBtn.addEventListener("click", () => {
        void loadNotesView(view);
      });
      errBox.append(errMain, retryBtn);
      listEl.appendChild(errBox);
      pagerEl.hidden = true;
    }
  };

  // --- Global DOM event bindings ---
  let listenersBound = false;
  const bindGlobalListeners = (): void => {
    if (listenersBound) return;
    listenersBound = true;

    const handleSelection = (): void => {
      if (
        currentRouteKind !== "article" ||
        !currentArticleId ||
        !currentContentVersion ||
        revokedState
      ) {
        hideSelectionToolbar();
        return;
      }
      if (editor || reattachNote) return;
      const sel = window.getSelection();
      const bodyEl = document.getElementById("grove-article-body");
      if (!sel || !bodyEl || sel.isCollapsed || !sel.rangeCount) {
        hideSelectionToolbar();
        return;
      }
      const range = sel.getRangeAt(0);
      if (
        !bodyEl.contains(range.commonAncestorContainer) &&
        range.commonAncestorContainer !== bodyEl
      ) {
        hideSelectionToolbar();
        return;
      }
      const anchor = captureDomSelectionAnchor(
        sel,
        bodyEl,
        currentContentVersion,
      );
      if (!anchor) {
        hideSelectionToolbar();
        return;
      }
      const rects = [...range.getClientRects()].filter(
        (r) => r.width > 0 && r.bottom > 56 && r.top < window.innerHeight,
      );
      if (rects.length === 0) {
        hideSelectionToolbar();
        return;
      }
      currentSelectionAnchor = anchor;
      currentSelectionArticleId = currentArticleId;
      const tb = getSelectionToolbar();
      tb.hidden = false;
      const first = rects[0]!;
      const last = rects[rects.length - 1]!;
      const placeAbove = first.top > (tb.offsetHeight || 38) + 70;
      const targetRect = placeAbove ? first : last;
      const sidebar = document.getElementById("grove-sidebar");
      const sidebarRect =
        sidebar && getComputedStyle(sidebar).display !== "none"
          ? sidebar.getBoundingClientRect()
          : null;
      const minLeft =
        sidebarRect && sidebarRect.width > 0
          ? Math.round(sidebarRect.right) + 8
          : 8;
      const left = Math.max(
        minLeft,
        Math.min(
          (targetRect.left + targetRect.right - (tb.offsetWidth || 260)) / 2,
          window.innerWidth - (tb.offsetWidth || 260) - 16,
        ),
      );
      const top = placeAbove
        ? first.top - (tb.offsetHeight || 38) - 8
        : Math.min(
            last.bottom + 8,
            window.innerHeight - (tb.offsetHeight || 38) - 10,
          );
      tb.style.left = `${String(Math.round(left))}px`;
      tb.style.top = `${String(Math.round(top))}px`;
    };

    document.addEventListener("selectionchange", handleSelection);

    // Keep live DOM selection alive when pressing toolbar buttons or header Add note.
    document.addEventListener(
      "mousedown",
      (ev) => {
        const target = ev.target as HTMLElement | null;
        if (
          target?.closest("#grove-selection-toolbar") ||
          target?.closest("#grove-add-note-btn")
        ) {
          ev.preventDefault();
        }
      },
      true,
    );

    document.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const addBtn = target.closest("#grove-add-note-btn");
      if (addBtn && currentArticleId && currentContentVersion) {
        const anchor: Anchor = currentSelectionAnchor ?? {
          scope: "article",
          contentVersion: currentContentVersion,
          textVersion: TEXT_VERSION,
        };
        openEditor({
          articleId: currentArticleId,
          anchor,
          existingNote: null,
          trigger: addBtn as HTMLElement,
        });
        return;
      }

      const pop = document.getElementById("grove-note-popover");
      if (
        pop &&
        !pop.hidden &&
        !pop.contains(target) &&
        !target.closest("[data-grove-note-ids]")
      ) {
        hidePopover(false);
      }

      const edModal = document.getElementById("grove-note-editor-modal");
      if (edModal && !edModal.hidden && target === edModal) {
        closeEditor({ keepDraft: true, restoreFocus: true });
      }
      const reModal = document.getElementById("grove-reattach-modal");
      if (reModal && !reModal.hidden && target === reModal) {
        closeReattachModal();
      }
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (
        ev.altKey &&
        ev.code === "KeyN" &&
        currentSelectionAnchor &&
        currentSelectionArticleId
      ) {
        ev.preventDefault();
        const anchor = currentSelectionAnchor;
        const artId = currentSelectionArticleId;
        hideSelectionToolbar();
        window.getSelection()?.removeAllRanges();
        openEditor({
          articleId: artId,
          anchor,
          existingNote: null,
          trigger: document.getElementById("grove-add-note-btn"),
        });
      }
    });

    // V03 mobile software-keyboard viewport inset handling.
    const syncVisualViewport = (): void => {
      const vv = window.visualViewport;
      if (!vv) return;
      const bottomInset = Math.max(
        0,
        window.innerHeight - (vv.height + vv.offsetTop),
      );
      document.documentElement.style.setProperty(
        "--grove-vv-bottom",
        `${String(Math.round(bottomInset))}px`,
      );
      if (editor && bottomInset > 0) {
        const ta = document.getElementById("grove-editor-body");
        ta?.scrollIntoView({ block: "nearest" });
      }
    };
    window.visualViewport?.addEventListener("resize", syncVisualViewport);
    window.visualViewport?.addEventListener("scroll", syncVisualViewport);
  };

  bindGlobalListeners();

  return {
    async onRouteChanged(meta) {
      currentRouteKind = meta.routeKind;
      currentArticleId = meta.articleId;
      currentContentVersion = meta.contentVersion;
      const mainEl = document.getElementById("grove-main");
      const nextNotesView =
        meta.routeKind === "notes"
          ? (mainEl?.getAttribute("data-grove-notes-view") ?? "active")
          : null;
      if (meta.routeKind === "notes") {
        if (restoredFilterForNextRoute) {
          restoredFilterForNextRoute = false;
        } else if (nextNotesView !== currentNotesView) {
          filterState = emptyFilters();
        }
      }
      currentNotesView = nextNotesView;

      hideSelectionToolbar();
      hidePopover(false);

      if (
        meta.routeKind === "article" &&
        meta.articleId &&
        meta.contentVersion
      ) {
        await loadArticleNotes(meta.articleId, meta.contentVersion);
      } else if (meta.routeKind === "notes" && currentNotesView) {
        const activeTab = document.querySelector<HTMLElement>(
          ".grove-notes-tab.is-active",
        );
        activeTab?.scrollIntoView({ inline: "nearest", block: "nearest" });
        renderFiltersBar(currentNotesView);
        await loadNotesView(currentNotesView);
      } else {
        articleNotes = [];
        notesById.clear();
        updateHeaderNoteBadge();
      }
    },
    onBeforeSwap() {
      hideSelectionToolbar();
      hidePopover(false);
      // Preserve unfinished editor drafts across swaps without leaving stale overlay pointers.
      if (editor) {
        closeEditor({ keepDraft: true, restoreFocus: false });
      }
      if (reattachNote) {
        closeReattachModal();
      }
    },
    onEscape() {
      if (reattachNote) {
        closeReattachModal();
        return true;
      }
      if (editor) {
        closeEditor({ keepDraft: true, restoreFocus: true });
        return true;
      }
      const pop = document.getElementById("grove-note-popover");
      if (pop && !pop.hidden) {
        hidePopover(true);
        return true;
      }
      const tb = document.getElementById("grove-selection-toolbar");
      if (tb && !tb.hidden) {
        hideSelectionToolbar();
        window.getSelection()?.removeAllRanges();
        return true;
      }
      return false;
    },
    hasBlockingOverlay() {
      const pop = document.getElementById("grove-note-popover");
      return Boolean(editor || reattachNote || (pop && !pop.hidden));
    },
    isEditing() {
      return Boolean(editor);
    },
    onRevoked(reason) {
      revokedState = true;
      articleRequestGen += 1;
      listRequestGen += 1;
      articleNotes = [];
      notesById.clear();
      lastListItems = [];
      lastListCursor = "";
      hideSelectionToolbar();
      hidePopover(false);
      const bodyEl = document.getElementById("grove-article-body");
      if (bodyEl && currentContentVersion) {
        renderArticleAnnotations(bodyEl, currentContentVersion, [], {
          onOpenNotes: () => undefined,
          onAddSectionNote: () => undefined,
          onAddBlockNote: () => undefined,
        });
      }
      updateHeaderNoteBadge();
      const statusEl = document.getElementById("grove-notes-status");
      const listEl = document.getElementById("grove-notes-list");
      const pagerEl = document.getElementById("grove-notes-pager");
      if (statusEl)
        statusEl.textContent = "Binding changed — reload to connect.";
      if (listEl) listEl.innerHTML = "";
      if (pagerEl) pagerEl.hidden = true;
      showToast(`Binding changed (${reason}) — reload to connect`, {
        isError: true,
        actionLabel: "Reload",
        onAction: () => window.location.reload(),
      });
    },
    onBuildUpdated(changedArticleIds) {
      if (revokedState) return;
      if (editor) {
        showToast(
          "Library updated — finish or save your draft, then refresh.",
          {
            actionLabel: "Refresh",
            onAction: () => window.location.reload(),
          },
        );
        return;
      }
      if (
        currentRouteKind === "article" &&
        currentArticleId &&
        (changedArticleIds.length === 0 ||
          changedArticleIds.includes(currentArticleId))
      ) {
        showToast("Library updated", {
          actionLabel: "Refresh",
          onAction: () => window.location.reload(),
        });
      }
    },
    onBuildError(message) {
      showToast(`Build error (previous view preserved): ${message}`, {
        isError: true,
      });
    },
    captureFilterSnapshot() {
      if (currentRouteKind !== "notes") return null;
      return { notesFilters: { ...filterState } };
    },
    restoreFilterSnapshot(extra) {
      const saved = extra?.["notesFilters"];
      if (!saved || typeof saved !== "object") return;
      filterState = {
        ...emptyFilters(),
        ...(saved as Partial<NotesFilterState>),
      };
      restoredFilterForNextRoute = true;
      if (currentRouteKind === "notes" && currentNotesView) {
        renderFiltersBar(currentNotesView);
        void loadNotesView(currentNotesView);
      }
    },
    showToast,
    clearForRebind() {
      revokedState = false;
      filterState = emptyFilters();
      articleNotes = [];
      notesById.clear();
      lastListItems = [];
      lastListCursor = "";
      closeEditor({ keepDraft: false, restoreFocus: false });
      closeReattachModal();
      hidePopover(false);
      hideSelectionToolbar();
    },
  };
}
