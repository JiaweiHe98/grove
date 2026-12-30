import {
  TEXT_VERSION,
  computeHighlightSegments,
  countCodePoints,
  createWholeBlockAnchor,
  extractBlockTextMap,
  isIndivisibleBlock,
  mapCodePointToNodeOffset,
  mapNodeOffsetToCodePoint,
  relocateSelectionAnchor,
  sliceByCodePoints,
  type Anchor,
  type BlockKind,
  type BlockTextMap,
  type CanonicalBlock,
  type CoordinateNode,
  type HighlightColor,
  type HighlightOverlapPattern,
  type IndivisibleBlockKind,
  type NoteCategory,
  type NoteRecord,
} from "../core/index.js";

export interface CollectedArticleBlocks {
  readonly blocks: readonly CanonicalBlock[];
  readonly blockElements: ReadonlyMap<string, HTMLElement>;
  readonly blockKinds: ReadonlyMap<string, BlockKind>;
  readonly blockMaps: ReadonlyMap<string, BlockTextMap>;
}

export type AnnotationTone =
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "note"
  | "question"
  | "correction"
  | "improvement"
  | "discussion"
  | "bookmark";

export interface UnifiedAnnotationInterval {
  readonly noteId: string;
  readonly category: NoteCategory;
  readonly highlightColor?: HighlightColor | undefined;
  readonly startOffset: number;
  readonly endOffset: number;
}

export interface UnifiedAnnotationSegment {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly noteIds: readonly string[];
  readonly count: number;
  readonly isOverlap: boolean;
  readonly pattern: HighlightOverlapPattern;
  readonly primaryTone: AnnotationTone;
  readonly ariaLabel: string;
}

export interface ResolvedNoteForArticle {
  readonly note: NoteRecord;
  readonly effectiveAttachment: "Attached" | "Detached";
  readonly effectiveAnchor: Anchor;
  readonly detachReason?: string;
}

export interface RenderAnnotationHandlers {
  readonly onOpenNotes: (
    noteIds: readonly string[],
    trigger: HTMLElement,
  ) => void;
  readonly onAddSectionNote: (blockEl: HTMLElement, anchor: Anchor) => void;
  readonly onAddBlockNote: (blockEl: HTMLElement, anchor: Anchor) => void;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isElementIgnored(el: Element): boolean {
  if (!el.hasAttribute("data-grove-ignore")) return false;
  return el.getAttribute("data-grove-ignore") !== "false";
}

/**
 * Converts a live DOM subtree into a `CoordinateNode` tree preserving 1:1
 * `childNodes` indices so `mapNodeOffsetToCodePoint` and
 * `mapCodePointToNodeOffset` resolve directly against live DOM nodes.
 * Ignored subtrees (`data-grove-ignore`) stay as empty ignored stubs so
 * `extractBlockTextMap` skips them without shifting sibling paths.
 */
export function domToCoordinateTree(node: Node): CoordinateNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return { kind: "text", value: node.nodeValue ?? "" };
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    if (isElementIgnored(el)) {
      return {
        kind: "element",
        tag: el.tagName.toLowerCase(),
        attrs: { "data-grove-ignore": "true" },
        children: [],
      };
    }
    const attrs: Record<string, string> = {};
    if (el.hasAttribute("data-grove-ignore")) {
      attrs["data-grove-ignore"] = el.getAttribute("data-grove-ignore") ?? "";
    }
    const children: CoordinateNode[] = [];
    for (let i = 0; i < node.childNodes.length; i++) {
      children.push(domToCoordinateTree(node.childNodes[i]!));
    }
    return {
      kind: "element",
      tag: el.tagName.toLowerCase(),
      attrs,
      children,
    };
  }
  return { kind: "text", value: "" };
}

function resolveDomNodeByPath(
  root: Node,
  nodePath: readonly number[],
): Node | null {
  let cursor: Node = root;
  for (const idx of nodePath) {
    const next = cursor.childNodes[idx];
    if (!next) return null;
    cursor = next;
  }
  return cursor;
}

