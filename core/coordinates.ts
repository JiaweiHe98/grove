import { GroveError, GROVE_ERROR_CODES } from "./errors.js";
import { compareCodeUnits } from "./hash.js";

export const TEXT_VERSION = "1.0.0";

export type BlockKind =
  | "heading"
  | "paragraph"
  | "code"
  | "table-cell"
  | "caption"
  | "disclosure"
  | "footnote"
  | "display-math"
  | "figure"
  | "mermaid-diagram";

export type IndivisibleBlockKind =
  "display-math" | "figure" | "mermaid-diagram";

export const INDIVISIBLE_BLOCK_KINDS: ReadonlySet<BlockKind> = new Set([
  "display-math",
  "figure",
  "mermaid-diagram",
]);

export const HIGHLIGHT_COLORS = ["Yellow", "Green", "Blue", "Purple"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

const HIGHLIGHT_COLOR_SET: ReadonlySet<string> = new Set(HIGHLIGHT_COLORS);

export type NoteCategory =
  | "Personal Note"
  | "Question"
  | "Correction"
  | "Improvement"
  | "Discussion"
  | "Bookmark";

export type AnchorScope = "article" | "section" | "selection" | "block";

export interface Anchor {
  readonly scope: AnchorScope;
  readonly contentVersion: string;
  readonly textVersion: string;
  readonly headingPath?: readonly string[];
  readonly startBlockId?: string;
  readonly endBlockId?: string;
  readonly startOffset?: number;
  readonly endOffset?: number;
  readonly selectedText?: string;
  readonly prefixContext?: string;
  readonly suffixContext?: string;
}

export interface CanonicalBlock {
  readonly blockId: string;
  readonly kind: BlockKind;
  readonly order: number;
  readonly text: string;
  readonly headingPath?: readonly string[];
}

export interface CoordinateTextNode {
  readonly kind: "text";
  readonly value: string;
}

export interface CoordinateElementNode {
  readonly kind: "element";
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly children: readonly CoordinateNode[];
}

export type CoordinateNode = CoordinateTextNode | CoordinateElementNode;

export interface RawPosition {
  readonly nodePath: readonly number[];
  readonly utf16Offset: number;
}

interface MappedCodePoint {
  readonly cpIndex: number;
  readonly nodePath: readonly number[];
  readonly rawUtf16Start: number;
  readonly rawUtf16End: number;
  readonly char: string;
}

export interface BlockTextMap {
  readonly blockKind: BlockKind;
  readonly canonicalText: string;
  readonly codePointLength: number;
  readonly entries: readonly MappedCodePoint[];
}

export interface HighlightInput {
  readonly noteId: string;
  readonly color: HighlightColor;
  readonly startOffset: number;
  readonly endOffset: number;
}

export type HighlightOverlapPattern =
  "solid" | "hatched" | "crosshatch" | "multi";

export interface HighlightSegment {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly noteIds: readonly string[];
  readonly colors: readonly HighlightColor[];
  readonly count: number;
  readonly isOverlap: boolean;
  readonly pattern: HighlightOverlapPattern;
  readonly ariaLabel: string;
}

export type RelocationResult =
  | {
      readonly attachmentState: "Attached";
      readonly method: "exact-version-coordinates" | "unique-contextual-match";
      readonly anchor: Anchor;
    }
  | {
      readonly attachmentState: "Detached";
      readonly reason:
        | "invalid-anchor"
        | "unsupported-text-version"
        | "not-found"
        | "ambiguous-match"
        | "missing-context"
        | "context-mismatch";
      readonly candidateCount: number;
      readonly anchor: Anchor;
    };

export interface AnchoredRecord {
  readonly initialAnchor: Anchor;
  readonly anchor: Anchor;
}

export interface ReattachedRecord {
  readonly initialAnchor: Anchor;
  readonly anchor: Anchor;
  readonly attachmentState: "Attached";
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function assertNonNegativeInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      `${field} must be a non-negative integer`,
      { field },
    );
  }
}

export function isIndivisibleBlock(kind: BlockKind): boolean {
  return INDIVISIBLE_BLOCK_KINDS.has(kind);
}

/**
 * Counts Unicode code points (scalar values when well-formed) without normalizing NFC/NFD.
 */
export function countCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (
      isHighSurrogate(unit) &&
      i + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      i++;
    }
    count++;
  }
  return count;
}

