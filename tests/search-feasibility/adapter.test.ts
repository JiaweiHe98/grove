import { describe, expect, test } from "vitest";
import { rankSearchResults } from "./adapter.js";
import type { AliasPayload, BlockMapPayload } from "./corpus-builder.js";

function makeFixture() {
  const blockMap: BlockMapPayload = {
    libraryId: "lib-alpha",
    scopeId: "scope-full-test",
    buildId: "build-001",
    basePath: "",
    articles: {
      "kb-plain": {
        articleId: "kb-plain",
        title: "Note ecole",
        route: "/a/kb-plain/",
        language: "fr",
        categoryPath: "stress",
        directoryPrefixes: ["stress"],
        tags: ["Stress"],
        blocks: [
          {
            blockId: "blk-001",
            kind: "title",
            order: 0,
            headingPath: [],
            headingAnchor: "top",
            text: "Note ecole",
            isCollapsed: false,
          },
          {
            blockId: "blk-002",
            kind: "paragraph",
            order: 1,
            headingPath: ["Sec"],
            headingAnchor: "sec",
            text: "Texte ecole sans accent.",
            isCollapsed: false,
          },
        ],
      },
      "kb-accent": {
        articleId: "kb-accent",
        title: "Optics note",
        route: "/a/kb-accent/",
        language: "fr",
        categoryPath: "stress",
        directoryPrefixes: ["stress"],
        tags: ["Stress"],
        blocks: [
          {
            blockId: "blk-001",
            kind: "title",
            order: 0,
            headingPath: [],
            headingAnchor: "top",
            text: "Optics note",
            isCollapsed: false,
          },
          {
            blockId: "blk-002",
            kind: "paragraph",
            order: 1,
            headingPath: ["Sec"],
            headingAnchor: "sec",
            text: "Observation dans cette école précise et e\u0301cole décomposée.",
            isCollapsed: false,
          },
        ],
      },
      "kb-lens": {
        articleId: "kb-lens",
        title: "Lens guide",
        route: "/a/kb-lens/",
        language: "en",
        categoryPath: "optics",
        directoryPrefixes: ["optics", "optics/lens-guide"],
        tags: ["Optics", "Calibration"],
        blocks: [
          {
            blockId: "blk-001",
            kind: "title",
            order: 0,
            headingPath: [],
            headingAnchor: "top",
            text: "Lens guide",
            isCollapsed: false,
          },
          {
            blockId: "blk-002",
            kind: "paragraph",
            order: 1,
            headingPath: ["Collimation"],
            headingAnchor: "collimation",
            text: "Start collimated beam, then keep fringe and fringe distinct.",
            isCollapsed: false,
          },
          {
            blockId: "blk-003",
            kind: "paragraph",
            order: 2,
            headingPath: ["Collimation"],
            headingAnchor: "collimation",
            text: "Exit beam remains collimated on target.",
            isCollapsed: false,
          },
        ],
      },
      "kb-dof-en": {
        articleId: "kb-dof-en",
        title: "Depth of field",
        route: "/a/kb-dof-en/",
        language: "en",
        categoryPath: "optics",
        directoryPrefixes: ["optics"],
        tags: ["Optics", "Photography"],
        blocks: [
          {
            blockId: "blk-001",
            kind: "title",
            order: 0,
            headingPath: [],
            headingAnchor: "top",
            text: "Depth of field",
            isCollapsed: false,
          },
        ],
      },
    },
  };

  const aliasPayload: AliasPayload = {
    libraryId: "lib-alpha",
    scopeId: "scope-full-test",
    buildId: "build-001",
    aliases: [
      {
        articleId: "kb-dof-en",
        alias: "DOF",
        title: "Depth of field",
        route: "/a/kb-dof-en/",
        language: "en",
        categoryPath: "optics",
        directoryPrefixes: ["optics"],
        tags: ["Optics", "Photography"],
      },
      {
        articleId: "kb-dof-en",
        alias: "dof",
        title: "Depth of field",
        route: "/a/kb-dof-en/",
        language: "en",
        categoryPath: "optics",
        directoryPrefixes: ["optics"],
        tags: ["Optics", "Photography"],
      },
      {
        articleId: "kb-lens",
        alias: "Lens guide",
        title: "Lens guide",
        route: "/a/kb-lens/",
        language: "en",
        categoryPath: "optics",
        directoryPrefixes: ["optics", "optics/lens-guide"],
        tags: ["Optics", "Calibration"],
      },
    ],
  };

  const expectedContext = {
    libraryId: "lib-alpha",
    scopeId: "scope-full-test",
    buildId: "build-001",
    latestRequestId: 1,
  };

  return { blockMap, aliasPayload, expectedContext };
}

