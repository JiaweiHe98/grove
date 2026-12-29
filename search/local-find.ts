import { normalizeExact } from "./adapter.js";

export interface LocalFindState {
  readonly open: boolean;
  readonly query: string;
  readonly total: number;
  readonly currentIndex: number;
}

export interface LocalFindControllerOptions {
  readonly headerClearancePx?: number;
  readonly runProgrammaticScroll?: (fn: () => void) => void;
  readonly onStateChange?: (state: LocalFindState) => void;
}

export interface LocalFindController {
  open(trigger?: HTMLElement | null): void;
  search(query: string): LocalFindState;
  next(): LocalFindState;
  prev(): LocalFindState;
  close(): void;
  clearOnNavigate(): void;
  getState(): LocalFindState;
}

const IGNORED_ANCESTOR_SELECTOR =
  "[data-grove-ignore], script, style, noscript, button, .grove-copy-btn, .grove-code-toolbar, .grove-math-toolbar, .grove-inline-math-copy, .katex-mathml, .katex-html";

function collectSearchRoots(): HTMLElement[] {
  const roots: HTMLElement[] = [];
  const article = document.querySelector<HTMLElement>("article.grove-article");
  if (!article) return roots;
  const h1 = article.querySelector<HTMLElement>("h1");
  if (h1 && !h1.closest("[data-grove-ignore]")) {
    roots.push(h1);
  }
  const body = document.getElementById("grove-article-body");
  if (body) {
    roots.push(body);
  }
  return roots;
}

function collectAllArticleDetails(): HTMLDetailsElement[] {
  const article = document.querySelector<HTMLElement>("article.grove-article");
  if (!article) return [];
  return [...article.querySelectorAll<HTMLDetailsElement>("details")];
}

function buildCaseFoldedIndexMap(raw: string): {
  readonly normalized: string;
  readonly startOffsets: readonly number[];
  readonly endOffsets: readonly number[];
} {
  // Fast path: ASCII/NFC text where UTF-16 lengths match after lowercasing.
  const nfc = raw.normalize("NFC");
  const lower = nfc.toLowerCase();
  if (nfc === raw && lower.length === raw.length) {
    const startOffsets: number[] = [];
    const endOffsets: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      startOffsets.push(i);
      endOffsets.push(i + 1);
    }
    return { normalized: lower, startOffsets, endOffsets };
  }
  // Safe fallback tracking per-code-unit indices in original text.
  let normalized = "";
  const startOffsets: number[] = [];
  const endOffsets: number[] = [];
  for (let i = 0; i < raw.length;) {
    const cp = raw.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + step);
    const folded = ch.normalize("NFC").toLowerCase();
    for (let j = 0; j < folded.length; j++) {
      startOffsets.push(i);
      endOffsets.push(i + step);
    }
    normalized += folded;
    i += step;
  }
  return { normalized, startOffsets, endOffsets };
}

function isIgnorableTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return true;
  if (parent.closest(IGNORED_ANCESTOR_SELECTOR)) return true;
  return false;
}

/**
 * Offline literal Find-in-article controller using DOM `TreeWalker`.
 * - Works when global Pagefind index fails.
 * - Searches the article title (`<h1>`) and `#grove-article-body`, skipping `[data-grove-ignore]`.
 * - Expands collapsed `<details>` to reveal the active hit and restores exact prior
 *   `<details>` state, scroll position, and focus on `close()`.
 * - Never writes reading progress or browser history.
 */