/**
 * Converts a zero-based UTF-16 code-unit offset to a Unicode code-point offset.
 * Rejects negative, out-of-bounds, and surrogate-splitting offsets.
 */
export function utf16OffsetToCodePoint(
  text: string,
  utf16Offset: number,
): number {
  assertNonNegativeInteger(utf16Offset, "utf16Offset");
  if (utf16Offset > text.length) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      "UTF-16 offset exceeds text length",
      { field: "utf16Offset" },
    );
  }
  if (
    utf16Offset > 0 &&
    utf16Offset < text.length &&
    isHighSurrogate(text.charCodeAt(utf16Offset - 1)) &&
    isLowSurrogate(text.charCodeAt(utf16Offset))
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.SURROGATE_SPLIT,
      "UTF-16 offset splits a surrogate pair",
      { field: "utf16Offset" },
    );
  }
  let cp = 0;
  for (let i = 0; i < utf16Offset; i++) {
    const unit = text.charCodeAt(i);
    if (
      isHighSurrogate(unit) &&
      i + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      i++;
    }
    cp++;
  }
  return cp;
}

/**
 * Converts a zero-based Unicode code-point offset to a UTF-16 code-unit offset.
 * Rejects negative and out-of-bounds offsets.
 */
export function codePointToUtf16Offset(
  text: string,
  codePointOffset: number,
): number {
  assertNonNegativeInteger(codePointOffset, "codePointOffset");
  let utf16 = 0;
  let cp = 0;
  while (cp < codePointOffset) {
    if (utf16 >= text.length) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_COORDINATE,
        "Code point offset exceeds text length",
        { field: "codePointOffset" },
      );
    }
    const unit = text.charCodeAt(utf16);
    if (
      isHighSurrogate(unit) &&
      utf16 + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(utf16 + 1))
    ) {
      utf16 += 2;
    } else {
      utf16 += 1;
    }
    cp++;
  }
  return utf16;
}

export function utf16RangeToCodePointRange(
  text: string,
  startUtf16: number,
  endUtf16: number,
): readonly [number, number] {
  const startCp = utf16OffsetToCodePoint(text, startUtf16);
  const endCp = utf16OffsetToCodePoint(text, endUtf16);
  if (endCp < startCp) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      "Range end offset must be >= start offset",
      { field: "endUtf16" },
    );
  }
  return [startCp, endCp];
}

export function codePointRangeToUtf16Range(
  text: string,
  startCp: number,
  endCp: number,
): readonly [number, number] {
  assertNonNegativeInteger(startCp, "startOffset");
  assertNonNegativeInteger(endCp, "endOffset");
  if (endCp < startCp) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      "Range end offset must be >= start offset",
      { field: "endOffset" },
    );
  }
  const startUtf16 = codePointToUtf16Offset(text, startCp);
  const endUtf16 = codePointToUtf16Offset(text, endCp);
  return [startUtf16, endUtf16];
}

export function sliceByCodePoints(
  text: string,
  startCp: number,
  endCp: number,
): string {
  const [startUtf16, endUtf16] = codePointRangeToUtf16Range(
    text,
    startCp,
    endCp,
  );
  return text.slice(startUtf16, endUtf16);
}

function isInlineWhitespace(ch: string): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\f" ||
    ch === "\v"
  );
}

/**
 * Collapses ordinary inline whitespace and soft wraps to a single ASCII space
 * while preserving combining characters and NFC/NFD sequences verbatim.
 */
export function normalizeInlineProse(raw: string): string {
  return raw.replace(/[ \t\n\r\f\v]+/g, " ").trim();
}

/**
 * Preserves explicit hard breaks as single LF while collapsing inline whitespace
 * within each line.
 */
export function normalizeProseWithHardBreaks(lines: readonly string[]): string {
  return lines.map((line) => normalizeInlineProse(line)).join("\n");
}

/**
 * Preserves code indentation and Unicode sequences while normalizing CRLF/CR to LF.
 */