function readCleanHeadingText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-grove-ignore]").forEach((n) => n.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function extractHeadingPathForBlock(
  bodyEl: HTMLElement,
  blockEl: HTMLElement,
): string[] {
  const headings = [...bodyEl.querySelectorAll<HTMLElement>("h2, h3, h4")];
  const stack: { level: number; text: string }[] = [];
  for (const h of headings) {
    const pos = h.compareDocumentPosition(blockEl);
    if (h !== blockEl && (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0) {
      break;
    }
    const level = Number(h.tagName.slice(1));
    const text = readCleanHeadingText(h);
    if (!text) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
      stack.pop();
    }
    stack.push({ level, text });
    if (h === blockEl) break;
  }
  return stack.map((item) => item.text);
}

/**
 * Collects canonical blocks, block kinds, DOM elements, and `BlockTextMap`s
 * using the exact same `extractBlockTextMap` rules as build-time indexing.
 */
export function collectArticleCanonicalBlocks(
  bodyEl: HTMLElement,
): CollectedArticleBlocks {
  const els = [...bodyEl.querySelectorAll<HTMLElement>("[data-block-id]")];
  const blocks: CanonicalBlock[] = [];
  const blockElements = new Map<string, HTMLElement>();
  const blockKinds = new Map<string, BlockKind>();
  const blockMaps = new Map<string, BlockTextMap>();

  for (let i = 0; i < els.length; i++) {
    const el = els[i]!;
    const blockId = el.getAttribute("data-block-id");
    if (!blockId) continue;
    const kind = (el.getAttribute("data-block-kind") ??
      "paragraph") as BlockKind;
    const rawOrder = Number(el.getAttribute("data-block-order") ?? i);
    const order = Number.isFinite(rawOrder) ? rawOrder : i;
    const headingPath = extractHeadingPathForBlock(bodyEl, el);

    blockElements.set(blockId, el);
    blockKinds.set(blockId, kind);

    if (isIndivisibleBlock(kind)) {
      blocks.push({
        blockId,
        kind,
        order,
        text: "",
        ...(headingPath.length > 0 ? { headingPath } : {}),
      });
      continue;
    }

    const map = extractBlockTextMap(domToCoordinateTree(el), kind);
    blockMaps.set(blockId, map);
    blocks.push({
      blockId,
      kind,
      order,
      text: map.canonicalText,
      ...(headingPath.length > 0 ? { headingPath } : {}),
    });
  }

  blocks.sort((a, b) => a.order - b.order);
  return { blocks, blockElements, blockKinds, blockMaps };
}

function getNodePathRelativeTo(root: Node, target: Node): number[] | null {
  const rev: number[] = [];
  let cursor: Node | null = target;
  while (cursor && cursor !== root) {
    const parent: Node | null = cursor.parentNode;
    if (!parent) return null;
    let index = -1;
    for (let i = 0; i < parent.childNodes.length; i++) {
      if (parent.childNodes[i] === cursor) {
        index = i;
        break;
      }
    }
    if (index === -1) return null;
    rev.push(index);
    cursor = parent;
  }
  if (cursor !== root) return null;
  return rev.reverse();
}

function resolveBoundaryTextPosition(
  blockEl: HTMLElement,
  container: Node,
  offset: number,
  edge: "start" | "end",
): { readonly node: Text; readonly utf16Offset: number } | null {
  if (container.nodeType === Node.TEXT_NODE) {
    const parentEl = container.parentElement;
    if (parentEl?.closest("[data-grove-ignore]")) return null;
    return { node: container as Text, utf16Offset: offset };
  }
  if (container.nodeType !== Node.ELEMENT_NODE) return null;

  const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.parentElement?.closest("[data-grove-ignore]")) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const targetRange = document.createRange();
  try {
    targetRange.setStart(container, offset);
    targetRange.collapse(true);
  } catch {
    return null;
  }

  let candidate: Text | null = null;
  let cur = walker.nextNode();
  while (cur) {
    const textNode = cur as Text;
    const cmp = targetRange.comparePoint(textNode, 0);
    if (edge === "start") {
      if (cmp >= 0) {
        return { node: textNode, utf16Offset: 0 };
      }
      const endCmp = targetRange.comparePoint(
        textNode,
        (textNode.nodeValue ?? "").length,
      );
      if (endCmp >= 0) {
        return { node: textNode, utf16Offset: 0 };
      }
    } else {
      if (cmp <= 0) {
        candidate = textNode;
      } else {
        break;
      }
    }
    cur = walker.nextNode();
  }
  if (edge === "end" && candidate) {
    return {
      node: candidate,
      utf16Offset: (candidate.nodeValue ?? "").length,
    };
  }
  return null;
}

