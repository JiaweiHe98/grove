// Personal Mode UI simulation. No service, agent access or durable records.
const notePages = ["Notes", "Highlights", "Updates", "Withdrawn", "Archive"];
const feedback = ["Question", "Correction", "Improvement", "Discussion"];
const palette = ["Yellow", "Green", "Blue", "Purple"];
const noteHints = {
  "Personal Note": "Keep a thought for yourself.",
  Question: "Ask for an explanation or an answer.",
  Correction: "Point out an error and suggest a correction.",
  Improvement: "Suggest an addition or a clearer explanation.",
  Discussion: "Open a topic for discussion.",
  Bookmark: "Mark this location. Text is optional.",
};
const noteFilterState = {};
let revision = 0;
function initSelectionTools() {
  $("#selectionAction").innerHTML = icon("Notes") + "Add note";
  $("#palette").innerHTML = icon("chevron");
  $("#colors").innerHTML = palette
    .map((color) =>
      btn("color" + color, color, `<i class="dot ${color}"></i>${color}`),
    )
    .join("");
}
function selectionCommand(event) {
  const button = event.target.closest("button");
  if (!button || !selectedPassage) return;
  if (button.id === "quoteLink") return citation(true, selectedPassage.quote);
  if (button.id === "selectionAction") return composeNote(selectedPassage);
  if (button.id === "palette") {
    const colors = $("#colors");
    colors.hidden = !colors.hidden;
    button.setAttribute("aria-expanded", String(!colors.hidden));
    colors.classList.toggle(
      "above",
      action.getBoundingClientRect().bottom + 195 > innerHeight,
    );
    return;
  }
  if (
    button.id === "highlightAction" ||
    button.dataset.do?.startsWith("color")
  ) {
    const color = button.dataset.do?.slice(5) || "Yellow";
    const note = {
      ...selectedPassage,
      kind: "Bookmark",
      color,
      body: "",
      state: "Active",
    };
    resetSelection();
    getSelection().removeAllRanges();
    saveExample(note);
  }
}
function sectionControl(block) {
  return btn(
    "sectionNote" + block,
    "Add section note",
    icon("plus"),
    "sectionNote",
  );
}
function noteActions(note, inline = false) {
  const key = annotations.indexOf(note);
  const command = (name, label) => btn(name + "-" + key, label, label);
  const actions = [];
  if (note.state === "Active") {
    actions.push(command("edit", "Edit"));
    if (note.detached) actions.push(command("attach", "Reattach"));
    actions.push(command("withdraw", "Withdraw"));
  } else if (note.state === "Withdrawn")
    actions.push(command("restore", "Restore"));
  else actions.push(command("follow", "Follow up"));
  if (!inline)
    actions.push(
      command(
        "protect",
        note.locked ? "Remove Agent Keep Out" : "Enable Agent Keep Out",
      ),
    );
  return actions.join("");
}
function changed(note) {
  note.order = ++revision;
  note.revision = (note.revision || 1) + 1;
  note.date = "Just now";
}
function saveExample(note, existing) {
  if (existing) Object.assign(existing, note);
  else {
    note.original = note.quote;
    annotations.push(note);
  }
  const saved = existing || note;
  changed(saved);
  refreshNotes(saved);
}
function refreshNotes(saved) {
  if (modal.open) modal.close();
  hideAnnotation(false);
  if (notePages.includes(page)) {
    refreshNoteRows();
    return;
  }
  if (!reading || saved.article !== id) return;
  for (const { block } of saved.parts) {
    const node = $("#b" + block);
    if (node)
      node.innerHTML =
        markedText(block, articles[id][block]) +
        (node.matches("h2") ? sectionControl(block) : "");
  }
  const index = String(annotations.indexOf(saved));
  const mark = [...main.querySelectorAll("mark")].find(
    (el) =>
      el.dataset.annotation.split(",").includes(index) &&
      el.getBoundingClientRect().bottom > 56 &&
      el.getBoundingClientRect().top < innerHeight,
  );
  if (mark) showAnnotation(mark);
  else
    notifyPreview(
      saved.state === "Withdrawn"
        ? "Note withdrawn"
        : "Saved in Notes for this session",
    );
}
let noticeTimer;
function notifyPreview(message) {
  let notice = $("#notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "notice";
    notice.setAttribute("role", "status");
    body.append(notice);
  }
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.hidden = true), 2600);
}
function composeNote(anchor, existing = null) {
  const draftKey = () =>
    JSON.stringify([
      anchor.article,
      anchor.scope,
      anchor.parts,
      anchor.parent,
      existing ? annotations.indexOf(existing) : null,
      existing?.revision,
    ]);
  let key = draftKey();
  const draft = sessionDrafts.get(key);
  resetSelection();
  getSelection().removeAllRanges();
  const initial = draft?.kind || existing?.kind || "Personal Note";
  popup(
    existing ? "Edit note" : anchor.parent != null ? "Follow up" : "Add note",
    `
 <form id="compose">
 <div class="noteTarget">${icon(anchor.scope === "Article" ? "doc" : anchor.scope === "Section" ? "outline" : "Highlights")}${anchor.scope} · ${title(anchor.article)}</div>
 ${anchor.quote ? "<blockquote>" + escaped(anchor.quote) + "</blockquote>" : ""}
 <div class="noteCategory">Category${dropdown("Category", Object.keys(noteStyles), initial)}</div>
 <small class="noteHint"></small>
 <textarea aria-label="Note" placeholder="Write a note…"></textarea>
 <label class="lock"><input type="checkbox">Agent Keep Out</label>
 <small id="eligibility"></small>
 <small class="sessionHint">Preview only · Fictional text · No agent or database · Resets on reload</small>
 <div class="actions"><span role="status" class="draftState"></span><button type="button" data-do="close">Cancel</button><button class="primary" type="submit">Save note</button></div>
 </form>`,
  );
  const form = $("#compose"),
    input = form.querySelector("textarea"),
    kind = form.querySelector(".picker button"),
    lock = form.querySelector("input"),
    save = form.querySelector('[type="submit"]');
  input.value = draft?.body ?? existing?.body ?? "";
  lock.checked = existing?.locked ?? draft?.locked ?? anchor.locked ?? false;
  function update(event) {
    if (event?.target === lock) {
      if (
        !lock.checked &&
        (existing?.locked || anchor.locked) &&
        !confirm("Remove Agent Keep Out for this preview note?")
      )
        lock.checked = true;
      if (existing && existing.locked !== lock.checked) {
        existing.locked = lock.checked;
        changed(existing);
        sessionDrafts.delete(key);
        key = draftKey();
        if (notePages.includes(page)) refreshNoteRows();
      }
    }
    const needsText = kind.value !== "Bookmark";
    input.required = needsText;
    input.placeholder = needsText
      ? "Write a note…"
      : "Add an optional comment…";
    save.disabled = needsText && !input.value.trim();
    $(".noteHint").textContent = noteHints[kind.value];
    $("#eligibility").textContent = lock.checked
      ? "Excluded from all agent processing."
      : feedback.includes(kind.value)
        ? "Eligible for the review queue. Start processing in the IDE."
        : "Requires an individual request for agent review.";
    if (event || draft) {
      sessionDrafts.set(key, {
        kind: kind.value,
        body: input.value,
        locked: lock.checked,
      });
      $(".draftState").textContent =
        event?.target === lock && existing
          ? "Setting applied"
          : "Draft in memory";
    }
  }
  form.oninput = update;
  update();
  input.focus({ preventScroll: true });
  let failOnce = location.hash.endsWith("/save-error");
  form.onsubmit = (event) => {
    event.preventDefault();
    if (save.disabled) return;
    if (failOnce) {
      failOnce = false;
      $(".draftState").textContent = "Save failed";
      save.textContent = "Retry";
      $(".sessionHint").textContent =
        "Simulated failure · Your input is still in memory.";
      return;
    }
    sessionDrafts.delete(key);
    saveExample(
      {
        ...anchor,
        kind: kind.value,
        body: input.value.trim(),
        locked: lock.checked,
        state: "Active",
        color: kind.value === "Bookmark" ? existing?.color : undefined,
      },
      existing,
    );
  };
}
function notesView() {
  const tabs = notePages
    .map((p) =>
      link(
        p,
        {
          Notes: "Active",
          Highlights: "Highlights",
          Updates: "My Updates",
          Withdrawn: "Withdrawn",
          Archive: "Note Archive",
        }[p],
        p === page ? "current" : "",
      ),
    )
    .join("");
  const filters = [
    ["Note category", page === "Updates" ? feedback : Object.keys(noteStyles)],
    ["Attachment", ["Attached", "Detached"]],
  ];
  if (page === "Highlights")
    filters.splice(
      0,
      1,
      ["Article", ids.map(title)],
      ["Library category", categories],
      ["Color", palette],
      [
        "Date",
        [...new Set(annotations.filter((n) => n.color).map((n) => n.date))],
      ],
    );
  return `<div class="noteWorkspace"><div class="noteTabs">${tabs}</div><div class="noteFilters">${filters.map(([label, values]) => dropdown(label, values)).join("")}${btn("resetNotes", "Clear filters", "Clear")}</div><div class="noteRows"></div><small class="sessionHint">Personal Mode preview · Sample records and changes reset on reload.</small></div>`;
}
function simulateListFailure() {
  const rows = $(".noteRows");
  const loading = () => {
    rows.innerHTML = '<p role="status">Loading sample records…</p>';
    main
      .querySelectorAll(".noteWorkspace button")
      .forEach((button) => (button.disabled = true));
  };
  loading();
  setTimeout(() => {
    if (!rows.isConnected) return;
    rows.innerHTML =
      '<p role="alert">Preview simulation · Could not load records.</p>' +
      btn("retryList", "Retry", "Retry");
    rows.querySelector("button").onclick = () => {
      loading();
      setTimeout(() => {
        if (!rows.isConnected) return;
        main
          .querySelectorAll(".noteWorkspace button")
          .forEach((button) => (button.disabled = false));
        bindNoteFilters();
      }, 350);
    };
  }, 550);
}
function bindNoteFilters() {
  const filters = (noteFilterState[page] ??= {});
  for (const button of main.querySelectorAll(".picker button")) {
    const label = button.getAttribute("aria-label");
    if (
      filters[label] &&
      [...button.nextElementSibling.children].some(
        (row) => row.dataset.value === filters[label],
      )
    )
      setChoice(button, filters[label]);
    else delete filters[label];
    button.oninput = () => {
      filters[label] = button.value;
      refreshNoteRows();
    };
  }
  refreshNoteRows();
}
function refreshNoteRows() {
  const filters = noteFilterState[page];
  const state =
    page === "Withdrawn"
      ? "Withdrawn"
      : ["Updates", "Archive"].includes(page)
        ? "Archived"
        : "Active";
  const rows = annotations.filter((n) => {
    if (
      n.state !== state ||
      (page === "Updates" && !feedback.includes(n.kind)) ||
      (page === "Highlights" && !n.color)
    )
      return false;
    const values = {
      "Note category": n.kind,
      Attachment: n.detached ? "Detached" : "Attached",
      Article: title(n.article),
      "Library category": cat(n.article),
      Color: n.color,
      Date: n.date,
    };
    return Object.entries(filters).every(
      ([key, value]) => !value || values[key] === value,
    );
  });
  if (page !== "Updates") rows.sort((a, b) => (b.order || 0) - (a.order || 0));
  $(".noteRows").innerHTML =
    rows
      .map((n) => {
        const source = icon("doc") + title(n.article) + icon("arrow");
        const target = "a" + n.article + (n.block ? "/b" + n.block : "");
        const meta = [
          n.scope,
          n.color,
          n.detached ? "Detached" : "Attached",
          n.locked ? "Agent Keep Out" : "",
          n.parent != null ? "Follow-up" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return `<section class="annotationEntry"><div class="noteHeading">${noteLabel(n)}<small>${n.state === "Archived" ? "Processed " : ""}${n.state === "Archived" ? n.processed : n.date}</small></div>
   <small>${meta}</small>
   ${n.quote ? "<blockquote>" + escaped(n.quote) + "</blockquote>" : ""}
   ${n.body ? "<p>" + escaped(n.body) + "</p>" : ""}
   ${n.original && n.original !== n.quote ? "<details class='evidence'><summary>Original excerpt</summary>" + escaped(n.original) + "</details>" : ""}
   ${n.state === "Archived" ? "<p><strong>" + n.result + "</strong> · " + n.outcome + "</p>" : ""}
   <div class="recordFoot">${n.detached ? "<small>" + title(n.article) + " · Location unavailable</small>" : link(target, source, "source")}<div class="noteActions">${page === "Updates" ? link("Archive/n" + annotations.indexOf(n), "View record") : noteActions(n)}</div></div></section>`;
      })
      .join("") || "<p>No matching notes in this view.</p>";
  for (const [i, el] of $(".noteRows").querySelectorAll("section").entries())
    el.id = "n" + annotations.indexOf(rows[i]);
}
document.addEventListener("click", (event) => {
  const cmd = event.target.closest("button")?.dataset.do;
  if (!cmd) return;
  if (cmd === "resetNotes") {
    noteFilterState[page] = {};
    main
      .querySelectorAll(".picker button")
      .forEach((button) => setChoice(button, ""));
    return bindNoteFilters();
  }
  if (cmd.startsWith("sectionNote")) {
    const block = Number(cmd.slice(11)),
      quote = articles[id][block];
    return composeNote({
      article: id,
      block,
      scope: "Section",
      quote,
      parts: [{ block }],
    });
  }
  const [verb, key] = cmd.split("-");
  const note = annotations[key];
  if (!note) return;
  if (verb === "protect") {
    if (note.locked && !confirm("Remove Agent Keep Out for this preview note?"))
      return;
    note.locked = !note.locked;
    changed(note);
    refreshNoteRows();
    return;
  }
  if (note.state === "Archived" && verb === "follow") {
    const { article, scope, block, quote, parts, locked } = note;
    return composeNote({
      article,
      scope,
      block,
      quote,
      parts,
      detached: note.detached,
      locked,
      parent: Number(key),
    });
  }
  if (verb === "restore" && note.state === "Withdrawn") note.state = "Active";
  else if (note.state !== "Active") return;
  else if (verb === "withdraw") note.state = "Withdrawn";
  else if (verb === "edit") return composeNote(note, note);
  else if (verb === "attach" && note.detached) {
    popup(
      "Reattach note",
      "<blockquote>" +
        escaped(note.original) +
        "</blockquote><p>Choose the current passage in " +
        title(note.article) +
        ".</p>" +
        blocks(note.article)
          .filter((b) => b.tag === "p")
          .map((b) =>
            btn(
              "target-" + key + "-" + b.j,
              "Attach to paragraph " + b.j,
              escaped(b.text),
              "passage",
            ),
          )
          .join(""),
    );
    return;
  } else if (verb === "target" && note.detached) {
    note.block = Number(cmd.split("-")[2]);
    note.quote = articles[note.article][note.block];
    note.parts = [{ block: note.block, start: 0, end: note.quote.length }];
    note.detached = false;
  } else return;
  changed(note);
  refreshNotes(note);
});
