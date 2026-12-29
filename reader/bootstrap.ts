/**
 * Generates the synchronous inline `<head>` bootstrap script that runs before
 * first paint (ADR 0003). Prevents light/dark or layout flashes and records
 * session-only fallback if browser storage is restricted.
 */
export function buildHeadBootstrapScript(): string {
  return `(function(){
  try { history.scrollRestoration = "manual"; } catch (_e) {}
  var root = document.documentElement;
  var lib = root.getAttribute("data-grove-library-id") || "default";
  var scope = root.getAttribute("data-grove-scope-id") || "full";
  var mode = root.getAttribute("data-grove-store-mode") || "static";
  var prefix = "grove:" + mode + ":" + lib + ":" + scope + ":";
  var storageOk = true;
  try {
    var probeKey = prefix + "__probe__";
    window.localStorage.setItem(probeKey, "1");
    window.localStorage.removeItem(probeKey);
  } catch (_err) {
    storageOk = false;
  }
  window.addEventListener("popstate", function(ev) {
    if (typeof window.__groveHandlePopState === "function" && window.__groveHandlePopState(ev) === true) {
      ev.stopImmediatePropagation();
    }
  });
  root.setAttribute("data-storage-fallback", storageOk ? "none" : "session");
  if (!storageOk) {
    if (!root.getAttribute("data-theme")) root.setAttribute("data-theme", "light");
    return;
  }
  try {
    var raw = window.localStorage.getItem(prefix + "prefs");
    if (raw) {
      var prefs = JSON.parse(raw);
      if (prefs && (prefs.theme === "dark" || prefs.theme === "light")) {
        root.setAttribute("data-theme", prefs.theme);
      }
      if (prefs && prefs.sidebarCollapsed === true) {
        root.classList.add("grove-sidebar-collapsed");
      }
      if (prefs && typeof prefs.readingSizePx === "number" && isFinite(prefs.readingSizePx)) {
        root.style.setProperty("--grove-reading-size", prefs.readingSizePx + "px");
      }
      if (prefs && typeof prefs.readingLeading === "number" && isFinite(prefs.readingLeading)) {
        root.style.setProperty("--grove-reading-leading", String(prefs.readingLeading));
      }
      if (prefs && typeof prefs.readingWidthPx === "number" && isFinite(prefs.readingWidthPx)) {
        root.style.setProperty("--grove-reading-width", prefs.readingWidthPx + "px");
      }
    }
  } catch (_parseErr) {}
  if (!root.getAttribute("data-theme")) {
    root.setAttribute("data-theme", "light");
  }
})();`;
}