function buildJoinedAddressableCorpus(blocks: readonly CanonicalBlock[]): {
  readonly text: string;
  readonly spans: ReadonlyMap<
    string,
    { readonly startUtf16: number; readonly endUtf16: number }
  >;
} {
  const addressable = [...blocks]
    .filter((b) => !isIndivisibleBlock(b.kind))
    .sort((a, b) => a.order - b.order);
  const parts: string[] = [];
  const spans = new Map<string, { startUtf16: number; endUtf16: number }>();
  let cursor = 0;
  for (let i = 0; i < addressable.length; i++) {
    const b = addressable[i]!;
    if (i > 0) {
      parts.push("\n");
      cursor += 1;
    }
    spans.set(b.blockId, {
      startUtf16: cursor,
      endUtf16: cursor + b.text.length,
    });
    parts.push(b.text);
    cursor += b.text.length;
  }
  return { text: parts.join(""), spans };
}

function takeLastCodePoints(text: string, maxCp: number): string {
  const cps = [...text];
  return cps.slice(Math.max(0, cps.length - maxCp)).join("");
}

function takeFirstCodePoints(text: string, maxCp: number): string {
  return [...text].slice(0, maxCp).join("");
}

/**
 * Captures an exact Unicode code-point `Anchor` from the browser's live
 * `Selection` inside `#grove-article-body`. Honors `data-grove-ignore` and
 * uses whole-block anchors (`scope: "block"`, no offsets) for indivisible
 * figures, Mermaid diagrams, and display math (`D30`).
 */
