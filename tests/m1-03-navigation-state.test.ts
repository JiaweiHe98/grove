import { describe, expect, test } from "vitest";
import {
  TEXT_VERSION,
  type CanonicalBlock,
  type SectionMappingEntry,
} from "../core/index.js";
import {
  MAX_RECENT_ENTRIES,
  computeDocumentProgressPercent,
  createMemoryStorage,
  createScopedStaticStore,
  createVisitSnapshotStore,
  mergeActiveReadingEvent,
  readAllReadingRecords,
  relocateReadingPoint,
  resolveFragmentTarget,
  resolveNavigationIntent,
  saveActiveReadingPoint,
  type ReadingAnchorPoint,
} from "../reader/index.js";

function makePoint(
  overrides: Partial<ReadingAnchorPoint> = {},
): ReadingAnchorPoint {
  return {
    articleId: "kb-lens-guide",
    contentVersion: "cv-1",
    textVersion: TEXT_VERSION,
    blockId: "blk-8",
    blockKind: "paragraph",
    headingPath: ["Collimation procedure"],
    headingAnchor: "collimation-procedure",
    codePointOffset: 0,
    viewportOffsetPx: 12,
    selectedSnippet: "Paragraph 8 traces a ray",
    prefixContext: "aligned optical rail. ",
    suffixContext: " bundle entering the syn",
    blockOrder: 8,
    totalBlocks: 11,
    actionSequence: 1,
    updatedAt: "2026-12-29T00:00:01.000Z",
    ...overrides,
  };
}

