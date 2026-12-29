import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  BUILT_IN_CONTENT_ROUTES,
  BUILT_IN_PERSONAL_ONLY_ROUTES,
  BUILT_IN_STATIC_ROUTES,
  validateApprovalRecord,
  validateChangeBatchRecord,
  validateChangeSequences,
  validateExceptionRecord,
  validateFavorites,
  validateGroveHomeBindings,
  validateGroveHomeLockFile,
  validateIdentitiesRecord,
  validateKnowledgeConfig,
  validateModeRouteTable,
  validateNoteDraft,
  validateNoteRecord,
  validateOperationJournal,
  validateReadingState,
  validateSourceBatchRecord,
  validateTranslationsRecord,
} from "./validators.js";

const DIGEST = "sha256:" + "a".repeat(64);
const TS = "2026-12-28T20:00:00Z";

const baseAnchor = {
  scope: "selection",
  contentVersion: DIGEST,
  textVersion: "1.0.0",
  startBlockId: "blk-1",
  endBlockId: "blk-1",
  startOffset: 0,
  endOffset: 5,
  selectedText: "hello",
};

test("all frozen JSON Schema files parse as Draft 2020-12 schemas", () => {
  const files = globSync("tests/schemas/*.schema.json");
  expect(files.length).toBe(12);
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      $schema?: string;
      $id?: string;
      title?: string;
    };
    expect(parsed.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(parsed.$id).toMatch(/^https:\/\/grove\.local\/schemas\//);
    expect(parsed.title).toBeTruthy();
  }
});