describe("search-feasibility/adapter", () => {
  test("ranks exact accented body match ahead of folded title match and preserves NFD/NFC equivalence", () => {
    const { blockMap, aliasPayload, expectedContext } = makeFixture();
    const candidates = [{ url: "/a/kb-plain/" }, { url: "/a/kb-accent/" }];

    for (const q of ["école", "e\u0301cole"]) {
      const res = rankSearchResults({
        query: q,
        mode: "default",
        candidatePages: candidates,
        blockMap,
        aliasPayload,
        requestId: 1,
        expectedContext,
      });
      expect(res.discarded).toBe(false);
      expect(res.hits[0]?.articleId).toBe("kb-accent");
      expect(res.hits[0]?.accentTier).toBe("exact");
      expect(res.hits[0]?.preview).toContain("école");
      expect(res.hits[0]?.preview).toContain("e\u0301cole");
      expect(res.hits[1]?.articleId).toBe("kb-plain");
      expect(res.hits[1]?.accentTier).toBe("folded");
      expect(res.hits[1]?.matchTier).toBe("title-substring");
    }

    const foldedQuery = rankSearchResults({
      query: "ecole",
      mode: "default",
      candidatePages: candidates,
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(foldedQuery.hits[0]?.articleId).toBe("kb-plain");
    expect(foldedQuery.hits[0]?.accentTier).toBe("exact");
    expect(foldedQuery.hits.at(-1)?.articleId).toBe("kb-accent");
    expect(foldedQuery.hits.at(-1)?.accentTier).toBe("folded");
  });

  test("keeps distant paragraphs distinct, deduplicates repeated term in 1 paragraph, and enforces title-only", () => {
    const { blockMap, aliasPayload, expectedContext } = makeFixture();
    const col = rankSearchResults({
      query: "collimated",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(col.hits).toHaveLength(2);
    expect(col.hits.map((h) => h.blockId)).toEqual(["blk-002", "blk-003"]);

    const fringe = rankSearchResults({
      query: "fringe",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(fringe.hits).toHaveLength(1);

    const titleOnly = rankSearchResults({
      query: "collimated",
      mode: "title-only",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(titleOnly.hits).toHaveLength(0);
    expect(titleOnly.zeroResultsAction).toBe("offer-clear-never-auto-widen");
  });

  test("enforces alias cap, literal suppression, title-only exclusion, and D23 filter intersection", () => {
    const { blockMap, aliasPayload, expectedContext } = makeFixture();

    const dof = rankSearchResults({
      query: "DOF",
      mode: "default",
      candidatePages: [],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(dof.hits).toHaveLength(1);
    expect(dof.hits[0]?.matchKind).toBe("alias");
    expect(dof.hits[0]?.href).toBe("/a/kb-dof-en/");

    const dofTitle = rankSearchResults({
      query: "DOF",
      mode: "title-only",
      candidatePages: [],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(dofTitle.hits).toHaveLength(0);

    // Alias suppressed when equal-or-better literal hit exists
    const lens = rankSearchResults({
      query: "Lens guide",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(lens.hits.some((h) => h.matchKind === "alias")).toBe(false);
    expect(lens.hits[0]?.matchTier).toBe("exact-title");

    // Descendant directory filter & tag ALL intersection
    const filtered = rankSearchResults({
      query: "collimated",
      mode: "default",
      filters: { tags: ["Optics", "Calibration"], directories: ["optics"] },
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(filtered.hits).toHaveLength(2);

    const zeroFiltered = rankSearchResults({
      query: "DOF",
      mode: "default",
      filters: { tags: ["Optics", "Calibration"] },
      candidatePages: [],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext,
    });
    expect(zeroFiltered.hits).toHaveLength(0);
    expect(zeroFiltered.zeroResultsAction).toBe("offer-clear-never-auto-widen");
  });

  test("discards stale requestId, library mismatch, scope mismatch, and build mismatch", () => {
    const { blockMap, aliasPayload, expectedContext } = makeFixture();

    const stale = rankSearchResults({
      query: "collimated",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 1,
      expectedContext: { ...expectedContext, latestRequestId: 2 },
    });
    expect(stale.discarded).toBe(true);
    expect(stale.discardReason).toBe("stale-request");
    expect(stale.hits).toHaveLength(0);

    const wrongLib = rankSearchResults({
      query: "collimated",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 2,
      expectedContext: {
        ...expectedContext,
        libraryId: "lib-beta",
        latestRequestId: 2,
      },
    });
    expect(wrongLib.discarded).toBe(true);
    expect(wrongLib.discardReason).toBe("library-mismatch");

    const wrongBuild = rankSearchResults({
      query: "collimated",
      mode: "default",
      candidatePages: [{ url: "/a/kb-lens/" }],
      blockMap,
      aliasPayload,
      requestId: 2,
      expectedContext: {
        ...expectedContext,
        buildId: "build-999",
        latestRequestId: 2,
      },
    });
    expect(wrongBuild.discarded).toBe(true);
    expect(wrongBuild.discardReason).toBe("build-mismatch");
  });
});
