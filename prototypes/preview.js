const $ = (s) => document.querySelector(s);
const main = $("main"),
  side = $("aside"),
  modal = $("dialog"),
  body = document.body;
const viewport = $("#viewport");
const paths = {
  Later: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2",
  collapse: "M6 3l6 6 6-6M6 21l6-6 6 6",
  locate: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 8v8m-4-4h8",
  eye: "M2 12q10-16 20 0-10 16-20 0M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  pencil: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
  idea: "M9 18c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4",
  discussion: "M3 4h14v11H8l-5 4zM17 8h4v13l-5-3h-5",
  plus: "M4 12h16M12 4v16",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  Highlights: "M4 16 16 4l5 5L9 21zM3 21h6M12 8l5 5",
  Archive: "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  Updates: "M3 4h18v13H9l-6 4zM7 10l3 3 6-6",
  Withdrawn: "M4 12h16M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",

  chevron: "M6 9l6 6 6-6",
  check: "M5 12l4 4L19 6",
  comment:
    "M21 13a5 5 0 0 1-5 5H9l-5 3v-5a5 5 0 0 1-1-3V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5zM8 9h8m-8 4h5",
  question:
    "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1-2 2.5M12 17h.01",
  bookmark: "M5 4q0-1 1-1h12q1 0 1 1v17l-7-5-7 5z",
  clock: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2",
  outline: "M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5",
  related:
    "M9 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M15 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2",
  Added: "M5 3h10l4 4v5M5 3v18h7M15 3v5h4m-5 10h8m-4-4v8",
  Categories: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",

  Search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  Library: "M4 4v16M8 4v16M12 6v14M16 4l5 15",
  Favorites:
    "M12 3l2.9 6 6.6 1-4.8 4.6 1.2 6.5-5.9-3-5.9 3 1.2-6.5L2.5 10 9 9z",
  Recent: "M3 12a9 9 0 1 0 9-9 9 9 0 0 0-8 5M3 3v6h6M12 7v5l3 2",
  Notes: "M4 4h16v11l-5 5H4zM15 20v-5h5M8 9h8M8 13h3",
  Nature: "M20 3C17 6 4 3 5 14c1 8 17 7 15-11zM3 21L15 10",
  Philosophy: "M4 20h16M6 17v-7m6 7v-7m6 7v-7M2 7l10-4 10 4z",
  "Art & Design":
    "M12 3a9 9 0 1 0 0 18c4 0-2-6 4-6 8 0 5-12-4-12M7 12h.5M9 8h.5M14 7h.5M17 10h.5",
  Technology:
    "M6 6h12v12H6zM10 10h4v4h-4zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3",
  History:
    "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  Literature: "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
  Random:
    "M3 6h3c6 0 6 12 12 12h3m-3-3 3 3-3 3M3 18h3q2 0 4-3m4-7q2-2 4-2h3m-3-3 3 3-3 3",
  Overview: "M4 20V11h3v9zM11 20V4h3v16zM18 20v-6h3v6z",
  toggle: "M3 4h18v16H3zM9 4v16",
  moon: "M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z",
  sun: "M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  next: "M10 6l6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  doc: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h5",
  focus: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  close: "M5 5l14 14M5 19L19 5",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[k]}"/></svg>`;
const btn = (cmd, label, html, cls = "") =>
  `<button data-do="${cmd}" title="${label}" aria-label="${label}" class="${cls}">${html}</button>`;
const link = (hash, label, cls = "") =>
  `<a href="#${hash}" class="${cls}">${label}</a>`;
initSelectionTools();
const title = (i) => articles[i][1];
const ids = articles.map((_, i) => i);
const cat = (i) => categories[articles[i][0]];
const list = (items, dated = false) =>
  items
    .map((i, j) =>
      link(
        "a" + i,
        icon("doc") +
          title(i) +
          "<small>" +
          (dated ? dates[j] : cat(i)) +
          "</small>",
        "row",
      ),
    )
    .join("") || "<p>No articles yet.</p>";