test("valid samples pass every frozen v1 validator", () => {
  expect(
    validateKnowledgeConfig({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-alpha",
      name: "Library",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 220,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }).ok,
  ).toBe(true);

  expect(
    validateSourceBatchRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      batchId: "batch-001",
      archiveState: "pending-archival",
      recordedAt: TS,
      sources: [
        {
          sourceId: "src-001",
          originalRelativePath: "drop-off/batch-001/note.md",
          currentRelativePath: "drop-off/batch-001/note.md",
          byteCount: 128,
          digest: DIGEST,
          dependencies: ["drop-off/batch-001/diagram.svg"],
          articleIds: ["kb-aperture"],
          commitStatus: "committed",
        },
      ],
    }).ok,
  ).toBe(true);

  expect(
    validateChangeBatchRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      batchId: "batch-001",
      repositoryKind: "knowledge",
      recordedAt: TS,
      events: [
        {
          eventId: "ev-001",
          batchId: "batch-001",
          subjectType: "article",
          subjectId: "kb-aperture",
          affectedArticleIds: ["kb-aperture"],
          kind: "Added",
          time: TS,
          summary: "Initial synthetic publication",
          promotesReaderUpdate: true,
          visibility: "public",
        },
      ],
    }).ok,
  ).toBe(true);

  expect(
    validateExceptionRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      articleId: "kb-lens-guide",
      rule: "tutorial-target",
      actualValue: 640,
      contentVersion: DIGEST,
      resourceVersion: DIGEST,
      readingParametersVersion: 1,
      reason: "Multi-step synthetic guide kept intact",
      userConfirmed: true,
      confirmedDate: "2026-12-28",
    }).ok,
  ).toBe(true);

  expect(
    validateIdentitiesRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      retiredArticles: [
        {
          articleId: "kb-retired-01",
          formerUrl: "/a/kb-retired-01/",
          retiredAt: TS,
          replacementArticleId: "kb-aperture",
          approvalBasis: "synthetic-demo",
        },
      ],
      sectionMappings: [
        {
          articleId: "kb-aperture",
          oldFragment: "old-slit",
          newFragment: "light-path",
          confirmationBasis: "synthetic-demo",
        },
      ],
      assets: [
        {
          assetId: "asset-slit",
          relativePath: "content/optics/assets/slit.svg",
          digest: DIGEST,
          resourceVersion: DIGEST,
          referringArticleIds: ["kb-aperture"],
        },
      ],
    }).ok,
  ).toBe(true);

  expect(
    validateTranslationsRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      groups: [
        {
          groupId: "tg-dof",
          categoryPath: "optics",
          primaryArticleId: "kb-depth-zh",
          members: [
            {
              articleId: "kb-depth-zh",
              language: "zh",
              isPrimary: true,
              lastReviewedSourceVersion: DIGEST,
            },
            {
              articleId: "kb-depth-en",
              language: "en",
              isPrimary: false,
              lastReviewedSourceVersion: DIGEST,
            },
          ],
        },
      ],
    }).ok,
  ).toBe(true);

  expect(
    validateApprovalRecord({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      scopeId: "scope-field-only",
      selectionMode: "selected",
      roots: ["kb-shared-title-field"],
      memberArticleIds: ["kb-shared-title-field"],
      sourceChangeSequence: 1,
      imageChangeSequence: 0,
      variantBindings: [
        {
          articleId: "kb-shared-title-field",
          sourceKind: "variant",
          variantRevision: "rev-1",
          contentDigest: DIGEST,
        },
      ],
      deliveredFiles: [
        {
          relativePath: "a/kb-shared-title-field/index.html",
          byteCount: 1024,
          digest: DIGEST,
        },
      ],
      reviewerConfirmed: true,
      reviewedAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateFavorites({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      revision: 1,
      items: [{ articleId: "kb-aperture", favoritedAt: TS, revision: 1 }],
    }).ok,
  ).toBe(true);

  expect(
    validateNoteRecord({
      schemaVersion: 1,
      noteId: "note-1",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Bookmark",
      agentKeepOut: false,
      body: "",
      highlightColor: "Yellow",
      initialAnchor: baseAnchor,
      anchor: baseAnchor,
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: TS,
      updatedAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateNoteRecord({
      schemaVersion: 1,
      noteId: "note-arch",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 2,
      category: "Question",
      agentKeepOut: false,
      body: "Why does the central fringe widen?",
      initialAnchor: baseAnchor,
      anchor: baseAnchor,
      processingState: "Archived",
      attachmentState: "Attached",
      createdAt: TS,
      updatedAt: TS,
      archiveYear: "2026",
      resolution: {
        noteId: "note-arch",
        batchId: "pbatch-001",
        processedAt: TS,
        resultSummary: "Answered in IDE review",
      },
    }).ok,
  ).toBe(true);

  expect(
    validateGroveHomeBindings({
      schemaVersion: 1,
      bindings: [
        {
          bindingId: "bind-1",
          libraryId: "lib-alpha",
          knowledgeRoot: "<synthetic-root>",
          mode: "static",
          port: 4321,
          updatedAt: TS,
        },
      ],
    }).ok,
  ).toBe(true);

  expect(
    validateGroveHomeLockFile({
      schemaVersion: 1,
      lockKey: "lib-alpha:note-1",
      libraryId: "lib-alpha",
      noteId: "note-1",
      pid: 1234,
      acquiredAt: TS,
      leaseExpiresAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateChangeSequences({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      sourceChangeSequence: 2,
      imageChangeSequence: 1,
      updatedAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateReadingState({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      mode: "static",
      scopeId: "full",
      nextActionSequence: 2,
      recent: [{ articleId: "kb-aperture", displayedAt: TS }],
      articles: {},
    }).ok,
  ).toBe(true);

  expect(
    validateNoteDraft({
      schemaVersion: 1,
      draftId: "draft-1",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      category: "Question",
      body: "Unsaved draft",
      draftRevision: 1,
      updatedAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateOperationJournal({
      schemaVersion: 1,
      operationId: "op-1",
      libraryId: "lib-alpha",
      targetId: "note-1",
      expectedRevision: 1,
      requestFingerprint: DIGEST,
      stage: "registered",
      updatedAt: TS,
    }).ok,
  ).toBe(true);

  expect(
    validateModeRouteTable("static", [
      ...BUILT_IN_CONTENT_ROUTES,
      ...BUILT_IN_STATIC_ROUTES,
    ]).ok,
  ).toBe(true);
  expect(
    validateModeRouteTable("personal", [
      ...BUILT_IN_CONTENT_ROUTES,
      ...BUILT_IN_STATIC_ROUTES,
      ...BUILT_IN_PERSONAL_ONLY_ROUTES,
    ]).ok,
  ).toBe(true);
});

test("negative controls reject invalid configs, notes, favorites, recent cap and routes", () => {
  expect(
    validateKnowledgeConfig({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "Bad-ID",
      name: "Library",
      basePath: "/nested",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 220,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }).ok,
  ).toBe(false);

  expect(
    validateNoteRecord({
      schemaVersion: 1,
      noteId: "note-bad-hl",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Question",
      agentKeepOut: false,
      body: "   ",
      highlightColor: "Yellow",
      initialAnchor: {
        scope: "article",
        contentVersion: DIGEST,
        textVersion: "1.0.0",
      },
      anchor: {
        scope: "article",
        contentVersion: DIGEST,
        textVersion: "1.0.0",
      },
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: TS,
      updatedAt: TS,
    }).ok,
  ).toBe(false);

  expect(
    validateNoteRecord({
      schemaVersion: 1,
      noteId: "note-bad-arch",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Question",
      agentKeepOut: false,
      body: "Missing resolution",
      initialAnchor: baseAnchor,
      anchor: baseAnchor,
      processingState: "Archived",
      attachmentState: "Attached",
      createdAt: TS,
      updatedAt: TS,
    }).ok,
  ).toBe(false);

  expect(
    validateFavorites({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      revision: 1,
      items: [
        { articleId: "kb-aperture", favoritedAt: TS, revision: 1 },
        { articleId: "kb-aperture", favoritedAt: TS, revision: 2 },
      ],
    }).ok,
  ).toBe(false);

  expect(
    validateReadingState({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      mode: "static",
      scopeId: "full",
      nextActionSequence: 102,
      recent: Array.from({ length: 101 }, (_, i) => ({
        articleId: "kb-" + String(i),
        displayedAt: TS,
      })),
      articles: {},
    }).ok,
  ).toBe(false);

  expect(
    validateModeRouteTable("static", ["/favorites/", "/notes/highlights/"]).ok,
  ).toBe(false);
  expect(
    validateModeRouteTable("static", ["/api/libraries/lib-alpha/notes"]).ok,
  ).toBe(false);
  expect(
    validateGroveHomeLockFile({
      schemaVersion: 1,
      lockKey: "bad",
      libraryId: "lib-alpha",
      pid: 0,
      acquiredAt: TS,
      leaseExpiresAt: TS,
    }).ok,
  ).toBe(false);
});
