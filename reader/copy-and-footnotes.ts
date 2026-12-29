import { buildCitationTarget } from "../core/index.js";

export interface CopyAndFootnoteController {
  readonly dismissAll: () => void;
}

const POPOVER_ID = "grove-footnote-popover";
const FALLBACK_ID = "grove-copy-fallback";
const NARROW_MEDIA = "(max-width: 760px)";

interface ActiveFootnoteState {
  readonly trigger: HTMLAnchorElement;
  readonly popover: HTMLElement;
}

interface ActiveFallbackState {
  readonly trigger: HTMLElement | null;
  readonly panel: HTMLElement;
}

function readJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function getOrCreateFootnotePopover(): HTMLElement {
  let el = document.getElementById(POPOVER_ID);
  if (el) return el;
  el = document.createElement("div");
  el.id = POPOVER_ID;
  el.className = "grove-footnote-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Footnote preview");
  el.hidden = true;
  el.innerHTML =
    '<div class="grove-footnote-popover-header">' +
    '<span class="grove-footnote-popover-title"></span>' +
    '<button type="button" class="grove-icon-btn grove-footnote-close" aria-label="Close footnote preview">×</button>' +
    "</div>" +
    '<div class="grove-footnote-popover-body"></div>' +
    '<div class="grove-footnote-popover-footer">' +
    '<a class="grove-footnote-jump" href="#">Jump to footnote</a>' +
    "</div>";
  document.body.appendChild(el);
  return el;
}

function getOrCreateCopyFallback(): HTMLElement {
  let el = document.getElementById(FALLBACK_ID);
  if (el) return el;
  el = document.createElement("div");
  el.id = FALLBACK_ID;
  el.className = "grove-copy-fallback";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Manual copy text");
  el.hidden = true;
  el.innerHTML =
    '<div class="grove-copy-fallback-header">' +
    '<strong class="grove-copy-fallback-title">Copy unavailable — select and copy manually</strong>' +
    '<button type="button" class="grove-icon-btn grove-copy-fallback-close" aria-label="Close copy panel">×</button>' +
    "</div>" +
    '<p class="grove-copy-fallback-note" hidden></p>' +
    '<textarea class="grove-copy-fallback-text" readonly rows="4" aria-label="Copyable plain text"></textarea>';
  document.body.appendChild(el);
  return el;
}

/**
 * Extracts sanitized footnote body text from the rendered `#fn-{id}` list item,
 * omitting the trailing return-to-reference link so preview HTML carries zero
 * duplicate navigation links or executable content.
 */
