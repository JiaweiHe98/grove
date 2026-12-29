import { describe, expect, test } from "vitest";
import {
  TEXT_VERSION,
  codePointRangeToUtf16Range,
  computeHighlightSegments,
  countCodePoints,
  createWholeBlockAnchor,
  extractBlockTextMap,
  joinCanonicalBlocks,
  manualReattachAnchor,
  mapCodePointToNodeOffset,
  mapNodeOffsetToCodePoint,
  normalizeCodeText,
  normalizeInlineProse,
  normalizeProseWithHardBreaks,
  relocateSelectionAnchor,
  sliceByCodePoints,
  utf16OffsetToCodePoint,
  utf16RangeToCodePointRange,
  validateAnchor,
  validateHighlightColor,
  type CoordinateNode,
} from "./coordinates.js";
import { GROVE_ERROR_CODES, GroveError } from "./errors.js";
import { sha256Prefixed } from "./hash.js";

describe("core/coordinates", () => {
  test("handles CJK + emoji surrogate pairs and rejects invalid offsets", () => {
    const text = "甲😀乙";
    expect(countCodePoints(text)).toBe(3);
    expect(text.length).toBe(4);
    expect(sliceByCodePoints(text, 0, 1)).toBe("甲");
    expect(sliceByCodePoints(text, 1, 2)).toBe("😀");
    expect(sliceByCodePoints(text, 2, 3)).toBe("乙");
    expect(codePointRangeToUtf16Range(text, 2, 3)).toEqual([3, 4]);
    expect(utf16RangeToCodePointRange(text, 3, 4)).toEqual([2, 3]);

    expect(() => utf16OffsetToCodePoint(text, 2)).toThrow(GroveError);
    try {
      utf16RangeToCodePointRange(text, 1, 2);
    } catch (err) {
      expect((err as GroveError).code).toBe(GROVE_ERROR_CODES.SURROGATE_SPLIT);
    }
    expect(() => codePointRangeToUtf16Range(text, 2, 1)).toThrow(GroveError);
    expect(() => codePointRangeToUtf16Range(text, -1, 1)).toThrow(GroveError);
    expect(() => codePointRangeToUtf16Range(text, 0, 4)).toThrow(GroveError);
  });

  test("preserves NFD vs NFC combining sequences verbatim", () => {
    const nfd = "e\u0301cole";
    const nfc = "école";
    expect(countCodePoints(nfd)).toBe(6);
    expect(sliceByCodePoints(nfd, 0, 2)).toBe("e\u0301");
    expect(countCodePoints(nfc)).toBe(5);
    expect(sliceByCodePoints(nfc, 0, 1)).toBe("é");
  });

  test("normalizes prose, hard breaks, code, and block joins", () => {
    expect(normalizeInlineProse("  hello \t\n  world  ")).toBe("hello world");
    expect(normalizeProseWithHardBreaks(["line  one", "line\ttwo"])).toBe(
      "line one\nline two",
    );
    expect(normalizeCodeText("  a\r\n\tb\rc")).toBe("  a\n\tb\nc");
    expect(joinCanonicalBlocks([{ text: "one" }, { text: "two" }])).toBe(
      "one\ntwo",
    );
  });

  test("ignores all 6 data-grove-ignore element types with zero offset skew", () => {
    const tree: CoordinateNode = {
      kind: "element",
      tag: "p",
      children: [
        {
          kind: "element",
          tag: "nav",
          attrs: { "data-grove-ignore": "", "data-role": "navigation-chrome" },
          children: [{ kind: "text", value: "NAV" }],
        },
        {
          kind: "element",
          tag: "span",
          attrs: { "data-grove-ignore": "", "data-role": "code-line-numbers" },
          children: [{ kind: "text", value: "12" }],
        },
        {
          kind: "element",
          tag: "button",
          attrs: { "data-grove-ignore": "", "data-role": "copy-buttons" },
          children: [{ kind: "text", value: "Copy" }],
        },
        { kind: "text", value: "甲" },
        {
          kind: "element",
          tag: "span",
          attrs: {
            "data-grove-ignore": "",
            "data-role": "highlight-markers-and-pins",
          },
          children: [{ kind: "text", value: "[1]" }],
        },
        {
          kind: "element",
          tag: "span",
          attrs: {
            "data-grove-ignore": "",
            "data-role": "katex-assistive-mathml",
          },
          children: [{ kind: "text", value: "ASSIST" }],
        },
        { kind: "text", value: "😀乙" },
        {
          kind: "element",
          tag: "a",
          attrs: {
            "data-grove-ignore": "",
            "data-role": "footnote-return-links",
          },
          children: [{ kind: "text", value: "↩" }],
        },
      ],
    };

    const map = extractBlockTextMap(tree, "paragraph");
    expect(map.canonicalText).toBe("甲😀乙");
    expect(map.codePointLength).toBe(3);
    expect(mapNodeOffsetToCodePoint(tree, map, [6], 2)).toBe(2);
    expect(mapCodePointToNodeOffset(map, 2)).toEqual({
      nodePath: [6],
      utf16Offset: 2,
    });
    expect(() => mapNodeOffsetToCodePoint(tree, map, [1, 0], 0)).toThrow(
      GroveError,
    );
  });

  test("enforces indivisible whole-block anchors and highlightColor rules", () => {
    const cv = sha256Prefixed("v1");
    for (const kind of ["display-math", "figure", "mermaid-diagram"] as const) {
      const anchor = createWholeBlockAnchor({
        contentVersion: cv,
        blockId: "blk-fig-1",
        blockKind: kind,
      });
      expect(validateAnchor(anchor)).toEqual(anchor);
      expect(() => validateAnchor({ ...anchor, startOffset: 0 })).toThrow(
        GroveError,
      );
      expect(() =>
        extractBlockTextMap({ kind: "text", value: "x" }, kind),
      ).toThrow(GroveError);
    }

    const selection = {
      scope: "selection" as const,
      contentVersion: cv,
      textVersion: TEXT_VERSION,
      startBlockId: "blk-1",
      endBlockId: "blk-1",
      startOffset: 0,
      endOffset: 3,
      selectedText: "abc",
    };
    expect(() =>
      validateHighlightColor({
        category: "Bookmark",
        anchor: selection,
        highlightColor: "Yellow",
      }),
    ).not.toThrow();
    expect(() =>
      validateHighlightColor({
        category: "Question",
        anchor: selection,
        highlightColor: "Yellow",
      }),
    ).toThrow(GroveError);
    expect(() =>
      validateHighlightColor({
        category: "Bookmark",
        anchor: {
          scope: "article",
          contentVersion: cv,
          textVersion: TEXT_VERSION,
        },
        highlightColor: "Green",
      }),
    ).toThrow(GroveError);
  });

  test("partitions overlapping highlights via sweep-line with non-color metadata", () => {
    const segments = computeHighlightSegments([
      { noteId: "n-b", color: "Blue", startOffset: 2, endOffset: 8 },
      { noteId: "n-a", color: "Yellow", startOffset: 0, endOffset: 5 },
      { noteId: "n-c", color: "Purple", startOffset: 3, endOffset: 5 },
    ]);
    expect(segments).toEqual([
      {
        startOffset: 0,
        endOffset: 2,
        noteIds: ["n-a"],
        colors: ["Yellow"],
        count: 1,
        isOverlap: false,
        pattern: "solid",
        ariaLabel: "1 highlight: n-a",
      },
      {
        startOffset: 2,
        endOffset: 3,
        noteIds: ["n-a", "n-b"],
        colors: ["Yellow", "Blue"],
        count: 2,
        isOverlap: true,
        pattern: "hatched",
        ariaLabel: "2 overlapping highlights: n-a, n-b",
      },
      {
        startOffset: 3,
        endOffset: 5,
        noteIds: ["n-a", "n-b", "n-c"],
        colors: ["Yellow", "Blue", "Purple"],
        count: 3,
        isOverlap: true,
        pattern: "crosshatch",
        ariaLabel: "3 overlapping highlights: n-a, n-b, n-c",
      },
      {
        startOffset: 5,
        endOffset: 8,
        noteIds: ["n-b"],
        colors: ["Blue"],
        count: 1,
        isOverlap: false,
        pattern: "solid",
        ariaLabel: "1 highlight: n-b",
      },
    ]);
  });

  test("relocates unique contextual matches, detaches duplicates/deletions, and keeps initialAnchor immutable", () => {
    const v1 = sha256Prefixed("v1");
    const v2 = sha256Prefixed("v2");
    const initial = {
      scope: "selection" as const,
      contentVersion: v1,
      textVersion: TEXT_VERSION,
      startBlockId: "blk-1",
      endBlockId: "blk-1",
      startOffset: 8,
      endOffset: 17,
      selectedText: "slit beam",
      prefixContext: "primary ",
      suffixContext: " enters",
    };

    const moved = relocateSelectionAnchor(initial, v2, [
      { blockId: "blk-0", kind: "paragraph", order: 0, text: "New preamble." },
      {
        blockId: "blk-9",
        kind: "paragraph",
        order: 1,
        text: "The primary slit beam enters straight.",
      },
    ]);
    expect(moved.attachmentState).toBe("Attached");
    if (moved.attachmentState === "Attached") {
      expect(moved.method).toBe("unique-contextual-match");
      expect(moved.anchor.startBlockId).toBe("blk-9");
      expect(moved.anchor.startOffset).toBe(12);
      expect(moved.anchor.endOffset).toBe(21);
    }

    // Ambiguous duplicate identical text sharing identical short context
    const dupAnchor = {
      scope: "selection" as const,
      contentVersion: v1,
      textVersion: TEXT_VERSION,
      startBlockId: "blk-1",
      endBlockId: "blk-1",
      startOffset: 0,
      endOffset: 16,
      selectedText: "The slit widens.",
      prefixContext: "",
      suffixContext: "",
    };
    const dupResult = relocateSelectionAnchor(dupAnchor, v2, [
      {
        blockId: "blk-1",
        kind: "paragraph",
        order: 0,
        text: "The slit widens. The slit widens.",
      },
    ]);
    expect(dupResult.attachmentState).toBe("Detached");
    if (dupResult.attachmentState === "Detached") {
      expect(dupResult.reason).toBe("ambiguous-match");
      expect(dupResult.candidateCount).toBe(2);
    }

    const deleted = relocateSelectionAnchor(initial, v2, [
      {
        blockId: "blk-1",
        kind: "paragraph",
        order: 0,
        text: "Unrelated text.",
      },
    ]);
    expect(deleted.attachmentState).toBe("Detached");

    const ctxMismatchOnDuplicate = relocateSelectionAnchor(
      {
        ...dupAnchor,
        prefixContext: "nonexistent-prefix ",
        suffixContext: " nonexistent-suffix",
      },
      v2,
      [
        {
          blockId: "blk-1",
          kind: "paragraph",
          order: 0,
          text: "The slit widens. The slit widens.",
        },
      ],
    );
    expect(ctxMismatchOnDuplicate.attachmentState).toBe("Detached");
    if (ctxMismatchOnDuplicate.attachmentState === "Detached") {
      expect(ctxMismatchOnDuplicate.reason).toBe("context-mismatch");
      expect(ctxMismatchOnDuplicate.candidateCount).toBe(0);
    }

    const reattached = manualReattachAnchor(
      { initialAnchor: initial, anchor: dupAnchor },
      {
        scope: "selection",
        contentVersion: v2,
        textVersion: TEXT_VERSION,
        startBlockId: "blk-2",
        endBlockId: "blk-2",
        startOffset: 0,
        endOffset: 9,
        selectedText: "slit beam",
      },
    );
    expect(reattached.attachmentState).toBe("Attached");
    expect(reattached.initialAnchor).toEqual(initial);
    expect(reattached.anchor.startBlockId).toBe("blk-2");
  });
});
