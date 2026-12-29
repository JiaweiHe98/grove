export interface ImageViewerController {
  readonly enhanceFigures: () => void;
  readonly isOpen: () => boolean;
  readonly close: (restoreFocus?: boolean) => void;
}

const VIEWER_ID = "grove-image-viewer";
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

/**
 * Enhances article figures and inline Mermaid SVGs with click and keyboard
 * zoom/fullscreen viewing (V02) without displacing the reading body or losing
 * focus when dismissed.
 */
export function bindImageViewerUi(): ImageViewerController {
  let activeTrigger: HTMLElement | null = null;
  let zoom = 1;

  const getViewer = (): HTMLElement | null =>
    document.getElementById(VIEWER_ID);

  const updateZoomLabel = (): void => {
    const label = document.getElementById("grove-image-zoom-level");
    if (label) label.textContent = `${String(Math.round(zoom * 100))}%`;
    const stage = document.getElementById("grove-image-viewer-stage");
    const media = stage?.firstElementChild as HTMLElement | null;
    if (media) {
      media.style.transform = `scale(${String(zoom)})`;
      media.style.transformOrigin = "top center";
    }
  };

  const close = (restoreFocus = true): void => {
    const viewer = getViewer();
    if (!viewer || viewer.hidden) return;
    if (document.fullscreenElement === viewer) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
    viewer.hidden = true;
    const stage = document.getElementById("grove-image-viewer-stage");
    if (stage) stage.innerHTML = "";
    const trigger = activeTrigger;
    activeTrigger = null;
    zoom = 1;
    if (restoreFocus && trigger) {
      trigger.focus({ preventScroll: true });
    }
  };

  const openForMedia = (mediaEl: HTMLElement): void => {
    const viewer = getViewer();
    const stage = document.getElementById("grove-image-viewer-stage");
    const captionEl = document.getElementById("grove-image-viewer-caption");
    if (!viewer || !stage) return;

    stage.innerHTML = "";
    zoom = 1;

    const figure = mediaEl.closest("figure");
    const captionText =
      figure?.querySelector("figcaption")?.textContent?.trim() ??
      mediaEl.getAttribute("alt") ??
      mediaEl.getAttribute("aria-label") ??
      "";

    if (mediaEl.tagName.toLowerCase() === "img") {
      const img = document.createElement("img");
      img.src = (mediaEl as HTMLImageElement).src;
      img.alt = (mediaEl as HTMLImageElement).alt || captionText;
      img.className = "grove-image-viewer-media";
      stage.appendChild(img);
    } else if (mediaEl.tagName.toLowerCase() === "svg") {
      const clone = mediaEl.cloneNode(true) as SVGElement;
      clone.classList.add("grove-image-viewer-media");
      clone.removeAttribute("tabindex");
      clone.removeAttribute("role");
      stage.appendChild(clone);
    } else {
      return;
    }

    if (captionEl) {
      if (captionText) {
        captionEl.textContent = captionText;
        captionEl.hidden = false;
      } else {
        captionEl.textContent = "";
        captionEl.hidden = true;
      }
    }

    activeTrigger = mediaEl;
    viewer.hidden = false;
    updateZoomLabel();
    document.getElementById("grove-image-close")?.focus({
      preventScroll: true,
    });
  };

  const enhanceFigures = (): void => {
    const body = document.getElementById("grove-article-body");
    if (!body) return;
    body
      .querySelectorAll<HTMLElement>(
        "figure.grove-figure img, figure.grove-mermaid-figure .grove-mermaid-stage svg",
      )
      .forEach((el) => {
        if (el.getAttribute("data-grove-zoomable") === "1") return;
        el.setAttribute("data-grove-zoomable", "1");
        el.setAttribute("tabindex", "0");
        el.setAttribute("role", "button");
        const label =
          el.getAttribute("alt") ||
          el.getAttribute("aria-label") ||
          el
            .closest("figure")
            ?.querySelector("figcaption")
            ?.textContent?.trim() ||
          "figure";
        el.setAttribute("aria-label", `Zoom ${label}`);
      });
  };

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (target.id === "grove-image-close") {
      close(true);
      return;
    }
    if (target.id === "grove-image-zoom-in") {
      zoom = Math.min(MAX_ZOOM, zoom + ZOOM_STEP);
      updateZoomLabel();
      return;
    }
    if (target.id === "grove-image-zoom-out") {
      zoom = Math.max(MIN_ZOOM, zoom - ZOOM_STEP);
      updateZoomLabel();
      return;
    }
    if (target.id === "grove-image-zoom-reset") {
      zoom = 1;
      updateZoomLabel();
      return;
    }
    if (target.id === "grove-image-fullscreen") {
      const viewer = getViewer();
      if (!viewer) return;
      if (document.fullscreenElement === viewer) {
        void document.exitFullscreen?.().catch(() => undefined);
      } else {
        void viewer.requestFullscreen?.().catch(() => undefined);
      }
      return;
    }
    if (target.id === VIEWER_ID) {
      close(true);
      return;
    }

    const media = target.closest<HTMLElement>("[data-grove-zoomable='1']");
    if (media) {
      event.preventDefault();
      openForMedia(media);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      const viewer = getViewer();
      if (viewer && !viewer.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(true);
        return;
      }
    }
    if (event.key === "Enter" || event.key === " ") {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.getAttribute("data-grove-zoomable") === "1"
      ) {
        event.preventDefault();
        openForMedia(active);
      }
    }
  });

  return {
    enhanceFigures,
    isOpen: () => {
      const v = getViewer();
      return Boolean(v && !v.hidden);
    },
    close,
  };
}
