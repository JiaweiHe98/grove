// The preview has one version per group. Article 0 is the home feature.
const aliases = {
  0: ["Woodlands"],
  1: ["Attention"],
  2: ["Colour"],
  3: ["Cache"],
  10: ["Forest journal"],
  12: ["河畔散文"],
};
const readingQueue = [];
const queueFilters = { budget: "", sort: "" };
const textWeight = (text, i) =>
  language(i) === "Chinese"
    ? text.replace(/\s/g, "").length / 350
    : text.trim().split(/\s+/).length / 220;
const readingMinutes = (i) =>
  Math.ceil(
    blocks(i).reduce(
      (m, b) => m + textWeight(b.text, i),
      i === 0 ? 0.25 : i === 3 ? codeExample.split("\n").length / 30 + 0.2 : 0,
    ),
  );
const laterButton = (i) =>
  btn(
    "later-" + i,
    readingQueue.includes(i) ? "Remove from Read Later" : "Read Later",
    icon(readingQueue.includes(i) ? "check" : "clock") +
      (readingQueue.includes(i) ? "Remove from Read Later" : "Read Later"),
  );
function readLaterView() {
  return `<div class="queue"><div class="noteFilters">${dropdown("Time budget", ["5 min or less", "10 min or less"])}${dropdown("Manual order", ["Shortest first", "Longest first"])}</div><div id="queueRows"></div><small>Session preview · Opening an article keeps it in the queue.</small></div>`;
}
function showQueue() {
  const visible = readingQueue.filter(
    (i) =>
      !queueFilters.budget ||
      readingMinutes(i) <= parseInt(queueFilters.budget),
  );
  if (queueFilters.sort)
    visible.sort(
      (a, b) =>
        (readingMinutes(a) - readingMinutes(b)) *
        (queueFilters.sort === "Shortest first" ? 1 : -1),
    );
  $("#queueRows").innerHTML =
    `<div class="recordFoot"><p>${visible.length} articles · ${visible.reduce((sum, i) => sum + readingMinutes(i), 0)} min</p>${visible.length ? link("a" + visible[0], "Open next " + icon("arrow"), "current") : ""}</div>` +
    (visible
      .map((i, j) => {
        const manual = !queueFilters.sort;
        return `<div class="queueRow" data-article="${i}" draggable="${manual}">${link("a" + i, title(i))}<small>${readingMinutes(i)} min</small>
 ${manual && j ? btn("move-" + i + "-" + visible[j - 1], "Move up", "↑") : ""}${manual && j < visible.length - 1 ? btn("move-" + i + "-" + visible[j + 1], "Move down", "↓") : ""}
 ${btn("finish-" + i, "Finish and remove", "Finish")}${btn("remove-" + i, "Remove from queue", icon("close"))}</div>`;
      })
      .join("") ||
      "<p>No articles in this view. Use Read Later from an article or link preview.</p>");
}
function moveQueue(i, to) {
  const at = readingQueue.indexOf(to);
  if (at < 0 || !readingQueue.includes(i)) return;
  readingQueue.splice(readingQueue.indexOf(i), 1);
  readingQueue.splice(at, 0, i);
  showQueue();
}
function bindQueue() {
  const buttons = [...main.querySelectorAll(".picker button")];
  for (const [i, key] of ["budget", "sort"].entries()) {
    setChoice(buttons[i], queueFilters[key]);
    buttons[i].oninput = () => {
      queueFilters[key] = buttons[i].value;
      showQueue();
    };
  }
  const rows = $("#queueRows");
  let dragged;
  rows.ondragstart = (e) => {
    dragged = Number(e.target.closest(".queueRow").dataset.article);
    e.dataTransfer.setData("text/plain", String(dragged));
  };
  rows.ondragover = (e) => e.preventDefault();
  rows.ondrop = (e) => {
    e.preventDefault();
    const to = e.target.closest(".queueRow");
    if (to && !queueFilters.sort)
      moveQueue(dragged, Number(to.dataset.article));
  };
  showQueue();
}
function treeActions() {
  return (
    '<div class="treeTools"><h4>Categories</h4>' +
    btn("collapse", "Collapse all", icon("collapse")) +
    (reading ? btn("locate", "Locate in tree", icon("locate")) : "") +
    "</div>"
  );
}
function locateArticle() {
  if (modal.open) modal.close();
  expanded.add(articles[id][0]);
  if (narrow()) body.classList.add("drawer");
  else
    reflow(() => {
      focus = false;
      body.classList.remove("focus", "collapsed");
    });
  navigation();
  const current = side.querySelector(".sub.current");
  current.focus({ preventScroll: true });
  current.scrollIntoView({ block: "nearest" });
}
function showTools() {
  const sections = blocks(id)
    .filter((b) => b.tag === "h2")
    .map((b) => b.text);
  popup(
    "Article tools" +
      ($("#remaining")?.textContent ? " · " + $("#remaining").textContent : ""),
    `<div class="toolGrid">${laterButton(id)}${btn("find", "Find in article", icon("Search") + "Find in article")}${btn("locate", "Locate in tree", icon("locate") + "Locate in tree")}${btn("help", "Keyboard shortcuts", icon("outline") + "Keyboard shortcuts")}${btn("note", "Add note", icon("Notes") + "Add note")}${link("Later", "Open Read Later")}</div>
 <h4>Share a reference</h4><div class="reference">${dropdown("Whole article", sections)}${btn("copyLink", "Copy link", "Copy link")}${btn("cite", "Copy Markdown", "Copy Markdown")}</div><small>Local file references are relative to the preview folder.</small>`,
  );
}
function copyFeedback(text) {
  popup(
    "Copy manually",
    '<p>Clipboard unavailable. Select and copy the text below.</p><textarea readonly aria-label="Text to copy"></textarea>',
  );
  $("textarea").value = text;
  $("textarea").select();
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return copyFeedback(text);
  }
  if (modal.open) modal.close();
  notifyPreview("Copied to clipboard");
}
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/-$/, "");
function citation(markdown, quote = "") {
  const section = $(".reference button[role=combobox]")?.value;
  const href = new URL(location.href);
  href.search = href.username = href.password = "";
  href.hash = "a" + id + (section ? "/section-" + slug(section) : "");
  const escapeMarkdown = (text) => text.replace(/[\\[\]*_`<>]/g, "\\$&");
  const label = escapeMarkdown(title(id) + (section ? " — " + section : ""));
  const prefix = quote
    ? quote
        .split("\n")
        .map((line) => "> " + escapeMarkdown(line))
        .join("\n") + "\n\n"
    : "";
  const url = href.protocol === "file:" ? "index.html" + href.hash : href.href;
  copyText(
    markdown
      ? prefix +
          "[" +
          label +
          "](" +
          url.replaceAll("(", "%28").replaceAll(")", "%29") +
          ")"
      : url,
  );
}
function shortcuts() {
  popup(
    "Keyboard shortcuts",
    `<div class="keys"><p>Search library <kbd>${navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} + K</kbd></p><p>Keyboard shortcuts <kbd>?</kbd></p>${reading ? "<p>Add a note to a selection <kbd>Alt + N</kbd></p><p>Next match in Find <kbd>Enter</kbd></p>" : ""}<p>Dismiss current overlay <kbd>Esc</kbd></p></div>`,
  );
}
const codeExample = "for (const value of values) {\n  total += value;\n}";
const formulaExample = "T(n) = n \\cdot t";
const footText = "This estimate assumes constant time per iteration.";
function articleExample() {
  if (id === 9)
    return (
      '<div class="inlineBacklinks">' +
      heading("Backlinks") +
      previewable(3, "row") +
      "</div>"
    );
  if (id !== 3) return "";
  const ref = (n) =>
    '<button id="ref' +
    n +
    '" data-do="foot-' +
    n +
    '" aria-label="Preview footnote 1">[1]</button>';
  return `<div class="example"><pre>${escaped(codeExample)}</pre>${ref(1)}${btn("code", "Copy code", "Copy code")}<p>T(n) = n · t ${ref(2)}</p>${btn("formula", "Copy LaTeX", "Copy LaTeX")}<p id="footnote" tabindex="-1">1. ${footText}</p>${link("a3/ref1", "Return to code")} · ${link("a3/ref2", "Return to formula")}${previewable(9, "row")}</div>`;
}
function findArticle() {
  modal.close();
  const bar = document.createElement("div");
  bar.className = "findBar";
  bar.innerHTML =
    '<input aria-label="Find in article" placeholder="Find in article"><span role="status">0 / 0</span>' +
    btn("prevMatch", "Previous", "↑") +
    btn("nextMatch", "Next", "↓") +
    btn("endFind", "Close find", icon("close"));
  body.append(bar);
  const field = bar.querySelector("input"),
    y = viewport.scrollTop;
  let hits = [],
    n = 0;
  const current = () => {
    bar.querySelector("span").textContent =
      (hits.length ? n + 1 : 0) + " / " + hits.length;
    if (hits.length) {
      const range = hits[n];
      if (window.Highlight) CSS.highlights.set("hit", new Highlight(range));
      viewport.scrollBy(0, range.getBoundingClientRect().top - 155);
    } else {
      CSS.highlights?.delete("hit");
      viewport.scrollTop = y;
    }
  };
  function scan() {
    const q = field.value.toLowerCase();
    hits = [];
    n = 0;
    if (q)
      for (const el of main.querySelectorAll(
        "article h1,article [id],.example pre,.example p",
      )) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let text = "",
          node;
        while ((node = walker.nextNode())) {
          if (!node.length) continue;
          nodes.push({ node, start: text.length });
          text += node.data.toLowerCase();
        }
        for (
          let at = text.indexOf(q);
          at !== -1;
          at = text.indexOf(q, at + q.length)
        ) {
          const start = nodes.findLast((item) => item.start <= at),
            end = nodes.findLast((item) => item.start < at + q.length);
          const range = document.createRange();
          range.setStart(start.node, at - start.start);
          range.setEnd(end.node, at + q.length - end.start);
          hits.push(range);
        }
      }
    if (window.Highlight) CSS.highlights.set("matches", new Highlight(...hits));
    current();
  }
  const move = (step) => {
    if (hits.length) {
      n = (n + step + hits.length) % hits.length;
      current();
    }
  };
  field.oninput = (e) => {
    if (!e.isComposing) scan();
  };
  field.oncompositionend = scan;
  bar.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter" && e.target === field) move(e.shiftKey ? -1 : 1);
  };
  bar.onclick = (e) => {
    const cmd = e.target.closest("button")?.dataset.do;
    if (cmd === "endFind") endFind();
    if (cmd === "nextMatch" || cmd === "prevMatch")
      move(cmd === "nextMatch" ? 1 : -1);
  };
  bar.closeFind = () => {
    bar.remove();
    CSS.highlights?.delete("matches");
    CSS.highlights?.delete("hit");
    viewport.scrollTop = y;
    $("[data-do=tools]")?.focus({ preventScroll: true });
  };
  field.focus({ preventScroll: true });
}
function endFind() {
  document.querySelector(".findBar")?.closeFind();
}
function previewLink(i) {
  const target = articles[i];
  popup(
    "Page preview",
    `<h2>${target[1]}</h2><small>${cat(i)} · ${language(i)} · ${readingMinutes(i)} min read</small><p>${target[3]}</p><div class="toolGrid">${link("a" + i, "Open " + icon("arrow"))}${laterButton(i)}</div>`,
  );
}
function previewable(i, cls = "") {
  return `<div class="previewLink">${link("a" + i, title(i), cls)}${btn("preview-" + i, "Preview " + title(i), icon("eye"))}</div>`;
}
function setupPreviews() {
  const box = document.createElement("div");
  box.className = "peek";
  box.hidden = true;
  body.append(box);
  let timer;
  const clear = () => {
    clearTimeout(timer);
    box.hidden = true;
  };
  window.clearPeek = clear;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    if (box.contains(e.target)) {
      clearTimeout(timer);
      return;
    }
    const anchor = e.target.closest(".previewLink a");
    if (!anchor || anchor.contains(e.relatedTarget)) return;
    clear();
    timer = setTimeout(() => {
      if (!anchor.isConnected || modal.open || !anchor.matches(":hover"))
        return;
      const i = Number(anchor.hash.slice(2)),
        rect = anchor.getBoundingClientRect();
      box.innerHTML = `<strong>${title(i)}</strong><small>${readingMinutes(i)} min read</small><p>${articles[i][3]}</p><div class="recordFoot">${link("a" + i, "Open " + icon("arrow"))}${laterButton(i)}</div>`;
      box.hidden = false;
      box.style.left =
        Math.min(innerWidth - box.offsetWidth - 10, Math.max(8, rect.left)) +
        "px";
      box.style.top =
        (rect.bottom + box.offsetHeight + 12 < innerHeight
          ? rect.bottom + 4
          : Math.max(6, rect.top - box.offsetHeight - 4)) + "px";
    }, 550);
  });
  document.addEventListener("pointerout", (e) => {
    if (
      e.target.closest(".previewLink,.peek") &&
      !e.target.closest(".previewLink,.peek").contains(e.relatedTarget)
    ) {
      clearTimeout(timer);
      timer = setTimeout(clear, 220);
    }
  });
  document.addEventListener("click", clear, true);
  document.addEventListener("scroll", clear, true);
}
document.addEventListener("click", (event) => {
  const [cmd, value, to] =
    event.target.closest("button")?.dataset.do?.split("-") || [];
  if (!cmd) return;
  const i = Number(value);
  if (cmd === "foot")
    popup(
      "Footnote 1",
      "<p>" +
        footText +
        "</p>" +
        link("a3/footnote", "Go to footnote") +
        " · " +
        link("a3/ref" + value, "Return to reference"),
    );
  if (cmd === "tools") showTools();
  if (cmd === "locate") locateArticle();
  if (cmd === "collapse") {
    expanded.clear();
    navigation();
    side.querySelector("[data-do=collapse]").focus({ preventScroll: true });
  }
  if (cmd === "help") shortcuts();
  if (cmd === "find") findArticle();
  if (cmd === "copyLink" || cmd === "cite") citation(cmd === "cite");
  if (cmd === "code" || cmd === "formula")
    copyText(cmd === "code" ? codeExample : formulaExample);
  if (cmd === "preview") previewLink(i);
  if (cmd === "move") moveQueue(i, Number(to));
  if (["finish", "remove", "later"].includes(cmd)) {
    const at = readingQueue.indexOf(i);
    if (at !== -1) readingQueue.splice(at, 1);
    else if (cmd === "later") readingQueue.push(i);
    if (modal.open) modal.close();
    if (page === "Later") showQueue();
    notifyPreview(
      at === -1 ? "Added to Read Later" : "Removed from Read Later",
    );
  }
});
document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.defaultPrevented || modalOpen()) return;
  if (e.key === "Escape") {
    endFind();
    window.clearPeek?.();
  }
  if (
    e.key === "?" &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.target.closest("input,textarea,[contenteditable]")
  )
    shortcuts();
});
function modalOpen() {
  return document.querySelector("dialog").open;
}