export function createLocalFindController(
  options: LocalFindControllerOptions = {},
): LocalFindController {
  const headerClearancePx = options.headerClearancePx ?? 24;
  const runScroll = options.runProgrammaticScroll ?? ((fn) => fn());

  let isOpen = false;
  let query = "";
  let marks: HTMLElement[] = [];
  let currentIndex = -1;
  let savedDetailsStates: Map<HTMLDetailsElement, boolean> | null = null;
  let savedScrollTop: number | null = null;
  let savedFocusEl: HTMLElement | null = null;

  const getState = (): LocalFindState => ({
    open: isOpen,
    query,
    total: marks.length,
    currentIndex,
  });

  const emit = (): LocalFindState => {
    const state = getState();
    options.onStateChange?.(state);
    return state;
  };

  const clearMarks = (): void => {
    const parents = new Set<Node>();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
      parents.add(parent);
    }
    for (const parent of parents) {
      parent.normalize();
    }
    marks = [];
    currentIndex = -1;
  };

  const restoreSavedDetails = (): void => {
    if (!savedDetailsStates) return;
    for (const [details, wasOpen] of savedDetailsStates.entries()) {
      if (details.isConnected) {
        details.open = wasOpen;
      }
    }
  };

  const revealMark = (mark: HTMLElement): void => {
    // Expand enclosing collapsed <details> before measuring geometry.
    let cursor: HTMLElement | null = mark.parentElement;
    while (cursor) {
      if (cursor.tagName.toLowerCase() === "details") {
        (cursor as HTMLDetailsElement).open = true;
      }
      cursor = cursor.parentElement;
    }

    const viewport = document.getElementById("viewport");
    const header = document.getElementById("grove-header");
    if (!viewport) return;
    const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
    const rect = mark.getBoundingClientRect();
    const desiredTop = headerBottom + headerClearancePx;
    const delta = rect.top - desiredTop;
    runScroll(() => {
      const maxScroll = Math.max(
        0,
        viewport.scrollHeight - viewport.clientHeight,
      );
      viewport.scrollTop = Math.max(
        0,
        Math.min(maxScroll, viewport.scrollTop + delta),
      );
    });
  };

  const activateIndex = (nextIdx: number): void => {
    for (const m of marks) {
      m.classList.remove("is-current");
      m.removeAttribute("aria-current");
    }
    if (marks.length === 0) {
      currentIndex = -1;
      return;
    }
    const wrapped = ((nextIdx % marks.length) + marks.length) % marks.length;
    currentIndex = wrapped;
    const target = marks[wrapped]!;
    target.classList.add("is-current");
    target.setAttribute("aria-current", "true");
    revealMark(target);
  };

  const open = (trigger?: HTMLElement | null): void => {
    if (!isOpen) {
      const viewport = document.getElementById("viewport");
      savedDetailsStates = new Map<HTMLDetailsElement, boolean>();
      for (const details of collectAllArticleDetails()) {
        savedDetailsStates.set(details, details.open);
      }
      savedScrollTop = viewport ? viewport.scrollTop : null;
      savedFocusEl =
        trigger ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      isOpen = true;
    }
    emit();
  };

  const search = (rawQuery: string): LocalFindState => {
    if (!isOpen) {
      open();
    }
    clearMarks();
    query = rawQuery;
    const needle = normalizeExact(rawQuery);
    if (needle.length === 0) {
      restoreSavedDetails();
      return emit();
    }

    const roots = collectSearchRoots();
    const pendingMatches: Array<{
      readonly node: Text;
      readonly start: number;
      readonly end: number;
    }> = [];

    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType !== Node.TEXT_NODE) {
            return NodeFilter.FILTER_REJECT;
          }
          if (!node.nodeValue || node.nodeValue.length === 0) {
            return NodeFilter.FILTER_REJECT;
          }
          if (isIgnorableTextNode(node as Text)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let current = walker.nextNode();
      while (current) {
        const textNode = current as Text;
        const raw = textNode.nodeValue ?? "";
        const mapped = buildCaseFoldedIndexMap(raw);
        let from = 0;
        while (from <= mapped.normalized.length - needle.length) {
          const hitIdx = mapped.normalized.indexOf(needle, from);
          if (hitIdx === -1) break;
          const start = mapped.startOffsets[hitIdx]!;
          const end = mapped.endOffsets[hitIdx + needle.length - 1]!;
          pendingMatches.push({ node: textNode, start, end });
          from = hitIdx + Math.max(1, needle.length);
        }
        current = walker.nextNode();
      }
    }

    // Group matches per text node and split from right to left to keep offsets exact.
    const byNode = new Map<
      Text,
      Array<{ readonly start: number; readonly end: number }>
    >();
    for (const m of pendingMatches) {
      const list = byNode.get(m.node) ?? [];
      list.push({ start: m.start, end: m.end });
      byNode.set(m.node, list);
    }

    const nodeMarks = new Map<Text, HTMLElement[]>();
    for (const [textNode, ranges] of byNode.entries()) {
      const created: HTMLElement[] = [];
      const sortedDesc = [...ranges].sort((a, b) => b.start - a.start);
      for (const r of sortedDesc) {
        const afterNode = textNode.splitText(r.end);
        const matchNode = textNode.splitText(r.start);
        const mark = document.createElement("mark");
        mark.className = "grove-find-hit";
        mark.setAttribute("data-grove-find-mark", "true");
        mark.textContent = matchNode.nodeValue ?? "";
        afterNode.parentNode?.insertBefore(mark, afterNode);
        matchNode.parentNode?.removeChild(matchNode);
        created.push(mark);
      }
      created.reverse();
      nodeMarks.set(textNode, created);
    }

    // Emit marks strictly in document order.
    const seenNodes = new Set<Text>();
    for (const m of pendingMatches) {
      if (seenNodes.has(m.node)) continue;
      seenNodes.add(m.node);
      const list = nodeMarks.get(m.node);
      if (list) marks.push(...list);
    }

    if (marks.length > 0) {
      restoreSavedDetails();
      activateIndex(0);
    } else {
      restoreSavedDetails();
    }
    return emit();
  };

  const next = (): LocalFindState => {
    if (marks.length === 0) return emit();
    restoreSavedDetails();
    activateIndex(currentIndex + 1);
    return emit();
  };

  const prev = (): LocalFindState => {
    if (marks.length === 0) return emit();
    restoreSavedDetails();
    activateIndex(currentIndex - 1);
    return emit();
  };

  const close = (): void => {
    if (!isOpen) return;
    clearMarks();
    restoreSavedDetails();
    const viewport = document.getElementById("viewport");
    const restoreScroll = savedScrollTop;
    const focusEl = savedFocusEl;
    savedDetailsStates = null;
    savedScrollTop = null;
    savedFocusEl = null;
    query = "";
    isOpen = false;
    if (viewport && restoreScroll !== null) {
      runScroll(() => {
        viewport.scrollTop = restoreScroll;
      });
    }
    if (focusEl && focusEl.isConnected) {
      focusEl.focus({ preventScroll: true });
    }
    emit();
  };

  const clearOnNavigate = (): void => {
    clearMarks();
    savedDetailsStates = null;
    savedScrollTop = null;
    savedFocusEl = null;
    query = "";
    isOpen = false;
    emit();
  };

  return {
    open,
    search,
    next,
    prev,
    close,
    clearOnNavigate,
    getState,
  };
}