export function captureDomSelectionAnchor(
  selection: Selection,
  bodyEl: HTMLElement,
  contentVersion: string,
): Anchor | null {
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (
    !bodyEl.contains(range.commonAncestorContainer) &&
    range.commonAncestorContainer !== bodyEl
  ) {
    return null;
  }

  const collected = collectArticleCanonicalBlocks(bodyEl);
  const intersecting = collected.blocks.filter((b) => {
    const el = collected.blockElements.get(b.blockId);
    return el ? range.intersectsNode(el) : false;
  });
  if (intersecting.length === 0) return null;

  // Single indivisible block -> whole-block anchor with zero character offsets.
  if (intersecting.length === 1 && isIndivisibleBlock(intersecting[0]!.kind)) {
    const blk = intersecting[0]!;
    return createWholeBlockAnchor({
      contentVersion,
      blockId: blk.blockId,
      blockKind: blk.kind as IndivisibleBlockKind,
      ...(blk.headingPath ? { headingPath: blk.headingPath } : {}),
    });
  }

  // Filter to addressable text blocks (multi-block selection skipping figures/math).
  const addressable = intersecting.filter((b) => !isIndivisibleBlock(b.kind));
  if (addressable.length === 0) return null;

  const firstBlk = addressable[0]!;
  const lastBlk = addressable[addressable.length - 1]!;
  const firstEl = collected.blockElements.get(firstBlk.blockId)!;
  const lastEl = collected.blockElements.get(lastBlk.blockId)!;
  const firstMap = collected.blockMaps.get(firstBlk.blockId)!;
  const lastMap = collected.blockMaps.get(lastBlk.blockId)!;

  const firstTree = domToCoordinateTree(firstEl);
  const lastTree = domToCoordinateTree(lastEl);

  let startCp = 0;
  if (
    firstEl.contains(range.startContainer) ||
    firstEl === range.startContainer
  ) {
    const pos = resolveBoundaryTextPosition(
      firstEl,
      range.startContainer,
      range.startOffset,
      "start",
    );
    if (!pos) return null;
    const nodePath = getNodePathRelativeTo(firstEl, pos.node);
    if (!nodePath) return null;
    try {
      startCp = mapNodeOffsetToCodePoint(
        firstTree,
        firstMap,
        nodePath,
        pos.utf16Offset,
      );
    } catch {
      return null;
    }
  }

  let endCp = lastMap.codePointLength;
  if (lastEl.contains(range.endContainer) || lastEl === range.endContainer) {
    const pos = resolveBoundaryTextPosition(
      lastEl,
      range.endContainer,
      range.endOffset,
      "end",
    );
    if (!pos) return null;
    const nodePath = getNodePathRelativeTo(lastEl, pos.node);
    if (!nodePath) return null;
    try {
      endCp = mapNodeOffsetToCodePoint(
        lastTree,
        lastMap,
        nodePath,
        pos.utf16Offset,
      );
    } catch {
      return null;
    }
  }

  if (firstBlk.blockId === lastBlk.blockId && endCp <= startCp) {
    return null;
  }

  const pieces: string[] = [];
  for (let i = 0; i < addressable.length; i++) {
    const b = addressable[i]!;
    const len = countCodePoints(b.text);
    const s = i === 0 ? Math.min(startCp, len) : 0;
    const e = i === addressable.length - 1 ? Math.min(endCp, len) : len;
    if (e < s) return null;
    pieces.push(sliceByCodePoints(b.text, s, e));
  }
  const selectedText = pieces.join("\n");
  if (selectedText.length === 0) return null;

  const corpus = buildJoinedAddressableCorpus(collected.blocks);
  const startSpan = corpus.spans.get(firstBlk.blockId);
  const endSpan = corpus.spans.get(lastBlk.blockId);
  let prefixContext = "";
  let suffixContext = "";
  if (startSpan && endSpan) {
    const startUtf16 =
      startSpan.startUtf16 +
      sliceByCodePoints(
        firstBlk.text,
        0,
        Math.min(startCp, countCodePoints(firstBlk.text)),
      ).length;
    const endUtf16 =
      endSpan.startUtf16 +
      sliceByCodePoints(
        lastBlk.text,
        0,
        Math.min(endCp, countCodePoints(lastBlk.text)),
      ).length;
    prefixContext = takeLastCodePoints(corpus.text.slice(0, startUtf16), 24);
    suffixContext = takeFirstCodePoints(corpus.text.slice(endUtf16), 24);
  }

  return {
    scope: "selection",
    contentVersion,
    textVersion: TEXT_VERSION,
    ...(firstBlk.headingPath ? { headingPath: firstBlk.headingPath } : {}),
    startBlockId: firstBlk.blockId,
    endBlockId: lastBlk.blockId,
    startOffset: startCp,
    endOffset: endCp,
    selectedText,
    ...(prefixContext ? { prefixContext } : {}),
    ...(suffixContext ? { suffixContext } : {}),
  };
}

/**
 * Verifies a persisted note's anchor against the rendered article's current
 * canonical blocks without guessing on missing or ambiguous passages.
 */
