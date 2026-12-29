export interface PersonalReaderAssets {
  readonly scriptJs: string;
  readonly styleCss: string;
}

export type PersonalNotesRouteView =
  "active" | "highlights" | "updates" | "withdrawn" | "archive";

const NOTES_VIEW_META: Readonly<
  Record<
    PersonalNotesRouteView,
    {
      readonly tabLabel: string;
      readonly title: string;
      readonly subPath: string;
    }
  >
> = {
  active: { tabLabel: "Active", title: "Notes", subPath: "/notes/" },
  highlights: {
    tabLabel: "Highlights",
    title: "Highlights",
    subPath: "/notes/highlights/",
  },
  updates: {
    tabLabel: "My Updates",
    title: "My Updates",
    subPath: "/notes/updates/",
  },
  withdrawn: {
    tabLabel: "Withdrawn",
    title: "Withdrawn",
    subPath: "/notes/withdrawn/",
  },
  archive: {
    tabLabel: "Note Archive",
    title: "Note Archive",
    subPath: "/notes/archive/",
  },
};

const NOTES_TAB_ORDER: readonly PersonalNotesRouteView[] = [
  "active",
  "highlights",
  "updates",
  "withdrawn",
  "archive",
];

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Resolves a request pathname to one of the five Personal-Mode-only Notes views.
 * Returns `"redirect-slash"` when a trailing slash is missing so relative URLs
 * and Astro ClientRouter route keys stay canonical.
 */
export function resolveNotesRouteView(
  pathname: string,
  basePath = "",
): PersonalNotesRouteView | "redirect-slash" | null {
  const normBase = basePath.replace(/\/+$/, "");
  let rel = pathname;
  if (normBase) {
    if (!pathname.startsWith(`${normBase}/`) && pathname !== normBase) {
      return null;
    }
    rel = pathname.slice(normBase.length);
  }
  switch (rel) {
    case "/notes":
      return "redirect-slash";
    case "/notes/":
      return "active";
    case "/notes/highlights":
      return "redirect-slash";
    case "/notes/highlights/":
      return "highlights";
    case "/notes/updates":
      return "redirect-slash";
    case "/notes/updates/":
      return "updates";
    case "/notes/withdrawn":
      return "redirect-slash";
    case "/notes/withdrawn/":
      return "withdrawn";
    case "/notes/archive":
      return "redirect-slash";
    case "/notes/archive/":
      return "archive";
    default:
      return null;
  }
}

/**
 * Enhances pure static HTML in memory for Personal Mode without modifying any
 * files on disk in `staticDir` (preserving `verifyStaticOutputHygiene` on the
 * built static site).
 */
export function enhanceHtmlForPersonalMode(
  html: string,
  basePath = "",
): string {
  const normBase = basePath.replace(/\/+$/, "");
  let out = html;

  // 1. Mark store mode before `<head>` bootstrap executes so theme/layout prefs partition cleanly.
  if (!out.includes("data-grove-store-mode=")) {
    out = out.replace(/<html\b/, '<html data-grove-store-mode="personal"');
  }

  // 2. Inject Personal Mode CSS right before </head>.
  const cssHref = `${normBase}/_grove/personal/personal-reader.css`;
  if (!out.includes(cssHref)) {
    out = out.replace(
      /<\/head>/i,
      `<link rel="stylesheet" href="${cssHref}" /></head>`,
    );
  }

  // 3. Inject Notes sidebar entry right after Recent nav link.
  if (!out.includes('id="grove-nav-notes"')) {
    const notesNav = `<a href="${normBase}/notes/" id="grove-nav-notes" class="grove-nav-item" data-grove-intent="ordinary"><svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v12H9l-4 4V4z"/></svg><span>Notes</span></a>`;
    out = out.replace(
      /(<a\b[^>]*href="[^"]*\/recent\/"[^>]*>[\s\S]*?<\/a>)/i,
      `$1${notesNav}`,
    );
  }

  // 4. Inject article Add note trigger + active note count badge right after #grove-focus-toggle.
  if (!out.includes('id="grove-add-note-btn"')) {
    const addNoteBtn = `<button type="button" id="grove-add-note-btn" class="grove-icon-btn grove-note-header-btn" aria-label="Add article note" title="Add article note"><svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v12H9l-4 4V4zM12 7v6m-3-3h6"/></svg><span id="grove-article-note-count" class="grove-note-count-badge" hidden></span></button>`;
    out = out.replace(
      /(<button\b[^>]*id="grove-focus-toggle"[^>]*>[\s\S]*?<\/button>)/i,
      `$1${addNoteBtn}`,
    );
  }

  // 5. Update shortcuts modal copy to reflect active Personal Mode controls (RT-10).
  out = out.replace(
    "Static reading mode · browser-local controls only",
    "Personal reading mode · local annotation service active",
  );
  if (!out.includes("grove-shortcut-personal-row")) {
    const personalRows = [
      '<tr class="grove-shortcut-personal-row"><td><kbd>Alt+N</kbd></td><td>Add note on selected text</td></tr>',
      '<tr class="grove-shortcut-personal-row"><td>Click / <kbd>Enter</kbd> on mark</td><td>Inspect note or switch overlapping highlights</td></tr>',
      '<tr class="grove-shortcut-personal-row"><td><kbd>Esc</kbd></td><td>Dismiss note popover or editor (keeps device draft)</td></tr>',
    ].join("");
    out = out.replace(
      /(<div\b[^>]*id="grove-shortcuts-modal"[\s\S]*?<\/tbody>)/i,
      (match) => match.replace(/<\/tbody>/i, `${personalRows}</tbody>`),
    );
  }

  // 6. Inject Personal Mode JS module right before </body>.
  const jsSrc = `${normBase}/_grove/personal/personal-reader.js`;
  if (!out.includes(jsSrc)) {
    out = out.replace(
      /<\/body>/i,
      `<script type="module" src="${jsSrc}"></script></body>`,
    );
  }

  return out;
}