export function normalizeCodeText(raw: string): string {
  return raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

/**
 * Joins ordered blocks with exactly one LF character.
 */
export function joinCanonicalBlocks(
  blocks: readonly { readonly text: string }[],
): string {
  return blocks.map((b) => b.text).join("\n");
}

function isIgnoredElement(node: CoordinateElementNode): boolean {
  const attrs = node.attrs;
  if (!attrs || !Object.hasOwn(attrs, "data-grove-ignore")) return false;
  const val = attrs["data-grove-ignore"];
  return val !== "false";
}

function pathsEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Extracts canonical text and bidirectional rendered-node offset mappings from
 * a lightweight DOM node tree using the shared data-grove-ignore exclusion rule.
 */
export function extractBlockTextMap(
  root: CoordinateNode,
  blockKind: BlockKind,
): BlockTextMap {
  if (isIndivisibleBlock(blockKind)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INDIVISIBLE_BLOCK_OFFSET,
      `Block kind '${blockKind}' is indivisible and has no character offsets`,
      { field: "blockKind" },
    );
  }
  const isCode = blockKind === "code";
  const entries: MappedCodePoint[] = [];
  let pendingSpace: {
    nodePath: readonly number[];
    rawUtf16Start: number;
    rawUtf16End: number;
  } | null = null;
  let atLineStart = true;

  function emitChar(
    char: string,
    nodePath: readonly number[],
    rawUtf16Start: number,
    rawUtf16End: number,
  ): void {
    entries.push({
      cpIndex: entries.length,
      nodePath,
      rawUtf16Start,
      rawUtf16End,
      char,
    });
  }

  function flushPendingSpace(): void {
    if (pendingSpace !== null && !atLineStart) {
      emitChar(
        " ",
        pendingSpace.nodePath,
        pendingSpace.rawUtf16Start,
        pendingSpace.rawUtf16End,
      );
      atLineStart = false;
    }
    pendingSpace = null;
  }

  function walk(node: CoordinateNode, nodePath: readonly number[]): void {
    if (node.kind === "element") {
      if (isIgnoredElement(node)) {
        return;
      }
      if (!isCode && node.tag.toLowerCase() === "br") {
        // Hard break discards trailing inline whitespace before LF.
        pendingSpace = null;
        emitChar("\n", nodePath, 0, 0);
        atLineStart = true;
        return;
      }
      for (let i = 0; i < node.children.length; i++) {
        walk(node.children[i]!, [...nodePath, i]);
      }
      return;
    }

    const text = node.value;
    for (let i = 0; i < text.length;) {
      const unit = text.charCodeAt(i);
      const isPair =
        isHighSurrogate(unit) &&
        i + 1 < text.length &&
        isLowSurrogate(text.charCodeAt(i + 1));
      const nextIdx = isPair ? i + 2 : i + 1;
      const ch = text.slice(i, nextIdx);

      if (isCode) {
        if (ch === "\r") {
          const isCrlf = i + 1 < text.length && text.charCodeAt(i + 1) === 0x0a;
          emitChar("\n", nodePath, i, isCrlf ? i + 2 : i + 1);
          i = isCrlf ? i + 2 : i + 1;
          continue;
        }
        emitChar(ch, nodePath, i, nextIdx);
        i = nextIdx;
        continue;
      }

      if (isInlineWhitespace(ch)) {
        if (!atLineStart && pendingSpace === null) {
          pendingSpace = {
            nodePath,
            rawUtf16Start: i,
            rawUtf16End: nextIdx,
          };
        } else if (
          pendingSpace !== null &&
          pathsEqual(pendingSpace.nodePath, nodePath)
        ) {
          pendingSpace = {
            nodePath,
            rawUtf16Start: pendingSpace.rawUtf16Start,
            rawUtf16End: nextIdx,
          };
        }
        i = nextIdx;
        continue;
      }

      flushPendingSpace();
      emitChar(ch, nodePath, i, nextIdx);
      atLineStart = false;
      i = nextIdx;
    }
  }

  walk(root, []);

  // Trailing whitespace stays un-emitted because flushPendingSpace only runs before non-space chars.
  const canonicalText = entries.map((e) => e.char).join("");
  return {
    blockKind,
    canonicalText,
    codePointLength: entries.length,
    entries,
  };
}

function getNodeByPath(
  root: CoordinateNode,
  nodePath: readonly number[],
): CoordinateNode | undefined {
  let current: CoordinateNode | undefined = root;
  for (const idx of nodePath) {
    if (!current || current.kind !== "element") return undefined;
    if (isIgnoredElement(current)) return undefined;
    current = current.children[idx];
  }
  return current;
}

