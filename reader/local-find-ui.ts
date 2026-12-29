import {
  createLocalFindController,
  type LocalFindController,
  type LocalFindState,
} from "../search/browser.js";

export interface LocalFindUiController {
  isOpen(): boolean;
  open(trigger?: HTMLElement | null): void;
  close(): void;
  clearOnNavigate(): void;
}

/**
 * Wires the non-shifting floating Find-in-article bar (`#grove-find-bar`).
 * Preserves native browser Cmd/Ctrl+F, guards IME composition, wraps Prev/Next,
 * expands collapsed `<details>`, and restores exact disclosure/scroll/focus on close
 * without writing reading progress or history.
 */
export function bindLocalFindUi(options: {
  readonly runProgrammaticScroll: (fn: () => void) => void;
}): LocalFindUiController {
  let isComposing = false;

  const syncUi = (state: LocalFindState): void => {
    const bar = document.getElementById("grove-find-bar");
    const trigger = document.getElementById("grove-find-trigger");
    const countEl = document.getElementById("grove-find-count");
    if (bar) bar.hidden = !state.open;
    if (trigger) {
      trigger.setAttribute("aria-expanded", state.open ? "true" : "false");
    }
    if (countEl) {
      if (state.total === 0) {
        countEl.textContent = "0 / 0";
      } else {
        countEl.textContent = `${String(state.currentIndex + 1)} / ${String(state.total)}`;
      }
    }
  };

  const controller: LocalFindController = createLocalFindController({
    headerClearancePx: 24,
    runProgrammaticScroll: options.runProgrammaticScroll,
    onStateChange: syncUi,
  });

  const open = (trigger?: HTMLElement | null): void => {
    const article = document.querySelector("article.grove-article");
    if (!article || article.classList.contains("grove-retired-notice")) return;
    controller.open(
      trigger ??
        (document.getElementById("grove-find-trigger") as HTMLElement | null),
    );
    const input = document.getElementById(
      "grove-find-input",
    ) as HTMLInputElement | null;
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  };

  const close = (): void => {
    isComposing = false;
    const input = document.getElementById(
      "grove-find-input",
    ) as HTMLInputElement | null;
    if (input) input.value = "";
    controller.close();
  };

  const clearOnNavigate = (): void => {
    isComposing = false;
    const input = document.getElementById(
      "grove-find-input",
    ) as HTMLInputElement | null;
    if (input) input.value = "";
    controller.clearOnNavigate();
  };

  document.addEventListener("input", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || target.id !== "grove-find-input") return;
    if (isComposing || (event as InputEvent).isComposing) return;
    controller.search((target as HTMLInputElement).value);
  });

  document.addEventListener("compositionstart", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === "grove-find-input") {
      isComposing = true;
    }
  });

  document.addEventListener("compositionend", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === "grove-find-input") {
      isComposing = false;
      controller.search((target as HTMLInputElement).value);
    }
  });

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const btn = target.closest<HTMLElement>("button");
    if (!btn) return;
    if (btn.id === "grove-find-trigger") {
      if (controller.getState().open) close();
      else open(btn);
      return;
    }
    if (btn.id === "grove-find-next") {
      controller.next();
      return;
    }
    if (btn.id === "grove-find-prev") {
      controller.prev();
      return;
    }
    if (btn.id === "grove-find-close") {
      close();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!controller.getState().open) return;
    if (event.isComposing || isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement | null;
    if (target?.id === "grove-find-input" && event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) controller.prev();
      else controller.next();
    }
  });

  return {
    isOpen: () => controller.getState().open,
    open,
    close,
    clearOnNavigate,
  };
}