export function verifyAndResolveNoteAnchor(
  note: NoteRecord,
  currentContentVersion: string,
  blocks: readonly CanonicalBlock[],
): ResolvedNoteForArticle {
  const anchor = note.anchor;
  if (note.attachmentState === "Detached") {
    return {
      note,
      effectiveAttachment: "Detached",
      effectiveAnchor: anchor,
      detachReason: "persisted-detached",
    };
  }
  if (anchor.scope === "article") {
    return {
      note,
      effectiveAttachment: "Attached",
      effectiveAnchor: anchor,
    };
  }
  if (anchor.scope === "section") {
    if (!anchor.startBlockId) {
      return {
        note,
        effectiveAttachment: "Detached",
        effectiveAnchor: anchor,
        detachReason: "missing-section-block",
      };
    }
    const blk = blocks.find(
      (b) => b.blockId === anchor.startBlockId && b.kind === "heading",
    );
    if (blk) {
      if (
        anchor.contentVersion === currentContentVersion ||
        (anchor.selectedText && blk.text === anchor.selectedText)
      ) {
        return {
          note,
          effectiveAttachment: "Attached",
          effectiveAnchor: anchor,
        };
      }
    }
    // Check unique matching heading text if content changed.
    if (anchor.selectedText) {
      const matches = blocks.filter(
        (b) => b.kind === "heading" && b.text === anchor.selectedText,
      );
      if (matches.length === 1) {
        return {
          note,
          effectiveAttachment: "Attached",
          effectiveAnchor: {
            ...anchor,
            contentVersion: currentContentVersion,
            startBlockId: matches[0]!.blockId,
            endBlockId: matches[0]!.blockId,
          },
        };
      }
    }
    return {
      note,
      effectiveAttachment: "Detached",
      effectiveAnchor: anchor,
      detachReason: "section-changed",
    };
  }
  if (anchor.scope === "block") {
    if (!anchor.startBlockId) {
      return {
        note,
        effectiveAttachment: "Detached",
        effectiveAnchor: anchor,
        detachReason: "missing-block-id",
      };
    }
    const blk = blocks.find(
      (b) => b.blockId === anchor.startBlockId && isIndivisibleBlock(b.kind),
    );
    if (blk && anchor.contentVersion === currentContentVersion) {
      return {
        note,
        effectiveAttachment: "Attached",
        effectiveAnchor: anchor,
      };
    }
    return {
      note,
      effectiveAttachment: "Detached",
      effectiveAnchor: anchor,
      detachReason: blk ? "block-version-changed" : "block-not-found",
    };
  }

  // Selection anchor: reuse exact core relocation contract.
  const reloc = relocateSelectionAnchor(anchor, currentContentVersion, blocks);
  if (reloc.attachmentState === "Attached") {
    return {
      note,
      effectiveAttachment: "Attached",
      effectiveAnchor: reloc.anchor,
    };
  }
  return {
    note,
    effectiveAttachment: "Detached",
    effectiveAnchor: reloc.anchor,
    detachReason: reloc.reason,
  };
}

function toneForNote(
  category: NoteCategory,
  highlightColor?: HighlightColor,
): AnnotationTone {
  if (highlightColor) {
    return highlightColor.toLowerCase() as AnnotationTone;
  }
  switch (category) {
    case "Question":
      return "question";
    case "Correction":
      return "correction";
    case "Improvement":
      return "improvement";
    case "Discussion":
      return "discussion";
    case "Bookmark":
      return "bookmark";
    default:
      return "note";
  }
}

/**
 * Deterministic sweep-line interval partitioning for ALL active attached
 * selection notes inside a single block. Delegates colored-highlight subset
 * checks to `computeHighlightSegments` from `core/index.ts`.
 */
export function computeUnifiedAnnotationSegments(
  intervals: readonly UnifiedAnnotationInterval[],
): UnifiedAnnotationSegment[] {
  if (intervals.length === 0) return [];
  const colored = intervals
    .filter(
      (
        i,
      ): i is UnifiedAnnotationInterval & { highlightColor: HighlightColor } =>
        Boolean(i.highlightColor && i.category === "Bookmark"),
    )
    .map((i) => ({
      noteId: i.noteId,
      color: i.highlightColor,
      startOffset: i.startOffset,
      endOffset: i.endOffset,
    }));
  if (colored.length > 0) {
    // Validate and reuse core segment pattern semantics on colored highlights.
    computeHighlightSegments(colored);
  }

  const points = new Set<number>();
  for (const item of intervals) {
    if (item.endOffset <= item.startOffset) continue;
    points.add(item.startOffset);
    points.add(item.endOffset);
  }
  const sorted = [...points].sort((a, b) => a - b);
  const out: UnifiedAnnotationSegment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    const active = intervals
      .filter((item) => item.startOffset <= start && item.endOffset >= end)
      .sort((a, b) => compareCodeUnits(a.noteId, b.noteId));
    if (active.length === 0) continue;
    const count = active.length;
    const isOverlap = count > 1;
    const pattern: HighlightOverlapPattern =
      count <= 1
        ? "solid"
        : count === 2
          ? "hatched"
          : count === 3
            ? "crosshatch"
            : "multi";
    const noteIds = active.map((a) => a.noteId);
    const primary = active[active.length - 1]!;
    const primaryTone = toneForNote(primary.category, primary.highlightColor);
    const ariaLabel = isOverlap
      ? `${String(count)} overlapping notes (${active.map((a) => a.highlightColor ?? a.category).join(", ")})`
      : `${primary.highlightColor ? `${primary.highlightColor} highlight` : primary.category}`;
    out.push({
      startOffset: start,
      endOffset: end,
      noteIds,
      count,
      isOverlap,
      pattern,
      primaryTone,
      ariaLabel,
    });
  }
  return out;
}

