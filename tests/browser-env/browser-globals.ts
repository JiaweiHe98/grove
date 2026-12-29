// Browser-only type probe compiled exclusively with tsconfig.browser.json (types: []).
export interface BrowserViewportSnapshot {
  readonly href: string;
  readonly scrollTop: number;
  readonly width: number;
  readonly height: number;
}

export function readViewportSnapshot(
  win: Window,
  doc: Document,
): BrowserViewportSnapshot {
  const url = new URL(win.location.href);
  const viewport = doc.getElementById("viewport");
  return {
    href: url.pathname + url.hash,
    scrollTop: viewport ? viewport.scrollTop : win.scrollY,
    width: win.innerWidth,
    height: win.innerHeight,
  };
}