function readSanitizedFootnoteText(fnId: string): string | null {
  const target = document.getElementById(`fn-${encodeURIComponent(fnId)}`);
  if (!target) return null;
  const clone = target.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-grove-ignore]").forEach((ignored) => {
    ignored.remove();
  });
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function positionPopover(popover: HTMLElement, trigger: HTMLElement): void {
  const isNarrow = window.matchMedia(NARROW_MEDIA).matches;
  popover.classList.toggle("is-sheet", isNarrow);
  if (isNarrow) {
    popover.style.top = "";
    popover.style.left = "";
    popover.style.right = "";
    popover.style.bottom = "";
    return;
  }

  const rect = trigger.getBoundingClientRect();
  const margin = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popRect = popover.getBoundingClientRect();
  const popW = Math.min(popRect.width || 320, vw - margin * 2);
  const popH = popRect.height || 140;

  let left = rect.left;
  if (left + popW > vw - margin) {
    left = vw - margin - popW;
  }
  if (left < margin) left = margin;

  const spaceBelow = vh - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  let top = rect.bottom + 8;
  if (spaceBelow < popH && spaceAbove > spaceBelow) {
    top = Math.max(margin, rect.top - popH - 8);
  } else if (top + popH > vh - margin) {
    top = Math.max(margin, vh - margin - popH);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
  popover.style.right = "auto";
  popover.style.bottom = "auto";
}

function buildArticleCitationFromDom(
  doc: Document,
  headingFragment?: string,
  headingLabel?: string,
): {
  readonly markdownCitation: string;
  readonly fallbackLabel: string | null;
} | null {
  const articleEl = doc.querySelector<HTMLElement>("article[data-article-id]");
  if (!articleEl) return null;
  const articleId = articleEl.getAttribute("data-article-id");
  if (!articleId) return null;
  const title =
    articleEl.getAttribute("data-article-title") ??
    articleEl.querySelector("h1")?.textContent?.trim() ??
    articleId;
  const basePath =
    doc.documentElement.getAttribute("data-grove-base-path") ?? "/";
  const verifiedFragments = readJsonArray(
    articleEl.getAttribute("data-verified-fragments"),
  );
  const result = buildCitationTarget({
    articleId,
    title,
    basePath,
    ...(headingLabel !== undefined ? { heading: headingLabel } : {}),
    ...(headingFragment !== undefined ? { headingFragment } : {}),
    verifiedFragments,
  });
  return {
    markdownCitation: result.markdownCitation,
    fallbackLabel: result.fallbackLabel,
  };
}

/**
 * Attempts clipboard write only on explicit user gesture. Reports `"Copied"`
 * exclusively after `navigator.clipboard.writeText` resolves; otherwise shows
 * exact selectable plain text without claiming copy success.
 */
async function attemptClipboardCopy(
  text: string,
  trigger: HTMLElement,
  onFallback: (text: string, trigger: HTMLElement, note: string | null) => void,
  note: string | null = null,
): Promise<boolean> {
  const originalLabel =
    trigger.getAttribute("data-grove-copy-label") ??
    trigger.textContent?.trim() ??
    "Copy";
  if (!trigger.hasAttribute("data-grove-copy-label")) {
    trigger.setAttribute("data-grove-copy-label", originalLabel);
  }

  const clip = navigator.clipboard;
  if (!clip || typeof clip.writeText !== "function") {
    onFallback(text, trigger, note);
    return false;
  }

  try {
    await clip.writeText(text);
    trigger.setAttribute("data-copy-state", "copied");
    trigger.textContent = originalLabel === "⧉" ? "✓" : "Copied";
    window.setTimeout(() => {
      if (trigger.getAttribute("data-copy-state") === "copied") {
        trigger.removeAttribute("data-copy-state");
        trigger.textContent = originalLabel;
      }
    }, 1800);
    return true;
  } catch {
    trigger.removeAttribute("data-copy-state");
    trigger.textContent = originalLabel;
    onFallback(text, trigger, note);
    return false;
  }
}

/**
 * Binds RT-06 code/formula copy buttons, RT-02 article/section Markdown
 * citation copy buttons, and RT-07 footnote preview popovers with exact
 * focus return, edge flipping, narrow-screen sheet mode, and zero network calls.
 */
export function bindCopyAndFootnotes(): CopyAndFootnoteController {
  let activeFootnote: ActiveFootnoteState | null = null;
  let activeFallback: ActiveFallbackState | null = null;

  const closeFootnote = (restoreFocus: boolean): void => {
    if (!activeFootnote) return;
    const { popover, trigger } = activeFootnote;
    popover.hidden = true;
    activeFootnote = null;
    if (restoreFocus) {
      trigger.focus({ preventScroll: true });
    }
  };

  const closeFallback = (restoreFocus: boolean): void => {
    if (!activeFallback) return;
    const { panel, trigger } = activeFallback;
    panel.hidden = true;
    activeFallback = null;
    if (restoreFocus && trigger) {
      trigger.focus({ preventScroll: true });
    }
  };

  const openFallback = (
    text: string,
    trigger: HTMLElement,
    note: string | null,
  ): void => {
    closeFootnote(false);
    const panel = getOrCreateCopyFallback();
    const noteEl = panel.querySelector<HTMLElement>(
      ".grove-copy-fallback-note",
    );
    const textarea = panel.querySelector<HTMLTextAreaElement>(
      ".grove-copy-fallback-text",
    );
    if (noteEl) {
      if (note) {
        noteEl.textContent = note;
        noteEl.hidden = false;
      } else {
        noteEl.textContent = "";
        noteEl.hidden = true;
      }
    }
    if (textarea) {
      textarea.value = text;
    }
    panel.hidden = false;
    activeFallback = { trigger, panel };
    if (textarea) {
      textarea.focus({ preventScroll: true });
      textarea.select();
    }
  };

  const openFootnote = (fnId: string, trigger: HTMLAnchorElement): void => {
    const text = readSanitizedFootnoteText(fnId);
    if (text === null) return;
    closeFallback(false);
    const popover = getOrCreateFootnotePopover();
    const titleEl = popover.querySelector<HTMLElement>(
      ".grove-footnote-popover-title",
    );
    const bodyEl = popover.querySelector<HTMLElement>(
      ".grove-footnote-popover-body",
    );
    const jumpEl = popover.querySelector<HTMLAnchorElement>(
      ".grove-footnote-jump",
    );
    if (titleEl) titleEl.textContent = `Footnote ${fnId}`;
    if (bodyEl) bodyEl.textContent = text;
    if (jumpEl) {
      jumpEl.href = `#fn-${encodeURIComponent(fnId)}`;
      jumpEl.setAttribute("data-grove-intent", "explicit");
    }
    popover.hidden = false;
    activeFootnote = { trigger, popover };
    positionPopover(popover, trigger);
    popover.querySelector<HTMLElement>(".grove-footnote-close")?.focus({
      preventScroll: true,
    });
  };

  // Intercept footnote reference clicks in the capture phase so Astro's
  // ClientRouter never navigates to #fn-* or scrolls #viewport.
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as HTMLElement | null;
      const fnRef = target?.closest<HTMLAnchorElement>(
        "a[data-grove-footnote-ref]",
      );
      if (!fnRef || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const fnId = fnRef.getAttribute("data-grove-footnote-ref");
      if (!fnId) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (activeFootnote?.trigger === fnRef) {
        closeFootnote(true);
      } else {
        openFootnote(fnId, fnRef);
      }
    },
    true,
  );

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // Footnote popover close button or jump link.
    if (target.closest(".grove-footnote-close")) {
      event.preventDefault();
      closeFootnote(true);
      return;
    }
    if (target.closest(".grove-footnote-jump")) {
      closeFootnote(false);
      return;
    }

    // Copy fallback close button.
    if (target.closest(".grove-copy-fallback-close")) {
      event.preventDefault();
      closeFallback(true);
      return;
    }

    // RT-06 code / formula copy button.
    const copyBtn = target.closest<HTMLElement>(
      "button[data-grove-copy-source]",
    );
    if (copyBtn) {
      const source = copyBtn.getAttribute("data-grove-copy-source") ?? "";
      event.preventDefault();
      event.stopPropagation();
      void attemptClipboardCopy(source, copyBtn, openFallback);
      return;
    }

    // RT-02 article / section citation copy button.
    const citationBtn = target.closest<HTMLElement>(
      "button[data-grove-copy-citation]",
    );
    if (citationBtn) {
      const frag = citationBtn.getAttribute("data-grove-copy-fragment");
      const heading = citationBtn.getAttribute("data-grove-copy-heading");
      const citation = buildArticleCitationFromDom(
        document,
        frag || undefined,
        heading || undefined,
      );
      if (citation) {
        event.preventDefault();
        event.stopPropagation();
        void attemptClipboardCopy(
          citation.markdownCitation,
          citationBtn,
          openFallback,
          citation.fallbackLabel,
        );
      }
      return;
    }

    // Outside click dismisses active footnote popover or copy fallback.
    if (activeFootnote && !activeFootnote.popover.contains(target)) {
      closeFootnote(true);
    }
    if (activeFallback && !activeFallback.panel.contains(target)) {
      closeFallback(true);
    }
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (activeFootnote) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeFootnote(true);
        return;
      }
      if (activeFallback) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeFallback(true);
      }
    },
    true,
  );

  window.addEventListener("resize", () => {
    if (activeFootnote) {
      positionPopover(activeFootnote.popover, activeFootnote.trigger);
    }
  });

  return {
    dismissAll: () => {
      closeFootnote(false);
      closeFallback(false);
    },
  };
}