function extractLibraryName(templateHtml: string): string {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(templateHtml);
  if (titleMatch && titleMatch[1]) {
    const parts = titleMatch[1].split("·");
    const last = parts.at(-1)?.trim();
    if (last) return last;
  }
  return "Library";
}

function extractScriptById(html: string, id: string): string {
  const re = new RegExp(
    `<script\\b[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?<\\/script>`,
    "i",
  );
  const match = re.exec(html);
  return match ? match[0] : "";
}

/**
 * Composes one of the five Personal-Mode-only Notes workspace routes in memory
 * using the built `favorites/index.html` shell template so header, sidebar,
 * modals, search facets, and catalogs remain 100% identical to static routes.
 */
export function composePersonalNotesPageHtml(
  templateHtml: string,
  view: PersonalNotesRouteView,
  basePath = "",
): string {
  const normBase = basePath.replace(/\/+$/, "");
  const meta = NOTES_VIEW_META[view];
  const libraryName = escapeHtml(extractLibraryName(templateHtml));
  const listCatalogScript = extractScriptById(
    templateHtml,
    "grove-list-catalog",
  );
  const retiredCatalogScript = extractScriptById(
    templateHtml,
    "grove-retired-catalog",
  );

  let out = templateHtml;

  // Update <title>.
  out = out.replace(
    /<title[^>]*>[\s\S]*?<\/title>/i,
    `<title>${escapeHtml(meta.title)} · ${libraryName}</title>`,
  );

  // Update breadcrumbs inside #grove-breadcrumbs.
  const crumbsHtml =
    view === "active"
      ? `<span class="grove-breadcrumb-sep" aria-hidden="true">›</span><span class="grove-breadcrumb-current">Notes</span>`
      : `<span class="grove-breadcrumb-sep" aria-hidden="true">›</span><a href="${normBase}/notes/" class="grove-breadcrumb-link" data-grove-intent="ordinary">Notes</a><span class="grove-breadcrumb-sep" aria-hidden="true">›</span><span class="grove-breadcrumb-current">${escapeHtml(meta.title)}</span>`;
  out = out.replace(
    /(<nav\b[^>]*id="grove-breadcrumbs"[^>]*>)[\s\S]*?(<\/nav>)/i,
    `$1${crumbsHtml}$2`,
  );

  // Ensure #grove-article-actions is hidden on Notes list views.
  out = out.replace(
    /<span\b([^>]*\bid="grove-article-actions"[^>]*)>/i,
    (full, attrs: string) =>
      /\bhidden\b/i.test(attrs) ? full : `<span${attrs} hidden>`,
  );

  // Update #grove-main route attributes.
  out = out.replace(
    /<main\b([^>]*\bid="grove-main"[^>]*)>/i,
    (_full, attrs: string) => {
      const cleaned = attrs
        .replace(/\s+data-grove-route-kind="[^"]*"/gi, "")
        .replace(/\s+data-grove-list-kind="[^"]*"/gi, "")
        .replace(/\s+data-grove-article-id="[^"]*"/gi, "")
        .replace(/\s+data-grove-content-version="[^"]*"/gi, "")
        .replace(/\s+data-grove-group-id="[^"]*"/gi, "")
        .replace(/\s+data-grove-notes-view="[^"]*"/gi, "");
      return `<main${cleaned} data-grove-route-kind="notes" data-grove-notes-view="${view}">`;
    },
  );

  const tabsHtml = NOTES_TAB_ORDER.map((tabView) => {
    const info = NOTES_VIEW_META[tabView];
    const isCurrent = tabView === view;
    return `<a href="${normBase}${info.subPath}" class="grove-notes-tab${isCurrent ? " is-active" : ""}" data-grove-intent="ordinary" data-grove-notes-tab="${tabView}"${isCurrent ? ' aria-current="page"' : ""}>${escapeHtml(info.tabLabel)}</a>`;
  }).join("");

  const workspaceHtml = `<div class="grove-notes-page" data-grove-notes-view="${view}">
<h1 class="grove-page-title"><span class="grove-page-title-group"><svg class="grove-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v12H9l-4 4V4z"/></svg><span>${escapeHtml(meta.title)}</span></span></h1>
<nav class="grove-notes-tabs" aria-label="Notes views">${tabsHtml}</nav>
<div id="grove-notes-filters" class="grove-notes-filters" role="region" aria-label="Note filters"></div>
<div id="grove-notes-status" class="grove-notes-status" role="status" aria-live="polite">Loading notes…</div>
<div id="grove-notes-list" class="grove-notes-list"></div>
<div id="grove-notes-pager" class="grove-notes-pager" hidden></div>
</div>${listCatalogScript}${retiredCatalogScript}`;

  // Preserve #grove-storage-banner and #grove-notice-banner, replacing everything after #grove-notice-banner inside <main>.
  out = out.replace(
    /(<div\b[^>]*id="grove-notice-banner"[^>]*>[\s\S]*?<\/div>)[\s\S]*?(<\/main>)/i,
    `$1${workspaceHtml}$2`,
  );

  return enhanceHtmlForPersonalMode(out, normBase);
}
