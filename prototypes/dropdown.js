// All choices come from the preview's fixed English labels and fixture metadata.
let menuNumber = 0;
function dropdown(label, items, initial = "", multiple = false) {
  const listId = "choices-" + ++menuNumber;
  const choices = initial ? items : ["", ...items];
  const option = (value) => {
    const symbol =
      noteStyles[value]?.[0] || (categories.includes(value) ? value : null);
    return (
      (symbol ? icon(symbol) : "") + "<span>" + (value || label) + "</span>"
    );
  };
  return `<div class="picker">
 <button type="button" role="combobox" aria-label="${label}" aria-controls="${listId}" aria-haspopup="listbox" aria-expanded="false" value="${initial}">
 <span class="choice">${option(initial)}</span>${icon("chevron")}</button>
 <div popover="manual" class="choices" id="${listId}" role="listbox" ${multiple ? 'aria-multiselectable="true"' : ""} aria-label="${label}">
 ${choices
   .map(
     (
       value,
       i,
     ) => `<div id="${listId}-${i}" role="option" data-value="${value}" aria-selected="${value === initial}">
 <span class="choice">${option(value)}</span>${icon("check")}</div>`,
   )
   .join("")}
 </div></div>`;
}
function setChoice(button, value) {
  const options = button.nextElementSibling.children;
  const values = value.split("|");
  button.value = value;
  for (const row of options) {
    const selected = values.includes(row.dataset.value);
    row.setAttribute("aria-selected", String(selected));
    if (row.dataset.value === values[0]) {
      button.firstElementChild.replaceChildren(
        ...row.firstElementChild.cloneNode(true).childNodes,
        ...(values.length > 1 ? [" +" + (values.length - 1)] : []),
      );
    }
  }
}

let currentPicker = null;
function closePicker() {
  if (!currentPicker) return;
  const { button, list } = currentPicker;
  currentPicker = null;
  list.hidePopover();
  button.setAttribute("aria-expanded", "false");
  button.removeAttribute("aria-activedescendant");
}
function pointTo(index) {
  const { button, list } = currentPicker;
  const rows = list.children;
  index = Math.max(0, Math.min(rows.length - 1, index));
  currentPicker.index = index;
  for (const row of rows) row.classList.toggle("pointed", row === rows[index]);
  const row = rows[index];
  button.setAttribute("aria-activedescendant", row.id);
  // Scroll only the options, never the page or the dialog behind them.
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
  if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
}
function openPicker(button) {
  closePicker();
  button.focus({ preventScroll: true });
  const list = button.nextElementSibling;
  currentPicker = { button, list, index: 0, prefix: "", typedAt: 0 };
  button.setAttribute("aria-expanded", "true");
  list.showPopover();
  const box = button.getBoundingClientRect();
  const view = window.visualViewport;
  const top = view?.offsetTop || 0,
    left = view?.offsetLeft || 0;
  const bottom = top + (view?.height || innerHeight),
    right = left + (view?.width || innerWidth);
  list.style.width =
    Math.min(Math.max(box.width, 186), right - left - 24) + "px";
  const below = bottom - box.bottom - 16,
    above = box.top - top - 16;
  const flip = below < Math.min(list.scrollHeight + 2, 340) && above > below;
  list.style.maxHeight = Math.min(340, flip ? above : below) + "px";
  list.style.left =
    Math.max(left + 12, Math.min(box.left, right - list.offsetWidth - 12)) +
    "px";
  list.style.top =
    (flip ? box.top - list.offsetHeight - 6 : box.bottom + 6) + "px";
  pointTo(
    [...list.children].findIndex(
      (row) => row.getAttribute("aria-selected") === "true",
    ),
  );
}
function choose(row) {
  const { button } = currentPicker;
  let value = row.dataset.value;
  if (value && currentPicker.list.hasAttribute("aria-multiselectable")) {
    const chosen = new Set(button.value.split("|").filter(Boolean));
    if (!chosen.delete(value)) chosen.add(value);
    value = [...chosen].join("|");
  }
  setChoice(button, value);
  closePicker();
  button.focus({ preventScroll: true });
  button.dispatchEvent(new Event("input", { bubbles: true }));
}
document.addEventListener("pointermove", (event) => {
  if (!currentPicker || event.pointerType !== "mouse") return;
  const row = event.target.closest('.choices [role="option"]');
  if (row && !row.classList.contains("pointed"))
    pointTo([...currentPicker.list.children].indexOf(row));
});
document.addEventListener("pointerdown", (event) => {
  if (
    currentPicker &&
    !currentPicker.button.parentElement.contains(event.target)
  )
    closePicker();
});
document.addEventListener("click", (event) => {
  const button = event.target.closest(".picker button");
  if (button) {
    if (currentPicker?.button === button) closePicker();
    else openPicker(button);
    return;
  }
  const row = event.target.closest(".choices [role=option]");
  if (row && currentPicker) choose(row);
});
document.addEventListener(
  "keydown",
  (event) => {
    const button = event.target.closest(".picker button");
    if (!button || event.isComposing) return;
    const { key } = event;
    if (key === "Tab") {
      closePicker();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    const type = key.length === 1 && key !== " " && !event.altKey;
    if (
      !type &&
      !["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Escape"].includes(
        key,
      )
    )
      return;
    if (key === "Escape" && !currentPicker) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "Escape") {
      closePicker();
      return;
    }
    if (!currentPicker) {
      openPicker(button);
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(key)) return;
    }
    const { index, list } = currentPicker;
    if (key === "Enter" || key === " ") choose(list.children[index]);
    else if (type) {
      const now = performance.now();
      currentPicker.prefix =
        (now - currentPicker.typedAt < 650 ? currentPicker.prefix : "") +
        key.toLowerCase();
      currentPicker.typedAt = now;
      const match = [...list.children].findIndex((row) =>
        row.textContent.trim().toLowerCase().startsWith(currentPicker.prefix),
      );
      if (match >= 0) pointTo(match);
    } else
      pointTo(
        key === "Home"
          ? 0
          : key === "End"
            ? list.children.length - 1
            : index + (key === "ArrowDown" ? 1 : -1),
      );
  },
  true,
);
window.addEventListener("resize", closePicker);
document.querySelector("dialog").addEventListener("scroll", closePicker);
document.querySelector("dialog").addEventListener("close", closePicker);