function unwrapExistingAnnotations(bodyEl: HTMLElement): void {
  bodyEl
    .querySelectorAll(
      ".grove-note-pin, .grove-section-note-btn, .grove-block-note-btn",
    )
    .forEach((el) => el.remove());

  const marks = [...bodyEl.querySelectorAll<HTMLElement>("mark.grove-hl-mark")];
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  }
  bodyEl
    .querySelectorAll("[data-grove-has-notes]")
    .forEach((el) => el.removeAttribute("data-grove-has-notes"));
}

function makePinButton(
  noteIds: readonly string[],
  tone: AnnotationTone | "multi",
  extraClass: string,
  onOpenNotes: (noteIds: readonly string[], trigger: HTMLElement) => void,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `grove-note-pin grove-pin-${tone} ${extraClass}`.trim();
  btn.setAttribute("data-grove-ignore", "true");
  btn.setAttribute("data-grove-note-ids", noteIds.join(","));
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute(
    "aria-label",
    noteIds.length > 1 ? `Open ${String(noteIds.length)} notes` : "Open note",
  );
  btn.title =
    noteIds.length > 1 ? `${String(noteIds.length)} notes` : "Open note";
  btn.textContent = noteIds.length > 1 ? String(noteIds.length) : "•";
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onOpenNotes(noteIds, btn);
  });
  return btn;
}

