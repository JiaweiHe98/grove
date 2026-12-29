// Index the fixed examples once. New selections use exact per-block offsets, including repeated text.
const noteStyles = {
  "Personal Note": ["comment", "leaf"],
  Question: ["question", "ochre"],
  Correction: ["pencil", "rose"],
  Improvement: ["idea", "leaf"],
  Discussion: ["discussion", "violet"],
  Bookmark: ["bookmark", "blue"],
};
for (const note of annotations) {
  note.state ??= "Active";
  note.scope ??= "Selection";
  note.parts = [];
  if (note.state === "Archived") note.processed = note.date;
  note.original = note.quote;
  if (note.scope === "Article" || note.detached) continue;
  const text = articles[note.article][note.block];
  const start = text?.indexOf(note.quote) ?? -1;
  note.parts =
    start < 0 || start !== text.lastIndexOf(note.quote)
      ? []
      : [{ block: note.block, start, end: start + note.quote.length }];
  if (!note.parts.length) note.detached = true;
}
function noteLabel(note) {
  const [symbol, tone] = noteStyles[note.kind];
  return `<span class="kind ${tone}">${icon(symbol)}${note.kind}</span>`;
}
function escaped(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span.innerHTML;
}
function markedText(block, text) {
  const spans = [];
  for (const [key, note] of annotations.entries()) {
    if (note.article !== id || note.state !== "Active" || note.detached)
      continue;
    const part = note.parts.find((part) => part.block === block);
    if (part)
      spans.push(
        note.scope === "Section"
          ? { start: 0, end: text.length, key }
          : { ...part, key },
      );
  }
  if (!spans.length) return escaped(text);
  // Split only at annotation boundaries. Intersecting notes share a trigger.
  const edges = [
    ...new Set([0, text.length, ...spans.flatMap((s) => [s.start, s.end])]),
  ].sort((a, b) => a - b);
  let html = "",
    pinned = false;
  const attributes = (keys) =>
    `data-annotation="${keys}" aria-expanded="false" aria-controls="annotation" aria-haspopup="dialog"`;
  for (let i = 0; i < edges.length - 1; i++) {
    const start = edges[i];
    const fragment = escaped(text.slice(start, edges[i + 1]));
    const keys = spans
      .filter((s) => s.start <= start && s.end > start)
      .map((s) => s.key);
    if (!keys.length) {
      html += fragment;
      continue;
    }
    const kind = annotations[keys.at(-1)].kind;
    const [symbol, base] = noteStyles[kind];
    const tone = annotations[keys.at(-1)].color || base;
    if (!pinned) {
      const label =
        spans.length > 1
          ? "Open " + spans.length + " notes"
          : "Open " + kind.toLowerCase();
      html += `<button class="pin ${tone}" ${attributes(spans.map((s) => s.key))} aria-label="${label}" title="${label}">${icon(symbol)}</button>`;
      pinned = true;
    }
    html += `<mark class="${tone}${keys.length > 1 ? " overlap" : ""}" role="button" tabindex="0" ${attributes(keys)}>${fragment}</mark>`;
  }
  return html;
}
const panel = document.querySelector("#annotation");
let activeTrigger = null;
function hideAnnotation(restore = true) {
  if (!activeTrigger) return;
  const trigger = activeTrigger;
  activeTrigger = null;
  panel.hidden = true;
  document
    .querySelectorAll("[data-annotation]")
    .forEach((el) => el.setAttribute("aria-expanded", "false"));
  if (restore) trigger.focus({ preventScroll: true });
}
function showAnnotation(trigger) {
  const key = trigger.dataset.annotation;
  const same =
    key === activeTrigger?.dataset.annotation &&
    activeTrigger.parentElement === trigger.parentElement;
  hideAnnotation(same);
  if (same) return;
  activeTrigger = trigger;
  const column = trigger.parentElement;
  const selector = '[data-annotation="' + key + '"]';
  column
    .querySelectorAll(selector)
    .forEach((el) => el.setAttribute("aria-expanded", "true"));
  panel.innerHTML =
    key
      .split(",")
      .reverse()
      .map((k, i) => {
        const note = annotations[k];
        return `<div class="noteHeading">${noteLabel(note)}<small>${note.color ? note.color + " · " : ""}${note.date}</small>${i ? "" : btn("dismiss", "Close note", icon("close"))}</div>
 <p>${escaped(note.body || note.quote)}</p><div class="noteActions">${noteActions(note, true)}</div>`;
      })
      .join("") +
    link("Notes", icon("Notes") + "View all notes" + icon("arrow"), "source");
  panel.hidden = false;
  panel.scrollTop = 0;
  if (!narrow()) {
    const rect = (
      trigger.matches("mark") ? trigger : column.querySelector("mark")
    ).getBoundingClientRect();
    const x = Math.min(
      column.getBoundingClientRect().right - panel.offsetWidth + 12,
      viewport.getBoundingClientRect().left +
        viewport.clientWidth -
        panel.offsetWidth -
        12,
    );
    const below = rect.bottom + 12;
    const above = rect.top - panel.offsetHeight - 12;
    const y = below + panel.offsetHeight <= innerHeight - 12 ? below : above;
    panel.style.left = Math.max(12, x) + "px";
    panel.style.top = Math.max(60, y) + "px";
  } else {
    panel.style.removeProperty("left");
    panel.style.removeProperty("top");
  }
  panel.querySelector("button").focus({ preventScroll: true });
}