/**
 * Maps a raw UTF-16 offset within a rendered text node to a canonical code-point
 * offset in BlockTextMap. Rejects offsets inside data-grove-ignore subtrees or
 * splitting surrogate pairs.
 */
export function mapNodeOffsetToCodePoint(
  root: CoordinateNode,
  map: BlockTextMap,
  nodePath: readonly number[],
  utf16Offset: number,
): number {
  assertNonNegativeInteger(utf16Offset, "utf16Offset");
  const target = getNodeByPath(root, nodePath);
  if (!target || target.kind !== "text") {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      "Target node path is missing or excluded by data-grove-ignore",
      { field: "nodePath" },
    );
  }
  // Check surrogate boundary and bounds on the raw text node first.
  utf16OffsetToCodePoint(target.value, utf16Offset);

  const cmpPath = (a: readonly number[], b: readonly number[]): number => {
    const min = Math.min(a.length, b.length);
    for (let i = 0; i < min; i++) {
      if (a[i]! !== b[i]!) return a[i]! - b[i]!;
    }
    return a.length - b.length;
  };

  for (const entry of map.entries) {
    const ord = cmpPath(entry.nodePath, nodePath);
    if (ord > 0) return entry.cpIndex;
    if (ord === 0 && entry.rawUtf16Start >= utf16Offset) {
      return entry.cpIndex;
    }
  }
  return map.codePointLength;
}

/**
 * Maps a canonical code-point offset back to a raw node path and UTF-16 offset.
 */
export function mapCodePointToNodeOffset(
  map: BlockTextMap,
  codePointOffset: number,
): RawPosition {
  assertNonNegativeInteger(codePointOffset, "codePointOffset");
  if (codePointOffset > map.codePointLength) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_COORDINATE,
      "Code point offset exceeds canonical block length",
      { field: "codePointOffset" },
    );
  }
  if (codePointOffset < map.codePointLength) {
    const entry = map.entries[codePointOffset]!;
    return { nodePath: entry.nodePath, utf16Offset: entry.rawUtf16Start };
  }
  if (map.entries.length === 0) {
    return { nodePath: [], utf16Offset: 0 };
  }
  const last = map.entries[map.entries.length - 1]!;
  return { nodePath: last.nodePath, utf16Offset: last.rawUtf16End };
}

/**
 * Creates a whole-block anchor without character offsets for indivisible blocks
 * (display math, figures, Mermaid diagrams).
 */
export function createWholeBlockAnchor(input: {
  readonly contentVersion: string;
  readonly blockId: string;
  readonly blockKind: IndivisibleBlockKind;
  readonly headingPath?: readonly string[];
  readonly textVersion?: string;
}): Anchor {
  const base: Anchor = {
    scope: "block",
    contentVersion: input.contentVersion,
    textVersion: input.textVersion ?? TEXT_VERSION,
    startBlockId: input.blockId,
    endBlockId: input.blockId,
  };
  if (input.headingPath !== undefined) {
    return { ...base, headingPath: [...input.headingPath] };
  }
  return base;
}

export function validateAnchor(
  anchor: Anchor,
  blockKinds?: ReadonlyMap<string, BlockKind>,
): Anchor {
  if (anchor.textVersion !== TEXT_VERSION) {
    throw new GroveError(
      GROVE_ERROR_CODES.UNSUPPORTED_TEXT_VERSION,
      `Unsupported textVersion '${anchor.textVersion}'`,
      { field: "textVersion" },
    );
  }
  if (anchor.scope === "block") {
    if (anchor.startOffset !== undefined || anchor.endOffset !== undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.INDIVISIBLE_BLOCK_OFFSET,
        "Block anchors must never fabricate character offsets",
        { field: "anchor" },
      );
    }
    if (!anchor.startBlockId || anchor.startBlockId.length === 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_ANCHOR,
        "Block anchor requires startBlockId",
        { field: "startBlockId" },
      );
    }
    return anchor;
  }
  if (anchor.scope === "selection") {
    if (
      !anchor.startBlockId ||
      !anchor.endBlockId ||
      anchor.startOffset === undefined ||
      anchor.endOffset === undefined ||
      anchor.selectedText === undefined ||
      anchor.selectedText.length === 0
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_ANCHOR,
        "Selection anchor requires boundary blocks, offsets, and non-empty selectedText",
        { field: "anchor" },
      );
    }
    assertNonNegativeInteger(anchor.startOffset, "startOffset");
    assertNonNegativeInteger(anchor.endOffset, "endOffset");
    if (
      anchor.startBlockId === anchor.endBlockId &&
      anchor.endOffset <= anchor.startOffset
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_COORDINATE,
        "Single-block selection requires endOffset > startOffset",
        { field: "endOffset" },
      );
    }
    if (blockKinds) {
      const startKind = blockKinds.get(anchor.startBlockId);
      const endKind = blockKinds.get(anchor.endBlockId);
      if (
        (startKind !== undefined && isIndivisibleBlock(startKind)) ||
        (endKind !== undefined && isIndivisibleBlock(endKind))
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.INDIVISIBLE_BLOCK_OFFSET,
          "Cannot fabricate character offsets on indivisible block kind",
          { field: "startBlockId" },
        );
      }
    }
  }
  return anchor;
}