function applySegmentsToBlock(
  blockEl: HTMLElement,
  blockMap: BlockTextMap,
  segments: readonly UnifiedAnnotationSegment[],
  onOpenNotes: (noteIds: readonly string[], trigger: HTMLElement) => void,
): void {
  interface SliceOp {
    readonly nodePath: readonly number[];
    readonly startUtf16: number;
    readonly endUtf16: number;
    readonly seg: UnifiedAnnotationSegment;
  }

  const ops: SliceOp[] = [];
  for (const seg of segments) {
    const sliceEntries = blockMap.entries.filter(
      (e) => e.cpIndex >= seg.startOffset && e.cpIndex < seg.endOffset,
    );
    if (sliceEntries.length === 0) continue;

    // Group contiguous entries sharing the same text nodePath so marks never
    // throw InvalidStateError across inline tags (<em>, <code>, math spans).
    let groupStart = sliceEntries[0]!;
    let groupEnd = sliceEntries[0]!;
    const flush = (): void => {
      if (groupEnd.rawUtf16End > groupStart.rawUtf16Start) {
        ops.push({
          nodePath: groupStart.nodePath,
          startUtf16: groupStart.rawUtf16Start,
          endUtf16: groupEnd.rawUtf16End,
          seg,
        });
      }
    };
    for (let i = 1; i < sliceEntries.length; i++) {
      const entry = sliceEntries[i]!;
      const samePath =
        entry.nodePath.length === groupStart.nodePath.length &&
        entry.nodePath.every((v, idx) => v === groupStart.nodePath[idx]);
      if (samePath) {
        groupEnd = entry;
      } else {
        flush();
        groupStart = entry;
        groupEnd = entry;
      }
    }
    flush();
  }

  // Sort reverse document order per nodePath so splitText offsets stay valid.
  ops.sort((a, b) => {
    const min = Math.min(a.nodePath.length, b.nodePath.length);
    for (let i = 0; i < min; i++) {
      if (a.nodePath[i]! !== b.nodePath[i]!) {
        return b.nodePath[i]! - a.nodePath[i]!;
      }
    }
    if (a.nodePath.length !== b.nodePath.length) {
      return b.nodePath.length - a.nodePath.length;
    }
    return b.startUtf16 - a.startUtf16;
  });

  // Resolve target Text nodes BEFORE mutating any DOM child lists.
  const resolvedOps = ops
    .map((op) => {
      const node = resolveDomNodeByPath(blockEl, op.nodePath);
      if (!node || node.nodeType !== Node.TEXT_NODE) return null;
      return { textNode: node as Text, op };
    })
    .filter((item): item is { textNode: Text; op: SliceOp } => item !== null);

  // Apply splits from highest UTF-16 offset downward per text node.
  for (const { textNode, op } of resolvedOps) {
    const val = textNode.nodeValue ?? "";
    const start = Math.max(0, Math.min(val.length, op.startUtf16));
    const end = Math.max(start, Math.min(val.length, op.endUtf16));
    if (end <= start) continue;

    if (end < val.length) {
      textNode.splitText(end);
    }
    const targetNode = start > 0 ? textNode.splitText(start) : textNode;
    const mark = document.createElement("mark");
    mark.className = `grove-hl-mark grove-hl-${op.seg.primaryTone} grove-hl-pattern-${op.seg.pattern}${op.seg.isOverlap ? " is-overlap" : ""}`;
    mark.setAttribute("role", "button");
    mark.setAttribute("tabindex", "0");
    mark.setAttribute("aria-haspopup", "dialog");
    mark.setAttribute("aria-expanded", "false");
    mark.setAttribute("aria-label", op.seg.ariaLabel);
    mark.setAttribute("data-grove-note-ids", op.seg.noteIds.join(","));
    mark.setAttribute("data-grove-overlap-count", String(op.seg.count));
    targetNode.parentNode?.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
    mark.addEventListener("click", (ev) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      ev.preventDefault();
      ev.stopPropagation();
      onOpenNotes(op.seg.noteIds, mark);
    });
    mark.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        ev.stopPropagation();
        onOpenNotes(op.seg.noteIds, mark);
      }
    });
  }

  // Silence unused import lint while keeping mapCodePointToNodeOffset available if needed.
  void mapCodePointToNodeOffset;
}

/**
 * Renders ONLY active, attached Personal Mode annotations and unobtrusive
 * section/block Add-note affordances without displacing article prose.
 */