const action = document.getElementById("selectionTools");
let selectedPassage = null;
const sessionDrafts = new Map();
function resetSelection() {
  action.hidden = true;
  document.getElementById("colors").hidden = true;
  document.getElementById("palette").setAttribute("aria-expanded", "false");
  selectedPassage = null;
}
function captureSelection() {
  const selection = window.getSelection();
  if (!reading || modal.open || !selection.rangeCount || selection.isCollapsed)
    return resetSelection();
  const range = selection.getRangeAt(0);
  const article = document.querySelector("article");
  if (!article.contains(range.commonAncestorContainer)) return resetSelection();
  const parts = [],
    lines = [];
  for (const block of article.querySelectorAll(":scope > [id]")) {
    if (!range.intersectsNode(block)) continue;
    const clipped = range.cloneRange();
    if (!block.contains(range.startContainer)) clipped.setStart(block, 0);
    if (!block.contains(range.endContainer))
      clipped.setEnd(block, block.childNodes.length);
    const text = clipped.toString();
    const trimmed = text.trim();
    if (!trimmed) continue;
    const prefix = document.createRange();
    prefix.selectNodeContents(block);
    prefix.setEnd(clipped.startContainer, clipped.startOffset);
    const start = prefix.toString().length + text.indexOf(trimmed);
    const index = Number(block.id.slice(1));
    if (articles[id][index].slice(start, start + trimmed.length) !== trimmed)
      return resetSelection();
    parts.push({ block: index, start, end: start + trimmed.length });
    lines.push(trimmed);
  }
  if (!parts.length) return resetSelection();
  const visible = [...range.getClientRects()].filter(
    (r) => r.width && r.bottom > 56 && r.top < innerHeight,
  );
  if (!visible.length) return resetSelection();
  hideAnnotation(false);
  if ($("#notice")) $("#notice").hidden = true;
  selectedPassage = {
    scope: "Selection",
    article: id,
    block: parts[0].block,
    parts,
    quote: lines.join("\n"),
  };
  action.hidden = false;
  const first = visible[0],
    last = visible.at(-1);
  const above = first.top > action.offsetHeight + 70;
  const line = above ? first : last;
  const x = (line.left + line.right - action.offsetWidth) / 2;
  action.style.left =
    Math.max(8, Math.min(x, innerWidth - action.offsetWidth - 20)) + "px";
  action.style.top =
    (above
      ? first.top - action.offsetHeight - 9
      : Math.min(last.bottom + 9, innerHeight - action.offsetHeight - 10)) +
    "px";
}
document.addEventListener("selectionchange", captureSelection);
// Preserve the browser range until the initiating click, including the header shortcut.
document.addEventListener("mousedown", (event) => {
  if (
    selectedPassage &&
    event.target.closest('#selectionTools,[data-do="note"]')
  )
    event.preventDefault();
});
action.addEventListener("click", (event) => selectionCommand(event));
document.addEventListener("click", (event) => {
  if (event.target === action || action.contains(event.target)) return;
  const trigger = event.target.closest("[data-annotation]");
  if (trigger && window.getSelection().isCollapsed) showAnnotation(trigger);
  else if (
    event.target.closest('[data-do="dismiss"]') ||
    !panel.contains(event.target)
  )
    hideAnnotation();
});
document.addEventListener("keydown", (event) => {
  if (
    event.target.matches("mark[data-annotation]") &&
    ["Enter", " "].includes(event.key)
  ) {
    event.preventDefault();
    event.target.click();
  } else if (event.key === "Escape") {
    hideAnnotation();
    if (selectedPassage) {
      resetSelection();
      window.getSelection().removeAllRanges();
    }
  } else if (selectedPassage && event.altKey && event.code === "KeyN") {
    event.preventDefault();
    composeNote(selectedPassage);
  }
});
window.addEventListener("resize", () => {
  hideAnnotation();
  captureSelection();
});
document.getElementById("viewport").addEventListener(
  "scroll",
  () => {
    hideAnnotation();
    if (selectedPassage) captureSelection();
  },
  { passive: true },
);