describe("M1-03 navigation intent & reading state", () => {
  test("D08: resolves ordinary, continue, explicit, and history intents as single positioning owners", () => {
    expect(
      resolveNavigationIntent({
        triggerIntentAttr: "ordinary",
        queryIntent: null,
        hash: "",
        isPopState: false,
        hasHistorySnapshot: false,
      }),
    ).toBe("ordinary");

    expect(
      resolveNavigationIntent({
        triggerIntentAttr: null,
        queryIntent: "continue",
        hash: "",
        isPopState: false,
        hasHistorySnapshot: false,
      }),
    ).toBe("continue");

    expect(
      resolveNavigationIntent({
        triggerIntentAttr: "continue",
        queryIntent: "continue",
        hash: "#field-check",
        isPopState: false,
        hasHistorySnapshot: false,
      }),
    ).toBe("explicit");

    expect(
      resolveNavigationIntent({
        triggerIntentAttr: null,
        queryIntent: null,
        hash: "#top",
        isPopState: false,
        hasHistorySnapshot: false,
      }),
    ).toBe("ordinary");

    expect(
      resolveNavigationIntent({
        triggerIntentAttr: null,
        queryIntent: "continue",
        hash: "#field-check",
        isPopState: true,
        hasHistorySnapshot: true,
      }),
    ).toBe("history");

    expect(
      resolveNavigationIntent({
        triggerIntentAttr: null,
        queryIntent: null,
        hash: "",
        isPopState: true,
        hasHistorySnapshot: false,
      }),
    ).toBe("ordinary");

    // Ordinary foreground opens write Recent/lastGroupVersions without creating active reading points.
    const store = createScopedStaticStore(
      { libraryId: "lib-alpha", scopeId: "full", mode: "static" },
      createMemoryStorage(),
    );
    store.recordForegroundDisplay("kb-aperture", "2026-12-29T00:00:00.000Z");
    expect(readAllReadingRecords(store)).toEqual({});
  });

  test("D09: separates continue (lastActivePoint) from farthestActivePoint with monotonic actionSequence and offset tie-breaker", () => {
    // Active reading reaches 80% (block 8 of 11 -> index 8/10 = 80%).
    const at80 = makePoint({
      blockId: "blk-8",
      blockOrder: 8,
      actionSequence: 10,
      updatedAt: "2026-12-29T00:01:00.000Z",
    });
    let rec = mergeActiveReadingEvent(null, at80);
    expect(computeDocumentProgressPercent(rec.farthestActivePoint)).toBe(80);
    expect(computeDocumentProgressPercent(rec.lastActivePoint)).toBe(80);

    // Backtrack to 30% with newer actionSequence updates continue, preserves farthest at 80%.
    const back30 = makePoint({
      blockId: "blk-3",
      blockOrder: 3,
      actionSequence: 11,
      updatedAt: "2026-12-29T00:02:00.000Z",
    });
    rec = mergeActiveReadingEvent(rec, back30);
    expect(computeDocumentProgressPercent(rec.lastActivePoint)).toBe(30);
    expect(computeDocumentProgressPercent(rec.farthestActivePoint)).toBe(80);

    // Out-of-order older actionSequence cannot overwrite newer lastActivePoint,
    // while a deeper same-session position still advances farthestActivePoint.
    const stale90 = makePoint({
      blockId: "blk-9",
      blockOrder: 9,
      actionSequence: 9,
      updatedAt: "2026-12-29T00:00:50.000Z",
    });
    rec = mergeActiveReadingEvent(rec, stale90);
    expect(computeDocumentProgressPercent(rec.lastActivePoint)).toBe(30);
    expect(computeDocumentProgressPercent(rec.farthestActivePoint)).toBe(90);

    // Same block + same codePointOffset uses more negative viewportOffsetPx as farther.
    const deeperInSameBlock = makePoint({
      blockId: "blk-9",
      blockOrder: 9,
      codePointOffset: 0,
      viewportOffsetPx: -120,
      actionSequence: 12,
      updatedAt: "2026-12-29T00:03:00.000Z",
    });
    rec = mergeActiveReadingEvent(rec, deeperInSameBlock);
    expect(rec.farthestActivePoint.viewportOffsetPx).toBe(-120);

    // Persisted through scoped store without losing separation.
    const store = createScopedStaticStore(
      { libraryId: "lib-alpha", scopeId: "full", mode: "static" },
      createMemoryStorage(),
    );
    saveActiveReadingPoint(store, at80);
    saveActiveReadingPoint(store, back30);
    const reloaded = readAllReadingRecords(store)["kb-lens-guide"]!;
    expect(computeDocumentProgressPercent(reloaded.lastActivePoint)).toBe(30);
    expect(computeDocumentProgressPercent(reloaded.farthestActivePoint)).toBe(
      80,
    );
  });

  test("D10: remaps uniquely shifted passage (80% -> 40%) and flags missing or ambiguous edits for relocation", () => {
    const saved = makePoint({
      contentVersion: "cv-old",
      blockId: "blk-8",
      blockOrder: 8,
      totalBlocks: 11,
      selectedSnippet: "unique optical passage",
      prefixContext: "before ",
      suffixContext: " after",
    });

    const shiftedBlocks: CanonicalBlock[] = [
      { blockId: "n-0", kind: "paragraph", order: 0, text: "Intro A" },
      { blockId: "n-1", kind: "paragraph", order: 1, text: "Intro B" },
      { blockId: "n-2", kind: "paragraph", order: 2, text: "Intro C" },
      { blockId: "n-3", kind: "paragraph", order: 3, text: "Intro D" },
      {
        blockId: "n-4",
        kind: "paragraph",
        order: 4,
        text: "Note before unique optical passage after edit.",
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        blockId: `n-${i + 5}`,
        kind: "paragraph" as const,
        order: i + 5,
        text: `Appended section ${i + 1}`,
      })),
    ];
    const headingMap = new Map([["n-4", "shifted-section"]]);
    const remapped = relocateReadingPoint(
      saved,
      shiftedBlocks,
      "cv-new",
      headingMap,
    );
    expect(remapped.status).toBe("remapped");
    expect(remapped.blockId).toBe("n-4");
    expect(remapped.headingAnchor).toBe("shifted-section");
    expect(remapped.notice).toContain("relocated");

    // Deleted passage -> needs-relocation (never forces old 80%).
    const deletedBlocks: CanonicalBlock[] = shiftedBlocks.filter(
      (b) => b.blockId !== "n-4",
    );
    const missing = relocateReadingPoint(saved, deletedBlocks, "cv-deleted");
    expect(missing.status).toBe("needs-relocation");
    expect(missing.blockId).toBeNull();
    expect(missing.viewportOffsetPx).toBe(0);

    // Duplicate ambiguous passage -> needs-relocation.
    const ambiguousBlocks: CanonicalBlock[] = [
      {
        blockId: "a-1",
        kind: "paragraph",
        order: 0,
        text: "before unique optical passage after",
      },
      {
        blockId: "a-2",
        kind: "paragraph",
        order: 1,
        text: "before unique optical passage after",
      },
    ];
    const ambiguous = relocateReadingPoint(
      saved,
      ambiguousBlocks,
      "cv-ambiguous",
    );
    expect(ambiguous.status).toBe("needs-relocation");
    expect(ambiguous.blockId).toBeNull();
  });

  test("D34: caps Recent at 100 entries on 101 foreground displays without evicting favorites, group versions, or reading points", () => {
    const store = createScopedStaticStore(
      { libraryId: "lib-alpha", scopeId: "full", mode: "static" },
      createMemoryStorage(),
    );
    store.setFavorite("kb-001", true, "2026-12-29T00:00:00.000Z");
    store.setLastGroupVersion("grp-dof", "kb-001");
    saveActiveReadingPoint(
      store,
      makePoint({ articleId: "kb-001", blockOrder: 5, actionSequence: 1 }),
    );

    for (let i = 1; i <= 101; i++) {
      const id = `kb-${String(i).padStart(3, "0")}`;
      store.recordForegroundDisplay(
        id,
        `2026-12-29T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
      );
    }

    const recent = store.readRecent();
    expect(recent).toHaveLength(MAX_RECENT_ENTRIES);
    expect(recent[0]?.articleId).toBe("kb-101");
    expect(recent.some((r) => r.articleId === "kb-001")).toBe(false);
    expect(store.isFavorite("kb-001")).toBe(true);
    expect(store.readLastGroupVersions()["grp-dof"]).toBe("kb-001");
    expect(
      readAllReadingRecords(store)["kb-001"]?.lastActivePoint.blockOrder,
    ).toBe(5);
  });

  test("isolates independent visit history snapshots for the same article and caps at 100", () => {
    const visits = createVisitSnapshotStore(
      { libraryId: "lib-alpha", scopeId: "full" },
      createMemoryStorage(),
    );
    visits.set({
      visitId: "visit-1",
      route: "/a/kb-lens-guide/",
      scrollTop: 240,
      anchorBlockId: "blk-2",
      anchorViewportOffsetPx: 10,
      sidebarScrollTop: 80,
      expandedCategories: ["optics"],
      focusMode: false,
      sidebarCollapsed: false,
      activeElementId: null,
      savedAt: "2026-12-29T00:01:00.000Z",
    });
    visits.set({
      visitId: "visit-2",
      route: "/a/kb-lens-guide/",
      scrollTop: 920,
      anchorBlockId: "blk-14",
      anchorViewportOffsetPx: -4,
      sidebarScrollTop: 150,
      expandedCategories: ["optics", "probability"],
      focusMode: true,
      sidebarCollapsed: false,
      activeElementId: "grove-focus-toggle",
      savedAt: "2026-12-29T00:02:00.000Z",
    });

    expect(visits.get("visit-1")?.scrollTop).toBe(240);
    expect(visits.get("visit-2")?.scrollTop).toBe(920);
    expect(visits.get("visit-2")?.focusMode).toBe(true);

    for (let i = 0; i < 105; i++) {
      visits.set({
        visitId: `cap-${String(i).padStart(3, "0")}`,
        route: `/a/art-${String(i)}/`,
        scrollTop: i,
        anchorBlockId: null,
        anchorViewportOffsetPx: 0,
        sidebarScrollTop: 0,
        expandedCategories: [],
        focusMode: false,
        sidebarCollapsed: false,
        activeElementId: null,
        savedAt: `2026-12-29T01:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
      });
    }
    expect(visits.get("visit-1")).toBeNull();
    expect(visits.get("cap-104")?.scrollTop).toBe(104);
  });

  test("D25: resolves exact heading, explicit sectionMappings, and missing fallback notice", () => {
    const anchors = ["collimation-procedure", "field-check", "条件概率"];
    const mappings: SectionMappingEntry[] = [
      {
        articleId: "kb-lens-guide",
        oldFragment: "legacy-check",
        newFragment: "field-check",
        confirmationBasis: "explicit-author-mapping",
      },
    ];

    expect(resolveFragmentTarget("#field-check", anchors, mappings)).toEqual({
      status: "exact",
      targetAnchor: "field-check",
      notice: null,
    });
    expect(resolveFragmentTarget("#legacy-check", anchors, mappings)).toEqual({
      status: "mapped",
      targetAnchor: "field-check",
      notice: null,
    });
    expect(
      resolveFragmentTarget(
        "#%E6%9D%A1%E4%BB%B6%E6%A6%82%E7%8E%87",
        anchors,
        mappings,
      ),
    ).toEqual({
      status: "exact",
      targetAnchor: "条件概率",
      notice: null,
    });
    const missing = resolveFragmentTarget(
      "#deleted-heading",
      anchors,
      mappings,
    );
    expect(missing.status).toBe("missing");
    expect(missing.targetAnchor).toBeNull();
    expect(missing.notice).toContain("Section unavailable");
  });
});