const sectionIcons = {
  "Continue reading": "Literature",
  "Recently added": "Added",
  "Recently updated": "Recent",
  Categories: "Categories",
  "Further reading": "Literature",
  "Farthest position": "Overview",
};
const heading = (label, target) =>
  `<h2><span class="withIcon">${icon(sectionIcons[label])}${label}</span>${target ? link(target, "View all " + icon("arrow")) : ""}</h2>`;
let recent = [1, 2, 5],
  favorites = new Set([2, 4]),
  expanded = new Set();
const positions = { 1: 0.38, 2: 0.64 },
  farthest = { ...positions };
let page,
  id,
  reading,
  dark = false,
  focus = false;
const narrow = () => innerWidth <= 760;
function navigation() {
  const y = side.scrollTop;
  side.innerHTML =
    link(
      "Library",
      '<svg class="logo" viewBox="0 0 32 32"><path d="M1 26 9 9l8 17zM10 26 20 3l11 23z"/><path d="M9 12l7 14" stroke="var(--side)" stroke-width="2"/></svg>Grove',
      "brand",
    ) +
    btn(
      "Search",
      "Search",
      icon("Search") + "Search<kbd>⌘ K</kbd>",
      "nav search",
    ) +
    ["Library", "Favorites", "Recent", "Notes"]
      .map((k) =>
        link(
          k,
          icon(k) + k,
          "nav " +
            (page === k || (k === "Notes" && notePages.includes(page))
              ? "active"
              : ""),
        ),
      )
      .join("") +
    treeActions() +
    "<section>" +
    categories
      .map(
        (c, j) =>
          `<div class="branch ${expanded.has(j) ? "open" : ""}">${link("c" + j, icon(c) + c, "nav " + (page === "c" + j || (reading && cat(id) === c) ? "active" : ""))}${btn("expand" + j, "Toggle " + c, icon("next"))}</div>` +
          (expanded.has(j)
            ? ids
                .filter((i) => cat(i) === c)
                .map((i) =>
                  previewable(
                    i,
                    "sub " + (id === i && reading ? "current" : ""),
                  ),
                )
                .join("")
            : ""),
      )
      .join("") +
    "</section><footer>" +
    btn("Random", "Random article", icon("Random") + "Random article", "nav") +
    link("Overview", icon("Overview") + "Overview", "nav") +
    "</footer>";
  side.scrollTop = y;
}
function toolbar() {
  $("header").innerHTML =
    btn("toggle", "Toggle sidebar", icon("toggle")) +
    link("Library", "Library") +
    (page === "Library"
      ? ""
      : icon("next") +
        (reading
          ? link("c" + articles[id][0], cat(id))
          : "<span>" + nameOfPage() + "</span>")) +
    (reading ? '<div><small id="remaining"></small></div>' : "<div></div>") +
    (reading
      ? btn(
          "star",
          favorites.has(id) ? "Remove favorite" : "Add favorite",
          icon("Favorites"),
          favorites.has(id) ? "star" : "",
        ) +
        btn("note", "Add note", icon("Notes")) +
        btn("settings", "Reading settings", "Aa") +
        btn("focus", "Focus mode", icon("focus"), focus ? "current" : "") +
        btn("tools", "Article tools", icon("more"))
      : "") +
    (!reading ? btn("help", "Keyboard shortcuts", icon("question")) : "") +
    btn("theme", "Change theme", icon(dark ? "sun" : "moon"));
}
function home() {
  return (
    `<h1 class="withIcon">${icon("Library")}Library${link("Later", icon("clock") + "Read Later", "readLater")}</h1>` +
    link(
      "a0",
      `<canvas data-art="forest"></canvas><div><b>${icon("Nature")} Featured article</b><strong>${title(0)}</strong><span>Read article ${icon("arrow")}</span></div>`,
      "hero",
    ) +
    heading("Continue reading", "Continue") +
    '<div class="pair">' +
    Object.keys(positions)
      .sort((a, b) => recent.indexOf(+a) - recent.indexOf(+b))
      .slice(0, 2)
      .map((i) =>
        link(
          "a" + i + "/resume",
          `<canvas data-art="${i == 2 ? "sand" : i == 1 ? "lake" : "forest"}"></canvas><div><small>${cat(i)}</small><strong>${title(i)}</strong><div class="progress" title="Farthest position"><i style="--p:${farthest[i] * 100}%"></i>Farthest position · ${Math.round(farthest[i] * 100)}%</div></div>`,
          "card",
        ),
      )
      .join("") +
    "</div>" +
    '<div class="pair feeds">' +
    [
      ["Recently added", additions, "Added"],
      ["Recently updated", updates, "Updated"],
    ]
      .map(
        ([label, items, target]) =>
          "<section>" +
          heading(label, target) +
          list(items, true) +
          "</section>",
      )
      .join("") +
    "</div>" +
    heading("Categories") +
    '<div class="pair">' +
    categories
      .map((c, i) =>
        link(
          "c" + i,
          icon(c) + c + "<small>" + icon("next") + "</small>",
          "row",
        ),
      )
      .join("") +
    "</div>"
  );
}
function blocks(i) {
  return articles[i]
    .map((text, j) => ({
      text,
      j,
      tag:
        j === 1
          ? "h1"
          : (sectionStarts.get(i)?.has(j) ??
              (j >= 4 && (i === 0 ? (j - 4) % 3 === 0 : j % 2 === 0)))
            ? "h2"
            : "p",
    }))
    .filter((b) => b.j === 1 || b.j >= 3);
}
function article() {
  const content = blocks(id);
  const lang = { Chinese: "zh-Hans", French: "fr", English: "en" }[
    language(id)
  ];
  const minutes = readingMinutes(id);
  const related = ids
    .filter((i) => i !== id)
    .sort((a, b) => Number(cat(b) === cat(id)) - Number(cat(a) === cat(id)))
    .slice(0, 3);
  const suggestions = related.map((i) => previewable(i)).join("");
  return `<div class="reader"><article><b class="withIcon">${icon(cat(id))}${cat(id)} &nbsp; / &nbsp; ${articles[id][2]}</b><h1 lang="${lang}">${title(id).replaceAll("，", "，<wbr>")}</h1><small class="meta"><span>${icon("clock")}<span id="readingTime">${minutes} min read</span></span><span>${icon("History")}${language(id)}</span>${btn("history", "Article history", icon("Recent") + "History")}</small>
 <details><summary>Related Topics · ${title(related[0])}</summary>${suggestions}</details>
 ${id === 0 ? btn("zoom", "Enlarge landscape", '<canvas data-art="forest"></canvas>', "cover") : ""}
 ${content
   .slice(1)
   .map(
     ({ tag, text, j }) =>
       `<${tag} lang="${lang}" id="b${j}">${markedText(j, text)}${tag === "h2" ? sectionControl(j) : ""}</${tag}>`,
   )
   .join("")}
 ${articleExample()}${heading("Further reading")}${related.map((i) => previewable(i, "row")).join("")}
 </article><nav><h4 class="withIcon">${icon("related")}Related Topics</h4>${suggestions}<h4 class="withIcon">${icon("outline")}On this page</h4>${content
   .filter((b) => b.tag === "h2")
   .map((b) => link("a" + id + "/b" + b.j, b.text))
   .join(
     "",
   )}${id === 9 ? "<h4>Backlinks</h4>" + previewable(3) : ""}</nav></div>`;
}
const nameOfPage = () =>
  ({
    Later: "Read Later",
    Updates: "My Updates",
    Archive: "Note Archive",
    Continue: "Continue reading",
    Added: "Recently added",
    Updated: "Recently updated",
    Overview: "Library Overview",
  })[page] ||
  categories[id] ||
  page;
