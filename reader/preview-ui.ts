import { formatReadMinutes, type ScopedPreviewRecord } from "../core/index.js";
import type { ScopedStaticStore } from "./storage.js";

export interface PreviewLoadOutcome {
  readonly ok: boolean;
  readonly stale: boolean;
  readonly record: ScopedPreviewRecord | null;
  readonly sectionExcerpt: string | null;
  readonly error: string | null;
}

export interface PreviewUiController {
  readonly dismiss: (restoreFocus?: boolean) => void;
  readonly isOpen: () => boolean;
  readonly syncReadLaterState: () => void;
}

export interface PreviewUiOptions {
  readonly loadPreview: (
    articleId: string,
    fragment?: string,
  ) => Promise<PreviewLoadOutcome>;
  readonly store: ScopedStaticStore;
  readonly onReadLaterChanged: () => void;
}

const POPOVER_ID = "grove-page-preview";
const NARROW_MEDIA = "(max-width: 760px)";
const HOVER_DELAY_MS = 250;
const HIDE_DELAY_MS = 160;

function positionPreviewPopover(
  popover: HTMLElement,
  trigger: HTMLElement,
): void {
  const isNarrow = window.matchMedia(NARROW_MEDIA).matches;
  popover.classList.toggle("is-sheet", isNarrow);
  if (isNarrow) {
    popover.style.left = "";
    popover.style.top = "";
    popover.style.right = "";
    popover.style.bottom = "";
    return;
  }

  const rect = trigger.getBoundingClientRect();
  const margin = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popRect = popover.getBoundingClientRect();
  const popW = Math.min(popRect.width || 340, vw - margin * 2);
  const popH = popRect.height || 180;

  let left = rect.left;
  // Prefer opening beside sidebar tree triggers so tree items stay easy to browse.
  if (trigger.closest("#grove-sidebar")) {
    left = rect.right + 10;
  }
  if (left + popW > vw - margin) {
    left = vw - margin - popW;
  }
  if (left < margin) left = margin;

  const spaceBelow = vh - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  let top = rect.bottom + 8;
  if (trigger.closest("#grove-sidebar")) {
    top = Math.max(margin, Math.min(vh - margin - popH, rect.top - 6));
  } else if (spaceBelow < popH && spaceAbove > spaceBelow) {
    top = Math.max(margin, rect.top - popH - 8);
  } else if (top + popH > vh - margin) {
    top = Math.max(margin, vh - margin - popH);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
  popover.style.right = "auto";
  popover.style.bottom = "auto";
}

function getPreviewTarget(el: HTMLElement): {
  readonly articleId: string;
  readonly fragment?: string;
} | null {
  const articleId = el.getAttribute("data-grove-preview-target");
  if (!articleId) return null;
  const fragment = el.getAttribute("data-grove-preview-fragment") ?? undefined;
  return fragment ? { articleId, fragment } : { articleId };
}

/**
 * Interactive RT-01 Page Preview popover controller (V02, V06, F04).
 * Supports 250ms delayed hover (staying open when moving pointer into the
 * popover) and explicit keyboard/touch preview buttons. Never records visits,
 * reading positions, history entries, or service requests.
 */
export function bindPreviewUi(options: PreviewUiOptions): PreviewUiController {
  let openTrigger: HTMLElement | null = null;
  let openArticleId: string | null = null;
  let openGen = 0;
  let hoverTimer: number | null = null;
  let hideTimer: number | null = null;
  let pointerInsidePopover = false;
  let explicitTriggerOpened = false;

  const clearTimers = (): void => {
    if (hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  const getPopover = (): HTMLElement | null =>
    document.getElementById(POPOVER_ID);

  const dismiss = (restoreFocus = false): void => {
    clearTimers();
    openGen += 1;
    const popover = getPopover();
    if (popover) {
      popover.hidden = true;
      popover.innerHTML = "";
    }
    const prevTrigger = openTrigger;
    openTrigger = null;
    openArticleId = null;
    pointerInsidePopover = false;
    explicitTriggerOpened = false;
    if (restoreFocus && prevTrigger) {
      prevTrigger.focus({ preventScroll: true });
    }
  };

  const updateReadLaterBtn = (btn: HTMLButtonElement, artId: string): void => {
    const queued = options.store.readReadLater().includes(artId);
    btn.setAttribute("aria-pressed", queued ? "true" : "false");
    btn.textContent = queued ? "In Read Later" : "Read Later";
  };

  const showPreview = async (
    trigger: HTMLElement,
    articleId: string,
    fragment: string | undefined,
    focusClose: boolean,
  ): Promise<void> => {
    const popover = getPopover();
    if (!popover) return;
    clearTimers();
    openGen += 1;
    const myGen = openGen;
    openTrigger = trigger;
    openArticleId = articleId;
    explicitTriggerOpened = focusClose;

    const isNarrow = window.matchMedia(NARROW_MEDIA).matches;
    const showCloseButton = focusClose || isNarrow;
    pointerInsidePopover = popover.matches(":hover");

    popover.innerHTML = "";
    const loadingHeader = document.createElement("div");
    loadingHeader.className = "grove-popover-header";
    const loadingTitle = document.createElement("span");
    loadingTitle.className = "grove-page-preview-kicker";
    loadingTitle.textContent = "Loading preview…";
    loadingHeader.appendChild(loadingTitle);
    let loadingCloseBtn: HTMLButtonElement | null = null;
    if (showCloseButton) {
      loadingCloseBtn = document.createElement("button");
      loadingCloseBtn.type = "button";
      loadingCloseBtn.className = "grove-icon-btn grove-page-preview-close";
      loadingCloseBtn.setAttribute("aria-label", "Close page preview");
      loadingCloseBtn.textContent = "×";
      loadingCloseBtn.addEventListener("click", (e) => {
        e.preventDefault();
        dismiss(true);
      });
      loadingHeader.appendChild(loadingCloseBtn);
    }
    popover.appendChild(loadingHeader);
    popover.hidden = false;
    positionPreviewPopover(popover, trigger);
    if (focusClose && loadingCloseBtn) {
      loadingCloseBtn.focus({ preventScroll: true });
    }

    const result = await options.loadPreview(articleId, fragment);
    if (myGen !== openGen || result.stale) {
      return;
    }
    if (
      !explicitTriggerOpened &&
      !isNarrow &&
      !pointerInsidePopover &&
      !popover.matches(":hover") &&
      !trigger.matches(":hover")
    ) {
      dismiss(false);
      return;
    }

    popover.innerHTML = "";
    const header = document.createElement("div");
    header.className = "grove-popover-header";
    const kicker = document.createElement("span");
    kicker.className = "grove-page-preview-kicker";
    kicker.textContent =
      result.ok && result.record
        ? formatReadMinutes(result.record.readSeconds) ||
          result.record.language.toUpperCase()
        : "Preview unavailable";
    header.appendChild(kicker);
    let finalClose: HTMLButtonElement | null = null;
    if (showCloseButton) {
      finalClose = document.createElement("button");
      finalClose.type = "button";
      finalClose.className = "grove-icon-btn grove-page-preview-close";
      finalClose.setAttribute("aria-label", "Close page preview");
      finalClose.textContent = "×";
      finalClose.addEventListener("click", (e) => {
        e.preventDefault();
        dismiss(true);
      });
      header.appendChild(finalClose);
    }

    const body = document.createElement("div");
    body.className = "grove-page-preview-body";

    const footer = document.createElement("div");
    footer.className = "grove-page-preview-footer";

    if (result.ok && result.record) {
      const rec = result.record;
      const titleEl = document.createElement("strong");
      titleEl.className = "grove-page-preview-title";
      titleEl.textContent = rec.title;
      body.appendChild(titleEl);

      if (fragment) {
        const matched = rec.sections.find((s) => s.fragment === fragment);
        if (matched) {
          const secEl = document.createElement("div");
          secEl.className = "grove-page-preview-section";
          secEl.textContent = `Section: ${matched.heading}`;
          body.appendChild(secEl);
        }
      }

      const excerptEl = document.createElement("p");
      excerptEl.className = "grove-page-preview-excerpt";
      excerptEl.textContent = result.sectionExcerpt ?? rec.summary;
      body.appendChild(excerptEl);

      const openLink = document.createElement("a");
      openLink.className = "grove-subtle-action grove-preview-open";
      openLink.href = fragment
        ? `${rec.route}#${encodeURIComponent(fragment)}`
        : rec.route;
      openLink.setAttribute(
        "data-grove-intent",
        fragment ? "explicit" : "ordinary",
      );
      openLink.textContent = "Open";

      const rlBtn = document.createElement("button");
      rlBtn.type = "button";
      rlBtn.className = "grove-subtle-action grove-preview-read-later";
      rlBtn.setAttribute("data-grove-preview-rl", rec.articleId);
      updateReadLaterBtn(rlBtn, rec.articleId);
      rlBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const cur = options.store.readReadLater();
        const next = cur.includes(rec.articleId)
          ? cur.filter((id) => id !== rec.articleId)
          : [...cur, rec.articleId];
        options.store.writeReadLater(next);
        updateReadLaterBtn(rlBtn, rec.articleId);
        options.onReadLaterChanged();
      });

      footer.append(openLink, rlBtn);
      popover.setAttribute("data-preview-article-id", rec.articleId);
    } else {
      popover.removeAttribute("data-preview-article-id");
      const msg = document.createElement("p");
      msg.className = "grove-page-preview-excerpt";
      msg.textContent =
        "Preview could not be loaded in this scope. Direct navigation links remain available.";
      body.appendChild(msg);
      const directHref =
        trigger.getAttribute("href") ??
        trigger
          .closest(".grove-tree-topic-row, .grove-link-preview-item")
          ?.querySelector<HTMLAnchorElement>("a[href]")
          ?.getAttribute("href");
      if (directHref && directHref !== "#out-of-scope") {
        const directLink = document.createElement("a");
        directLink.className = "grove-subtle-action grove-preview-open";
        directLink.href = directHref;
        directLink.setAttribute("data-grove-intent", "ordinary");
        directLink.textContent = "Open link";
        footer.appendChild(directLink);
      }
    }

    popover.append(header, body);
    if (footer.childNodes.length > 0) {
      popover.appendChild(footer);
    }
    positionPreviewPopover(popover, trigger);
    if (focusClose && finalClose) {
      finalClose.focus({ preventScroll: true });
    }
  };

  const scheduleHide = (): void => {
    if (explicitTriggerOpened || pointerInsidePopover) return;
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      const popover = getPopover();
      const hoveringPop = Boolean(popover && popover.matches(":hover"));
      const hoveringTrigger = Boolean(
        openTrigger && openTrigger.matches(":hover"),
      );
      if (
        !pointerInsidePopover &&
        !hoveringPop &&
        !hoveringTrigger &&
        !explicitTriggerOpened
      ) {
        dismiss(false);
      }
    }, HIDE_DELAY_MS);
  };

  const bindPopoverPointerEvents = (): void => {
    const popover = getPopover();
    if (!popover || popover.dataset["grovePreviewBound"] === "1") return;
    popover.dataset["grovePreviewBound"] = "1";
    popover.addEventListener("pointerenter", () => {
      pointerInsidePopover = true;
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
    });
    popover.addEventListener("pointerleave", () => {
      pointerInsidePopover = false;
      scheduleHide();
    });
  };

  bindPopoverPointerEvents();

  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest(`#${POPOVER_ID}`)) {
      pointerInsidePopover = true;
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
      return;
    }
    const anchor = target.closest<HTMLElement>("a[data-grove-preview-target]");
    if (!anchor) return;
    const info = getPreviewTarget(anchor);
    if (!info) return;
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (openTrigger === anchor && !getPopover()?.hidden) return;
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(() => {
      bindPopoverPointerEvents();
      void showPreview(anchor, info.articleId, info.fragment, false);
    }, HOVER_DELAY_MS);
  });

  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || explicitTriggerOpened) return;
    const popover = getPopover();
    if (!popover || popover.hidden || !openTrigger) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (popover.contains(target)) {
      pointerInsidePopover = true;
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
      return;
    }
    pointerInsidePopover = false;
    if (openTrigger.contains(target)) {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
      return;
    }
    if (target.closest("a[data-grove-preview-target]")) {
      return;
    }
    if (hideTimer === null) {
      scheduleHide();
    }
  });

  document.addEventListener("pointerout", (event) => {
    if (event.pointerType === "touch") return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const anchor = target.closest<HTMLElement>("a[data-grove-preview-target]");
    if (!anchor) return;
    const related = event.relatedTarget as Node | null;
    if (related && anchor.contains(related)) return;
    if (related && getPopover()?.contains(related)) return;
    if (hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (openTrigger === anchor) {
      pointerInsidePopover = false;
      scheduleHide();
    }
  });

  document.addEventListener("mouseleave", () => {
    if (!explicitTriggerOpened && openTrigger && !getPopover()?.hidden) {
      pointerInsidePopover = false;
      scheduleHide();
    }
  });

  window.addEventListener("blur", () => {
    if (!explicitTriggerOpened && openTrigger && !getPopover()?.hidden) {
      dismiss(false);
    }
  });

  document.addEventListener(
    "scroll",
    (event) => {
      if (explicitTriggerOpened || !openTrigger) return;
      const popover = getPopover();
      if (!popover || popover.hidden) return;
      const target = event.target as Node | null;
      if (target && popover.contains(target)) return;
      dismiss(false);
    },
    true,
  );

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const btn = target.closest<HTMLElement>("button[data-grove-preview-btn]");
    if (btn) {
      const info = getPreviewTarget(btn);
      if (!info) return;
      event.preventDefault();
      event.stopPropagation();
      bindPopoverPointerEvents();
      if (openTrigger === btn && !getPopover()?.hidden) {
        dismiss(true);
      } else {
        void showPreview(btn, info.articleId, info.fragment, true);
      }
      return;
    }

    const popover = getPopover();
    if (
      popover &&
      !popover.hidden &&
      !popover.contains(target) &&
      (!openTrigger || !openTrigger.contains(target))
    ) {
      dismiss(false);
    }
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      const popover = getPopover();
      if (popover && !popover.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss(true);
      }
    },
    true,
  );

  window.addEventListener("resize", () => {
    const popover = getPopover();
    if (popover && !popover.hidden && openTrigger) {
      positionPreviewPopover(popover, openTrigger);
    }
  });

  return {
    dismiss,
    isOpen: () => {
      const p = getPopover();
      return Boolean(p && !p.hidden);
    },
    syncReadLaterState: () => {
      if (!openArticleId) return;
      const btn = getPopover()?.querySelector<HTMLButtonElement>(
        "[data-grove-preview-rl]",
      );
      if (btn) updateReadLaterBtn(btn, openArticleId);
    },
  };
}