export function validateHighlightColor(input: {
  readonly category: NoteCategory;
  readonly anchor: Anchor;
  readonly highlightColor: string | undefined;
}): void {
  if (input.highlightColor === undefined) return;
  if (!HIGHLIGHT_COLOR_SET.has(input.highlightColor)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_HIGHLIGHT_COLOR,
      "Invalid highlightColor; expected Yellow, Green, Blue, or Purple",
      { field: "highlightColor" },
    );
  }
  const hasEvidence =
    input.anchor.scope === "selection" &&
    typeof input.anchor.startBlockId === "string" &&
    input.anchor.startBlockId.length > 0 &&
    typeof input.anchor.selectedText === "string" &&
    input.anchor.selectedText.length > 0;
  if (input.category !== "Bookmark" || !hasEvidence) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_HIGHLIGHT_COLOR,
      "highlightColor is allowed only on a selection Bookmark with nonempty evidence",
      { field: "highlightColor" },
    );
  }
}

function overlapPattern(count: number): HighlightOverlapPattern {
  if (count <= 1) return "solid";
  if (count === 2) return "hatched";
  if (count === 3) return "crosshatch";
  return "multi";
}

/**
 * Sweep-line interval partitioning for overlapping highlights within a block.
 * Emits atomic non-overlapping segments carrying non-color overlap metadata
 * (count, sorted noteIds, pattern, and accessible label).
 */
export function computeHighlightSegments(
  highlights: readonly HighlightInput[],
): HighlightSegment[] {
  if (highlights.length === 0) return [];
  const points = new Set<number>();
  for (const h of highlights) {
    assertNonNegativeInteger(h.startOffset, "startOffset");
    assertNonNegativeInteger(h.endOffset, "endOffset");
    if (h.endOffset <= h.startOffset) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_COORDINATE,
        "Highlight interval requires endOffset > startOffset",
        { field: "endOffset" },
      );
    }
    if (!HIGHLIGHT_COLOR_SET.has(h.color)) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_HIGHLIGHT_COLOR,
        "Invalid highlightColor",
        { field: "color" },
      );
    }
    points.add(h.startOffset);
    points.add(h.endOffset);
  }

  const sortedPoints = [...points].sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];

  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const start = sortedPoints[i]!;
    const end = sortedPoints[i + 1]!;
    const active = highlights
      .filter((h) => h.startOffset <= start && h.endOffset >= end)
      .sort((a, b) => compareCodeUnits(a.noteId, b.noteId));
    if (active.length === 0) continue;

    const noteIds = active.map((h) => h.noteId);
    const colors = active.map((h) => h.color);
    const count = active.length;
    const isOverlap = count > 1;
    const ariaLabel = isOverlap
      ? `${String(count)} overlapping highlights: ${noteIds.join(", ")}`
      : `1 highlight: ${noteIds[0]!}`;

    segments.push({
      startOffset: start,
      endOffset: end,
      noteIds,
      colors,
      count,
      isOverlap,
      pattern: overlapPattern(count),
      ariaLabel,
    });
  }

  return segments;
}

interface JoinedTextCorpus {
  readonly text: string;
  readonly blockSpans: readonly {
    readonly block: CanonicalBlock;
    readonly startCp: number;
    readonly endCp: number;
  }[];
}