function indexPage() {
  const symbol =
    categories[id] ||
    { Continue: "Literature", Updated: "Recent" }[page] ||
    page;
  let html = '<h1 class="withIcon">' + icon(symbol) + nameOfPage() + "</h1>";
  if (page === "Later") return html + readLaterView();
  if (page === "Continue")
    return (
      html +
      recent
        .filter((i) => i in positions)
        .map((i) =>
          link(
            "a" + i + "/resume",
            icon("doc") +
              title(i) +
              "<small>Resume " +
              icon("arrow") +
              "</small>",
            "row",
          ),
        )
        .join("")
    );
  if (notePages.includes(page)) return html + notesView();
  if (page === "Overview")
    return (
      html +
      `<p>${ids.length - 1} topics · ${ids.length - 1} versions across ${categories.length} categories · Home feature excluded</p>` +
      categories
        .map((c, j) =>
          link(
            "c" + j,
            icon(c) +
              c +
              "<small>" +
              ids.filter((i) => i !== 0 && cat(i) === c).length +
              " articles</small>",
            "row",
          ),
        )
        .join("") +
      "<p>September · " +
      (ids.length - additions.length - 1) +
      " topics &nbsp; → &nbsp; October · " +
      (ids.length - 1) +
      " topics</p>" +
      heading("Farthest position") +
      Object.keys(farthest)
        .filter((i) => i !== "0")
        .map((i) =>
          link(
            "a" + i + "/resume",
            title(i) + "<small>" + Math.round(farthest[i] * 100) + "%</small>",
            "row",
          ),
        )
        .join("")
    );
  return (
    html +
    list(
      {
        Recent: recent,
        Favorites: [...favorites].reverse(),
        Added: additions,
        Updated: updates,
      }[page] || ids.filter((i) => cat(i) === categories[id]),
      ["Added", "Updated"].includes(page),
    )
  );
}
const limit = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);
history.scrollRestoration = "manual";
function render(restore) {
  readingUntil = 0;
  endFind();
  window.clearPeek?.();
  closePicker();
  if ($("#notice")) $("#notice").hidden = true;
  resetSelection();
  hideAnnotation(false);
  const [route, target] = location.hash.slice(1).split("/");
  page =
    /^(Library|Later|Continue|Recent|Favorites|Notes|Highlights|Updates|Archive|Withdrawn|Overview|Added|Updated|c[0-5])$/.test(
      route,
    ) || ids.some((i) => route === "a" + i)
      ? route
      : "Library";
  id = Number(page.slice(1));
  reading = page.startsWith("a");
  if (reading) recent = [id, ...recent.filter((i) => i !== id)];
  else focus = false;
  body.classList.toggle("focus", focus);
  body.classList.remove("drawer");
  if (modal.open) modal.close();
  navigation();
  toolbar();
  main.innerHTML =
    page === "Library" ? home() : reading ? article() : indexPage();
  if (page === "Archive" && target) noteFilterState.Archive = {};
  if (notePages.includes(page)) {
    if (["Highlights", "Updates"].includes(page) && target === "error")
      simulateListFailure();
    else bindNoteFilters();
  }
  if (page === "Later") bindQueue();
  document.querySelectorAll("canvas").forEach(landscape);
  document.title = (reading ? title(id) : nameOfPage()) + " · Grove";
  if (restore != null) viewport.scrollTo(0, restore);
  else if (reading && target === "resume")
    viewport.scrollTo(0, limit() * (positions[id] || 0));
  else if (page === "Archive" && /^n[0-9]+$/.test(target)) {
    const record = document.getElementById(target);
    record?.classList.add("selectedRecord");
    record?.scrollIntoView();
  } else if (reading && /^(footnote|ref1|ref2)$/.test(target)) {
    const ref = document.getElementById(target);
    ref?.scrollIntoView({ block: "center" });
    ref?.focus({ preventScroll: true });
  } else if (reading && target?.startsWith("section-")) {
    const section = blocks(id).find(
      (b) =>
        b.tag === "h2" &&
        "section-" + slug(b.text) === decodeURIComponentSafe(target),
    );
    if (section) $("#b" + section.j).scrollIntoView();
    else {
      viewport.scrollTop = 0;
      notifyPreview("Section unavailable. Opened the article at the top.");
    }
  } else if (reading && /^b\d+$/.test(target))
    document.getElementById(target)?.scrollIntoView();
  else viewport.scrollTo(0, 0);
}
function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}
function snapshot() {
  const query = modal.open && modal.querySelector("input[type=search]");
  return {
    y: viewport.scrollTop,
    tree: [...expanded],
    side: side.scrollTop,
    focus,
    collapsed: body.classList.contains("collapsed"),
    filters: { ...noteFilterState[page] },
    queue: { ...queueFilters },
    query: query
      ? {
          text: query.value,
          filters: [...modal.querySelectorAll(".picker button")].map(
            (b) => b.value,
          ),
          scroll: $(".resultScroll").scrollTop,
          hit: document.activeElement.hash,
        }
      : null,
  };
}
const visits = new Map();
function saveVisit() {
  const token = crypto.randomUUID();
  visits.delete(history.state);
  visits.set(token, snapshot());
  history.replaceState(token, "");
}
function go(hash) {
  saveVisit();
  history.pushState(null, "", hash);
  render();
  saveVisit();
}
window.onpopstate = (event) => {
  const state = visits.get(event.state);
  if (state) {
    expanded = new Set(state.tree);
    focus = state.focus;
    body.classList.toggle("collapsed", state.collapsed);
    if (state.filters)
      noteFilterState[location.hash.slice(1).split("/")[0]] = {
        ...state.filters,
      };
    Object.assign(queueFilters, state.queue);
  }
  render(state?.y);
  if (state) side.scrollTop = state.side;
  if (state?.query) search(state.query);
};
let readingUntil = 0;
function record() {
  if (reading && !modal.open && !$(".findBar") && !document.hidden)
    readingUntil = performance.now() + 450;
}
viewport.addEventListener("pointerdown", (e) => {
  if (e.clientX >= viewport.getBoundingClientRect().left + viewport.clientWidth)
    record();
});
viewport.addEventListener("scroll", () => {
  if (
    performance.now() > readingUntil ||
    !reading ||
    modal.open ||
    document.hidden ||
    !limit() ||
    $(".findBar")
  )
    return;
  const point = readingAnchor();
  const current =
    point instanceof Range
      ? point.startContainer.parentElement.closest("article > p")
      : point;
  if (!current) return;
  const content = blocks(id);
  const block = content.findIndex((b) => "b" + b.j === current.id);
  if (block < 0) {
    $("#remaining").textContent = "";
    return;
  }
  let offset = 0;
  if (point instanceof Range) {
    const prefix = document.createRange();
    prefix.selectNodeContents(current);
    prefix.setEnd(point.startContainer, point.startOffset);
    offset = prefix.toString().length;
  }
  const rest = content
    .slice(block)
    .reduce(
      (m, b, index) =>
        m + textWeight(index ? b.text : b.text.slice(offset), id),
      id === 3 ? codeExample.split("\n").length / 30 + 0.2 : 0,
    );
  $("#remaining").textContent =
    rest < 1 ? "<1 min left" : Math.ceil(rest) + " min left";
  positions[id] = viewport.scrollTop / limit();
  farthest[id] = Math.max(farthest[id] || 0, positions[id]);
});
viewport.addEventListener("wheel", record, { passive: true });
viewport.addEventListener("touchmove", record, { passive: true });
function popup(label, contents) {
  readingUntil = 0;
  endFind();
  window.clearPeek?.();
  if ($("#notice")) $("#notice").hidden = true;
  resetSelection();
  hideAnnotation(false);
  modal.oninput = null;
  modal.innerHTML =
    '<div class="dialogTitle">' +
    label +
    btn("close", "Close", icon("close")) +
    "</div>" +
    contents;
  modal.setAttribute("aria-label", label);
  if (!modal.open) modal.showModal();
}
function search(previous) {
  popup(
    "Search",
    '<input type="search" aria-label="Search library" placeholder="Search the library…"><div class="filters">' +
      dropdown("Full text", ["Titles only"]) +
      dropdown("Category", categories, "", true) +
      dropdown("Language", ["English", "Chinese", "French"], "", true) +
      dropdown("Tag", [...new Set(articles.map((a) => a[2]))], "", true) +
      btn("clear", "Clear filters", "Clear") +
      '</div><div class="resultScroll"><section></section></div>',
  );
  const input = modal.querySelector("input");
  if (previous) {
    input.value = previous.text;
    modal
      .querySelectorAll(".picker button")
      .forEach((button, i) => setChoice(button, previous.filters[i]));
  }
  input.focus();
  function results() {
    const [mode, c, l, t] = [...modal.querySelectorAll(".picker button")].map(
      (s) => s.value,
    );
    const fold = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const q = input.value.trim().toLowerCase().normalize();
    const hits = [];
    for (const i of ids) {
      if (
        (c && !c.split("|").includes(cat(i))) ||
        (l && !l.split("|").includes(language(i))) ||
        (t && !t.split("|").every((tag) => articles[i][2] === tag))
      )
        continue;
      for (const { text, j, tag } of blocks(i)) {
        if (((mode || !q) && j !== 1) || !fold(text).includes(fold(q)))
          continue;
        hits.push({
          i,
          j,
          text,
          rank:
            (text.toLowerCase().includes(q) ? 0 : 4) +
            (tag === "h1"
              ? Number(text.toLowerCase() !== q)
              : tag === "h2"
                ? 2
                : 3),
        });
      }
      if (q && !mode) {
        const alias = aliases[i]?.find((a) => fold(a) === fold(q));
        if (alias) {
          const rank = alias.toLowerCase().normalize() === q ? 3.5 : 7.5;
          if (!hits.some((h) => h.i === i && h.rank <= rank))
            hits.push({ i, j: 1, alias, rank });
        }
      }
    }
    $("dialog section").innerHTML =
      hits
        .sort((a, b) => a.rank - b.rank)
        .map(({ i, j, text, alias }) =>
          link(
            "a" + i + (j === 1 ? "" : "/b" + j),
            "<strong>" +
              title(i) +
              "</strong><small class=hitDetails>" +
              cat(i) +
              " · " +
              language(i) +
              (alias ? " · Alias · " + alias : "") +
              "</small><p>" +
              (j === 1 ? articles[i][3] : text) +
              "</p>",
            "entry",
          ),
        )
        .join("") ||
      "<p>No results. Try another term or clear the filters.</p>";
  }
  modal.oninput = results;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) $("dialog a")?.click();
  };
  results();
  if (previous) {
    $(".resultScroll").scrollTop = previous.scroll;
    [...modal.querySelectorAll("a")]
      .find((a) => a.hash === previous.hit)
      ?.focus({ preventScroll: true });
  }
}
// A paragraph can span several screens. Pin a character on the visible line
// instead of the paragraph start when the reader changes the line wrapping.
function readingAnchor() {
  const edge = $("header").getBoundingClientRect().bottom;
  const block = [...document.querySelectorAll("article > *")].find(
    (el) => el.getBoundingClientRect().bottom > edge,
  );
  if (!block?.matches("p") || block.getBoundingClientRect().top >= edge)
    return block;
  const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const point = document.createRange();
  let text;
  while ((text = nodes.nextNode())) {
    point.selectNodeContents(text);
    if (text.length && point.getBoundingClientRect().bottom > edge) break;
  }
  if (!text) return block;
  let first = 0,
    last = text.length - 1;
  while (first < last) {
    const mid = Math.floor((first + last) / 2);
    point.setStart(text, mid);
    point.setEnd(text, mid + 1);
    if (point.getBoundingClientRect().bottom <= edge) first = mid + 1;
    else last = mid;
  }
  point.setStart(text, first);
  point.setEnd(text, first + 1);
  return point;
}
function reflow(change) {
  readingUntil = 0;
  const anchor = viewport.scrollTop > 0 && reading ? readingAnchor() : null;
  const y = anchor?.getBoundingClientRect().top;
  change();
  if (anchor) viewport.scrollBy(0, anchor.getBoundingClientRect().top - y);
}
document.onclick = (e) => {
  const a = e.target.closest("a");
  if (a && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    go(a.hash);
    return;
  }
  const cmd = e.target.closest("button")?.dataset.do;
  if (e.target === $("#shade")) body.classList.remove("drawer");
  if (!cmd) return;
  if (cmd.startsWith("expand")) {
    const n = +cmd.slice(6);
    expanded.has(n) ? expanded.delete(n) : expanded.add(n);
    navigation();
  }
  if (cmd === "toggle")
    reflow(() => {
      focus = false;
      body.classList.remove("focus");
      body.classList.toggle(narrow() ? "drawer" : "collapsed");
    });
  if (cmd === "Random")
    go(
      "#a" +
        ids.filter((i) => !reading || i !== id)[
          Math.floor(Math.random() * (ids.length - Number(reading)))
        ],
    );
  if (cmd === "history") {
    const changed = updates.indexOf(id);
    popup(
      "Article history",
      "<strong>" +
        title(id) +
        "</strong>" +
        (changed >= 0
          ? "<p>" + dates[changed] + " · Revised the introduction.</p>"
          : "") +
        "<p>" +
        (dates[additions.indexOf(id)] || "Sep 20") +
        " · First published.</p>",
    );
  }
  if (cmd === "Search") search();
  if (cmd === "clear") {
    modal
      .querySelectorAll(".picker button")
      .forEach((button) => setChoice(button, ""));
    $("input[type=search]").value = "";
    modal.oninput();
    $("input").focus();
  }
  if (cmd === "close") modal.close();
  if (cmd === "theme") {
    dark = !dark;
    body.classList.toggle("dark", dark);
    e.target.closest("button").innerHTML = icon(dark ? "sun" : "moon");
  }
  if (cmd === "star") {
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    toolbar();
    $("[data-do=star]").focus({ preventScroll: true });
  }
  if (cmd === "focus")
    reflow(() => {
      focus = !focus;
      body.classList.toggle("focus", focus);
      toolbar();
    });
  if (cmd === "zoom") {
    popup("Forest landscape", '<canvas data-art="forest"></canvas>');
    landscape($("dialog canvas"));
  }
  if (cmd === "note")
    composeNote(
      selectedPassage || {
        article: id,
        scope: "Article",
        parts: [],
        quote: "",
      },
    );
  if (cmd === "settings") {
    popup(
      "Reading settings",
      [
        ["Size", "size", 16, 24, 18, 1, "px"],
        [
          "Line spacing",
          "leading",
          1.5,
          2.25,
          language(id) === "Chinese" ? 1.9 : 1.75,
          0.05,
          "",
        ],
        ["Width", "width", 480, 720, 680, 20, "px"],
      ]
        .map(
          ([label, key, min, max, v, step, unit]) =>
            `<label>${label}<input type="range" min="${min}" max="${max}" step="${step}" value="${parseFloat(body.style.getPropertyValue("--" + key)) || v}" data-key="${key}" data-unit="${unit}"></label>`,
        )
        .join(""),
    );
    modal.oninput = ({ target }) =>
      reflow(() =>
        body.style.setProperty(
          "--" + target.dataset.key,
          target.value + target.dataset.unit,
        ),
      );
  }
};
modal.onclose = () => {
  if (!modal.open) modal.oninput = null;
};
document.onkeydown = (e) => {
  if (e.key === "Escape" && !modal.open) body.classList.remove("drawer");
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (!modal.open) search();
  }
  if (
    modal.open &&
    $("input[type=search]") &&
    ["ArrowUp", "ArrowDown"].includes(e.key) &&
    !e.isComposing &&
    !e.target.closest(".picker")
  ) {
    e.preventDefault();
    const rows = [...modal.querySelectorAll("a")];
    rows[
      rows.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1)
    ]?.focus();
  }
  const readingKey = [
    "PageDown",
    "PageUp",
    "Home",
    "End",
    "ArrowDown",
    "ArrowUp",
    " ",
  ].includes(e.key);
  if (
    readingKey &&
    !modal.open &&
    !e.defaultPrevented &&
    !e.target.closest("input,textarea,button,aside,nav,[role=button]") &&
    !e.shiftKey &&
    !e.metaKey &&
    !e.ctrlKey
  ) {
    viewport.focus({ preventScroll: true });
    record();
  }
};
setupPreviews();
render();