export function renderArticleAnnotations(
  bodyEl: HTMLElement,
  contentVersion: string,
  resolvedNotes: readonly ResolvedNoteForArticle[],
  handlers: RenderAnnotationHandlers,
): void {
  unwrapExistingAnnotations(bodyEl);
  const collected = collectArticleCanonicalBlocks(bodyEl);

  // Inject section note triggers into `.grove-heading-actions` (zero text shift).
  for (const blk of collected.blocks) {
    const el = collected.blockElements.get(blk.blockId);
    if (!el) continue;
    if (blk.kind === "heading") {
      const actions = el.querySelector(".grove-heading-actions");
      if (actions) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grove-heading-action-btn grove-section-note-btn";
        btn.setAttribute("data-grove-ignore", "true");
        btn.setAttribute("aria-label", `Add note to section ${blk.text}`);
        btn.title = "Add section note";
        btn.textContent = "+ Note";
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          handlers.onAddSectionNote(el, {
            scope: "section",
            contentVersion,
            textVersion: TEXT_VERSION,
            ...(blk.headingPath ? { headingPath: blk.headingPath } : {}),
            startBlockId: blk.blockId,
            endBlockId: blk.blockId,
            selectedText: blk.text,
          });
        });
        actions.appendChild(btn);
      }
    } else if (isIndivisibleBlock(blk.kind)) {
      const mathToolbar = el.querySelector<HTMLElement>(".grove-math-toolbar");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = mathToolbar
        ? "grove-block-note-btn is-inline"
        : "grove-block-note-btn";
      btn.setAttribute("data-grove-ignore", "true");
      btn.setAttribute("aria-label", `Add note to ${blk.kind}`);
      btn.title = `Add note to ${blk.kind}`;
      btn.textContent = "+ Note";
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        handlers.onAddBlockNote(
          el,
          createWholeBlockAnchor({
            contentVersion,
            blockId: blk.blockId,
            blockKind: blk.kind as IndivisibleBlockKind,
            ...(blk.headingPath ? { headingPath: blk.headingPath } : {}),
          }),
        );
      });
      if (mathToolbar) {
        mathToolbar.appendChild(btn);
      } else {
        el.appendChild(btn);
      }
    }
  }

  // Group active attached annotations by block.
  const selectionByBlock = new Map<string, UnifiedAnnotationInterval[]>();
  const pinNotesByBlock = new Map<
    string,
    { noteIds: Set<string>; primaryTone: AnnotationTone }
  >();

  const registerPin = (blockId: string, note: NoteRecord): void => {
    const existing = pinNotesByBlock.get(blockId) ?? {
      noteIds: new Set<string>(),
      primaryTone: toneForNote(note.category, note.highlightColor),
    };
    existing.noteIds.add(note.noteId);
    existing.primaryTone = toneForNote(note.category, note.highlightColor);
    pinNotesByBlock.set(blockId, existing);
  };

  for (const item of resolvedNotes) {
    if (
      item.note.processingState !== "Active" ||
      item.effectiveAttachment !== "Attached"
    ) {
      continue;
    }
    const anchor = item.effectiveAnchor;
    if (anchor.scope === "section" || anchor.scope === "block") {
      if (
        anchor.startBlockId &&
        collected.blockElements.has(anchor.startBlockId)
      ) {
        registerPin(anchor.startBlockId, item.note);
      }
      continue;
    }
    if (
      anchor.scope !== "selection" ||
      !anchor.startBlockId ||
      !anchor.endBlockId
    ) {
      continue;
    }
    const startIdx = collected.blocks.findIndex(
      (b) => b.blockId === anchor.startBlockId,
    );
    const endIdx = collected.blocks.findIndex(
      (b) => b.blockId === anchor.endBlockId,
    );
    if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) continue;
    for (let i = startIdx; i <= endIdx; i++) {
      const blk = collected.blocks[i]!;
      if (isIndivisibleBlock(blk.kind)) continue;
      const len = countCodePoints(blk.text);
      const s = i === startIdx ? Math.min(anchor.startOffset ?? 0, len) : 0;
      const e = i === endIdx ? Math.min(anchor.endOffset ?? len, len) : len;
      if (e <= s) continue;
      const arr = selectionByBlock.get(blk.blockId) ?? [];
      arr.push({
        noteId: item.note.noteId,
        category: item.note.category,
        highlightColor: item.note.highlightColor,
        startOffset: s,
        endOffset: e,
      });
      selectionByBlock.set(blk.blockId, arr);
      if (i === startIdx) {
        registerPin(blk.blockId, item.note);
      }
    }
  }

  for (const [blockId, intervals] of selectionByBlock) {
    const el = collected.blockElements.get(blockId);
    const map = collected.blockMaps.get(blockId);
    if (!el || !map) continue;
    const segments = computeUnifiedAnnotationSegments(intervals);
    applySegmentsToBlock(el, map, segments, handlers.onOpenNotes);
  }

  for (const [blockId, pinInfo] of pinNotesByBlock) {
    const el = collected.blockElements.get(blockId);
    if (!el) continue;
    el.setAttribute("data-grove-has-notes", "true");
    const ids = [...pinInfo.noteIds].sort(compareCodeUnits);
    const kind = collected.blockKinds.get(blockId) ?? "paragraph";
    const extraClass =
      kind === "heading"
        ? "grove-section-note-pin"
        : isIndivisibleBlock(kind)
          ? "grove-block-note-pin"
          : "";
    el.appendChild(
      makePinButton(
        ids,
        ids.length > 1 ? "multi" : pinInfo.primaryTone,
        extraClass,
        handlers.onOpenNotes,
      ),
    );
  }
}