function buildJoinedCorpus(
  blocks: readonly CanonicalBlock[],
): JoinedTextCorpus {
  const addressable = [...blocks]
    .filter((b) => !isIndivisibleBlock(b.kind))
    .sort((a, b) => a.order - b.order);
  const parts: string[] = [];
  const blockSpans: {
    block: CanonicalBlock;
    startCp: number;
    endCp: number;
  }[] = [];
  let cursorCp = 0;
  for (let i = 0; i < addressable.length; i++) {
    const block = addressable[i]!;
    if (i > 0) {
      parts.push("\n");
      cursorCp += 1;
    }
    const len = countCodePoints(block.text);
    blockSpans.push({ block, startCp: cursorCp, endCp: cursorCp + len });
    parts.push(block.text);
    cursorCp += len;
  }
  return { text: parts.join(""), blockSpans };
}

function locateBlockOffset(
  corpus: JoinedTextCorpus,
  globalCp: number,
  isEnd: boolean,
): { readonly blockId: string; readonly offsetCp: number } | undefined {
  for (const span of corpus.blockSpans) {
    if (isEnd) {
      if (globalCp >= span.startCp && globalCp <= span.endCp) {
        return {
          blockId: span.block.blockId,
          offsetCp: globalCp - span.startCp,
        };
      }
    } else if (globalCp >= span.startCp && globalCp < span.endCp) {
      return {
        blockId: span.block.blockId,
        offsetCp: globalCp - span.startCp,
      };
    }
  }
  return undefined;
}

function sliceBlocksSelection(
  blocks: readonly CanonicalBlock[],
  startBlockId: string,
  endBlockId: string,
  startOffset: number,
  endOffset: number,
): string | undefined {
  const sorted = [...blocks].sort((a, b) => a.order - b.order);
  const startIdx = sorted.findIndex((b) => b.blockId === startBlockId);
  const endIdx = sorted.findIndex((b) => b.blockId === endBlockId);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return undefined;

  try {
    if (startIdx === endIdx) {
      const blk = sorted[startIdx]!;
      if (isIndivisibleBlock(blk.kind)) return undefined;
      return sliceByCodePoints(blk.text, startOffset, endOffset);
    }
    const pieces: string[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const blk = sorted[i]!;
      if (isIndivisibleBlock(blk.kind)) return undefined;
      const len = countCodePoints(blk.text);
      if (i === startIdx) {
        pieces.push(sliceByCodePoints(blk.text, startOffset, len));
      } else if (i === endIdx) {
        pieces.push(sliceByCodePoints(blk.text, 0, endOffset));
      } else {
        pieces.push(blk.text);
      }
    }
    return pieces.join("\n");
  } catch {
    return undefined;
  }
}

function cloneAnchor(anchor: Anchor): Anchor {
  const out: Anchor = {
    scope: anchor.scope,
    contentVersion: anchor.contentVersion,
    textVersion: anchor.textVersion,
    ...(anchor.headingPath !== undefined
      ? { headingPath: [...anchor.headingPath] }
      : {}),
    ...(anchor.startBlockId !== undefined
      ? { startBlockId: anchor.startBlockId }
      : {}),
    ...(anchor.endBlockId !== undefined
      ? { endBlockId: anchor.endBlockId }
      : {}),
    ...(anchor.startOffset !== undefined
      ? { startOffset: anchor.startOffset }
      : {}),
    ...(anchor.endOffset !== undefined ? { endOffset: anchor.endOffset } : {}),
    ...(anchor.selectedText !== undefined
      ? { selectedText: anchor.selectedText }
      : {}),
    ...(anchor.prefixContext !== undefined
      ? { prefixContext: anchor.prefixContext }
      : {}),
    ...(anchor.suffixContext !== undefined
      ? { suffixContext: anchor.suffixContext }
      : {}),
  };
  return out;
}

/**
 * Deterministic relocation for selection anchors:
 * 1. When contentVersion matches, verify original block IDs and code-point offsets first.
 * 2. After content changes, require a unique contextual match across blocks.
 * 3. On deletion, missing context, mismatch, or ambiguity (e.g. duplicate identical text
 *    sharing identical short context), return Detached without guessing.
 */
export function relocateSelectionAnchor(
  anchor: Anchor,
  currentContentVersion: string,
  blocks: readonly CanonicalBlock[],
): RelocationResult {
  if (anchor.textVersion !== TEXT_VERSION) {
    return {
      attachmentState: "Detached",
      reason: "unsupported-text-version",
      candidateCount: 0,
      anchor: cloneAnchor(anchor),
    };
  }
  if (
    anchor.scope !== "selection" ||
    !anchor.startBlockId ||
    !anchor.endBlockId ||
    anchor.startOffset === undefined ||
    anchor.endOffset === undefined ||
    !anchor.selectedText
  ) {
    return {
      attachmentState: "Detached",
      reason: "invalid-anchor",
      candidateCount: 0,
      anchor: cloneAnchor(anchor),
    };
  }

  // Step 1: exact same-version verification first.
  if (anchor.contentVersion === currentContentVersion) {
    const exactSlice = sliceBlocksSelection(
      blocks,
      anchor.startBlockId,
      anchor.endBlockId,
      anchor.startOffset,
      anchor.endOffset,
    );
    if (exactSlice === anchor.selectedText) {
      return {
        attachmentState: "Attached",
        method: "exact-version-coordinates",
        anchor: cloneAnchor(anchor),
      };
    }
  }

  // Step 2: contextual search across ordered text-addressable blocks.
  const corpus = buildJoinedCorpus(blocks);
  const needle = anchor.selectedText;
  const prefix = anchor.prefixContext ?? "";
  const suffix = anchor.suffixContext ?? "";

  const literalMatches: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= corpus.text.length - needle.length) {
    const idx = corpus.text.indexOf(needle, searchFrom);
    if (idx === -1) break;
    literalMatches.push(idx);
    searchFrom = idx + 1;
  }

  if (literalMatches.length === 0) {
    return {
      attachmentState: "Detached",
      reason: "not-found",
      candidateCount: 0,
      anchor: cloneAnchor(anchor),
    };
  }

  if (prefix.length === 0 && suffix.length === 0) {
    return {
      attachmentState: "Detached",
      reason: literalMatches.length > 1 ? "ambiguous-match" : "missing-context",
      candidateCount: literalMatches.length,
      anchor: cloneAnchor(anchor),
    };
  }

  const contextualMatches = literalMatches.filter((idx) => {
    const before = corpus.text.slice(Math.max(0, idx - prefix.length), idx);
    const afterStart = idx + needle.length;
    const after = corpus.text.slice(afterStart, afterStart + suffix.length);
    return (
      (prefix.length === 0 || before === prefix) &&
      (suffix.length === 0 || after === suffix)
    );
  });

  if (contextualMatches.length === 0) {
    return {
      attachmentState: "Detached",
      reason: "context-mismatch",
      candidateCount: 0,
      anchor: cloneAnchor(anchor),
    };
  }
  if (contextualMatches.length > 1) {
    return {
      attachmentState: "Detached",
      reason: "ambiguous-match",
      candidateCount: contextualMatches.length,
      anchor: cloneAnchor(anchor),
    };
  }

  const matchUtf16Start = contextualMatches[0]!;
  const matchUtf16End = matchUtf16Start + needle.length;
  const globalStartCp = utf16OffsetToCodePoint(corpus.text, matchUtf16Start);
  const globalEndCp = utf16OffsetToCodePoint(corpus.text, matchUtf16End);
  const startLoc = locateBlockOffset(corpus, globalStartCp, false);
  const endLoc = locateBlockOffset(corpus, globalEndCp, true);
  if (!startLoc || !endLoc) {
    return {
      attachmentState: "Detached",
      reason: "not-found",
      candidateCount: 0,
      anchor: cloneAnchor(anchor),
    };
  }

  const relocated: Anchor = {
    ...cloneAnchor(anchor),
    contentVersion: currentContentVersion,
    startBlockId: startLoc.blockId,
    endBlockId: endLoc.blockId,
    startOffset: startLoc.offsetCp,
    endOffset: endLoc.offsetCp,
  };
  return {
    attachmentState: "Attached",
    method: "unique-contextual-match",
    anchor: relocated,
  };
}

/**
 * Manually reattaches a record's current anchor while keeping initialAnchor immutable.
 */
export function manualReattachAnchor(
  record: AnchoredRecord,
  newAnchor: Anchor,
  blockKinds?: ReadonlyMap<string, BlockKind>,
): ReattachedRecord {
  validateAnchor(newAnchor, blockKinds);
  return {
    initialAnchor: cloneAnchor(record.initialAnchor),
    anchor: cloneAnchor(newAnchor),
    attachmentState: "Attached",
  };
}
