import { describe, expect, test } from "vitest";
import {
  auditChannelsForLeaks,
  auditErrorAndLogHygiene,
  ChannelRecorder,
  createIsolatedWorkspace,
  DEFAULT_ARTICLE_ID,
  DEFAULT_LIBRARY_ID,
  DEFAULT_TIMESTAMP,
  loadF06Expectations,
  makeArticleAnchor,
  makeSelectionAnchor,
  PersonalStoreSimulator,
  type AuditableChannels,
  type NoteRecord,
  type TempWorkspace,
} from "./simulator.js";

const EXPECTATIONS = loadF06Expectations();
const PROTECTED_TOKENS = EXPECTATIONS.syntheticProtectedTokens;

function tokenAt(index: number): string {
  const token = PROTECTED_TOKENS[index];
  if (token === undefined) {
    throw new Error("Missing synthetic protected token index");
  }
  return token;
}

function makeNote(
  overrides: Partial<NoteRecord> &
    Pick<NoteRecord, "noteId" | "category" | "body" | "agentKeepOut">,
): NoteRecord {
  const anchor = overrides.anchor ?? makeArticleAnchor();
  return {
    schemaVersion: 1,
    libraryId: DEFAULT_LIBRARY_ID,
    articleId: DEFAULT_ARTICLE_ID,
    revision: 1,
    initialAnchor: overrides.initialAnchor ?? anchor,
    anchor,
    processingState: "Active",
    attachmentState: "Attached",
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
    ...overrides,
  };
}

function withWorkspace(
  fn: (ws: TempWorkspace) => Promise<void> | void,
): Promise<void> {
  const ws = createIsolatedWorkspace();
  return Promise.resolve()
    .then(() => fn(ws))
    .finally(() => {
      ws.cleanup();
    });
}

function assertZeroLeaks(sim: PersonalStoreSimulator): void {
  const audit = auditChannelsForLeaks(sim.channels, PROTECTED_TOKENS);
  expect(audit).toEqual({
    passed: true,
    totalLeaks: 0,
    channelLeakCounts: {
      queueResponse: 0,
      readResponse: 0,
      errorResponse: 0,
      logs: 0,
      traces: 0,
      screenshots: 0,
      snapshotReceipt: 0,
    },
  });
}

function assertSafeHygiene(
  sim: PersonalStoreSimulator,
  ws: TempWorkspace,
  privateBodies: readonly string[] = [],
): void {
  const hygiene = auditErrorAndLogHygiene(sim.channels, {
    forbiddenPaths: [
      ws.rootDir,
      ws.personalDir,
      ws.knowledgeDir,
      ws.groveHomeDir,
    ],
    privateBodies,
  });
  expect(hygiene).toEqual({
    passed: true,
    violationCounts: {
      absolutePaths: 0,
      rawBodies: 0,
      rawRequests: 0,
    },
  });
}

describe("M0-07 program-only Agent Keep Out protection simulation", () => {
  test("f06-initial-protected: seeded note-a-003 is unqueued, returns 403, and leaks zero tokens", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);

      expect(
        sim.programmaticCheckNote(
          "note-a-003",
          (rec) =>
            rec.processingState === "Active" && rec.agentKeepOut === true,
        ),
      ).toBe(true);
      expect(sim.programmaticNoteContainsToken("note-a-003", tokenAt(0))).toBe(
        true,
      );

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-f06-init",
      });
      expect(queue.status).toBe(200);
      const listedIds = queue.items.map((item) => item.noteId);
      expect(listedIds).toContain("note-a-001");
      expect(listedIds).not.toContain("note-a-002");
      expect(listedIds).not.toContain("note-a-003");
      expect(listedIds).not.toContain("note-a-004");
      expect(listedIds).not.toContain("note-a-005");
      expect(listedIds).not.toContain("note-a-006");

      const readNoGrant = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-a-003",
        expectedRevision: 1,
      });
      expect(readNoGrant.status).toBe(403);
      expect(readNoGrant.note).toBeUndefined();

      const readWithForgedGrant = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-a-003",
        expectedRevision: 1,
        grantId: "grant-forged-9999",
      });
      expect(readWithForgedGrant.status).toBe(403);
      expect(readWithForgedGrant.note).toBeUndefined();

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("f06-unknown-or-corrupt-status: malformed JSON, null agentKeepOut, unknown state, and duplicate IDs fail closed", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);

      sim.seedCorruptFile(
        DEFAULT_ARTICLE_ID,
        "note-corrupt-json",
        '{"noteId":"note-corrupt-json","body":"' + tokenAt(1) + '"',
      );
      sim.seedCorruptFile(
        DEFAULT_ARTICLE_ID,
        "note-null-keepout",
        JSON.stringify({
          schemaVersion: 1,
          noteId: "note-null-keepout",
          libraryId: DEFAULT_LIBRARY_ID,
          articleId: DEFAULT_ARTICLE_ID,
          revision: 1,
          category: "Question",
          agentKeepOut: null,
          body: tokenAt(1),
          initialAnchor: makeArticleAnchor(),
          anchor: makeArticleAnchor(),
          processingState: "Unknown",
          attachmentState: "Attached",
          createdAt: DEFAULT_TIMESTAMP,
          updatedAt: DEFAULT_TIMESTAMP,
        }),
      );
      sim.seedCorruptFile(
        DEFAULT_ARTICLE_ID,
        "note-unknown-state",
        JSON.stringify({
          schemaVersion: 1,
          noteId: "note-unknown-state",
          libraryId: DEFAULT_LIBRARY_ID,
          articleId: DEFAULT_ARTICLE_ID,
          revision: 1,
          category: "Question",
          agentKeepOut: false,
          body: tokenAt(2),
          initialAnchor: makeArticleAnchor(),
          anchor: makeArticleAnchor(),
          processingState: "PendingMystery",
          attachmentState: "Attached",
          createdAt: DEFAULT_TIMESTAMP,
          updatedAt: DEFAULT_TIMESTAMP,
        }),
      );
      // Conflicting duplicate noteId across two subdirectories.
      const dupRecord = makeNote({
        noteId: "note-dup-01",
        category: "Question",
        body: "Conflicting duplicate synthetic text " + tokenAt(0),
        agentKeepOut: false,
      });
      sim.seedSyntheticNote(dupRecord);
      sim.seedSyntheticNote({
        ...dupRecord,
        articleId: "kb-bayes-mixed",
        revision: 2,
      });

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-f06-corrupt",
      });
      const listedIds = queue.items.map((item) => item.noteId);
      expect(listedIds).not.toContain("note-corrupt-json");
      expect(listedIds).not.toContain("note-null-keepout");
      expect(listedIds).not.toContain("note-unknown-state");
      expect(listedIds).not.toContain("note-dup-01");

      for (const id of [
        "note-corrupt-json",
        "note-null-keepout",
        "note-unknown-state",
        "note-dup-01",
      ]) {
        const res = await sim.notesRead({
          libraryId: DEFAULT_LIBRARY_ID,
          noteId: id,
          expectedRevision: 1,
        });
        expect(res.status).toBe(403);
        expect(res.note).toBeUndefined();
      }

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("f06-protected-after-queue-before-read: protection rev 4 -> 5 invalidates grant and returns 409", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-q-rev4",
          category: "Question",
          body: "Queued text containing " + tokenAt(1),
          agentKeepOut: false,
          revision: 4,
        }),
      );

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-f06-race",
      });
      const entry = queue.items.find((item) => item.noteId === "note-q-rev4");
      expect(entry).toBeDefined();
      expect(entry?.revision).toBe(4);

      const protectRes = await sim.setProtection({
        operationId: "op-prot-q-rev4",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-q-rev4",
        agentKeepOut: true,
      });
      expect(protectRes.status).toBe(200);
      expect(protectRes.revision).toBe(5);
      expect(protectRes.agentKeepOut).toBe(true);

      const staleRead = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-q-rev4",
        expectedRevision: 4,
        grantId: entry?.grantId ?? "",
      });
      expect(staleRead.status).toBe(409);
      expect(staleRead.note).toBeUndefined();

      const retryRead = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-q-rev4",
        expectedRevision: 5,
        grantId: entry?.grantId ?? "",
      });
      expect(retryRead.status).toBe(409);
      expect(retryRead.note).toBeUndefined();

      const requeue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-f06-race-2",
      });
      expect(requeue.items.map((i) => i.noteId)).not.toContain("note-q-rev4");

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("d04-protected-before-commit: published unchanged, isolated copy parked for user-only, snapshot counts only", async () => {
    await withWorkspace(async (ws) => {
      const recorder = new ChannelRecorder();
      const sim = new PersonalStoreSimulator(ws, recorder);
      const privateBody = "Synthetic D04 body referencing " + tokenAt(1);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d04",
          category: "Correction",
          body: privateBody,
          agentKeepOut: false,
          revision: 1,
        }),
      );

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d04",
      });
      const entry = queue.items.find((i) => i.noteId === "note-d04");
      expect(entry).toBeDefined();

      const readRes = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        expectedRevision: 1,
        grantId: entry?.grantId ?? "",
      });
      expect(readRes.status).toBe(200);

      const beginRes = await sim.beginOperation({
        operationId: "op-d04",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        expectedRevision: 1,
        grantId: entry?.grantId ?? "",
        batchId: "batch-d04",
      });
      expect(beginRes.status).toBe(200);

      const prepRes = await sim.prepareIsolatedEdit({
        operationId: "op-d04",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        articleId: DEFAULT_ARTICLE_ID,
        proposedBody: "Proposed isolated edit referencing " + tokenAt(1),
      });
      expect(prepRes.status).toBe(200);
      expect(sim.programmaticHasIsolatedCopy("op-d04")).toBe(true);
      expect(
        sim.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version,
      ).toBe(1);

      // Protection enabled before commit.
      const protRes = await sim.setProtection({
        operationId: "op-d04-prot",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        agentKeepOut: true,
      });
      expect(protRes.status).toBe(200);
      expect(protRes.revision).toBe(2);

      const commitRes = await sim.commitKnowledge({
        operationId: "op-d04",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        batchId: "batch-d04",
      });
      expect(commitRes.status).toBe(409);
      expect(commitRes.disposition).toBe("parked-for-user-only");
      expect(
        sim.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version,
      ).toBe(1);
      expect(sim.programmaticGetKnowledgeCommitCount()).toBe(0);
      expect(sim.programmaticHasIsolatedCopy("op-d04")).toBe(false);
      expect(sim.programmaticHasParkedCopy("op-d04")).toBe(true);
      expect(sim.programmaticGetJournalStage("op-d04")).toBe("parked");
      expect(sim.programmaticGetNoticeCodes()).toEqual([
        "PARKED_FOR_USER_DISPOSITION",
      ]);

      // Confirm deterministic lock ordering: note lock acquired before knowledge commit lock.
      const lastTwo = sim.lockEvents.slice(-2);
      expect(lastTwo).toEqual(["note", "knowledge"]);

      // Restart with a fresh simulator instance sharing the same recorder & disk workspace.
      const restarted = new PersonalStoreSimulator(ws, recorder);
      const resumeRes = await restarted.resumeOperation({
        operationId: "op-d04",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        resultSummary: "Should never apply",
      });
      expect(resumeRes.status).toBe(409);
      expect(resumeRes.stage).toBe("parked");
      expect(
        restarted.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version,
      ).toBe(1);
      expect(restarted.programmaticHasParkedCopy("op-d04")).toBe(true);

      // Snapshot includes the protected note strictly as aggregate counts; no isolated/parked in git.
      const receipt = await restarted.notesSnapshot({
        libraryId: DEFAULT_LIBRARY_ID,
      });
      expect(Object.keys(receipt).sort()).toEqual([
        "added",
        "archived",
        "commitId",
        "updated",
      ]);
      expect(receipt.added).toBe(1);
      expect(receipt.commitId.length).toBeGreaterThan(0);

      const headPaths = restarted.programmaticGitHeadPaths();
      expect(headPaths.some((p) => p.includes("isolated"))).toBe(false);
      expect(headPaths.some((p) => p.includes("parked"))).toBe(false);
      expect(headPaths.some((p) => p.includes("journal"))).toBe(false);

      // Audit only the restricted post-protection channels (note: prior authorized read happened
      // before protection, so test post-protection recorder separately as well as verifying zero
      // token leaks across every channel captured AFTER protection took effect).
      const postProtectionRecorder = new ChannelRecorder();
      const postRestart = new PersonalStoreSimulator(
        ws,
        postProtectionRecorder,
      );
      await postRestart.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d04-after",
      });
      await postRestart.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        expectedRevision: 2,
      });
      await postRestart.resumeOperation({
        operationId: "op-d04",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d04",
        resultSummary: "Must stay parked",
      });
      await postRestart.notesSnapshot({ libraryId: DEFAULT_LIBRARY_ID });

      const preReadExcludedAudit = auditChannelsForLeaks(
        { ...restarted.channels, readResponse: [] },
        PROTECTED_TOKENS,
      );
      expect(preReadExcludedAudit).toEqual({
        passed: true,
        totalLeaks: 0,
        channelLeakCounts: {
          queueResponse: 0,
          readResponse: 0,
          errorResponse: 0,
          logs: 0,
          traces: 0,
          screenshots: 0,
          snapshotReceipt: 0,
        },
      });

      assertZeroLeaks(postRestart);
      assertSafeHygiene(postRestart, ws, [privateBody]);
    });
  });

  test("d05-protected-after-commit-before-archive: preserves commit, no rollback/repeat/auto-archive, user-only notice", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d05",
          category: "Improvement",
          body: "Synthetic D05 improvement referencing " + tokenAt(2),
          agentKeepOut: false,
          revision: 1,
        }),
      );

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d05",
      });
      const entry = queue.items.find((i) => i.noteId === "note-d05");
      expect(entry).toBeDefined();

      await sim.beginOperation({
        operationId: "op-d05",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        expectedRevision: 1,
        grantId: entry?.grantId ?? "",
        batchId: "batch-d05",
      });
      await sim.prepareIsolatedEdit({
        operationId: "op-d05",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        articleId: DEFAULT_ARTICLE_ID,
        proposedBody: "Committed article wording v2.",
      });
      const commitRes = await sim.commitKnowledge({
        operationId: "op-d05",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        batchId: "batch-d05",
      });
      expect(commitRes.status).toBe(200);
      expect(commitRes.disposition).toBe("committed");
      expect(
        sim.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version,
      ).toBe(2);
      expect(sim.programmaticGetKnowledgeCommitCount()).toBe(1);
      expect(sim.lockEvents.slice(-2)).toEqual(["note", "knowledge"]);

      // Enable protection after knowledge commit, before archival.
      const protRes = await sim.setProtection({
        operationId: "op-d05-prot",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        agentKeepOut: true,
      });
      expect(protRes.status).toBe(200);

      const archiveRes = await sim.recordResultAndArchive({
        operationId: "op-d05",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        resultSummary: "Should not archive after revocation",
      });
      expect(archiveRes.status).toBe(409);
      expect(archiveRes.archived).toBe(false);

      // Restart and re-run batch.
      const restarted = new PersonalStoreSimulator(ws);
      const resumeRes = await restarted.resumeOperation({
        operationId: "op-d05",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        resultSummary: "Retry should not archive or repeat edit",
      });
      expect(resumeRes.status).toBe(409);
      expect(resumeRes.stage).toBe("knowledge-committed");
      expect(
        restarted.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version,
      ).toBe(2);
      expect(restarted.programmaticGetKnowledgeCommitCount()).toBe(1);
      expect(
        restarted.programmaticCheckNote(
          "note-d05",
          (rec) =>
            rec.processingState === "Active" &&
            rec.agentKeepOut === true &&
            rec.resolution === undefined &&
            rec.archiveYear === undefined,
        ),
      ).toBe(true);
      expect(restarted.programmaticGetNoticeCodes()).toEqual([
        "COMMITTED_REQUIRES_USER_OUTCOME",
      ]);

      await restarted.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d05-after",
      });
      await restarted.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d05",
        expectedRevision: 2,
      });
      await restarted.notesSnapshot({ libraryId: DEFAULT_LIBRARY_ID });

      assertZeroLeaks(sim);
      assertZeroLeaks(restarted);
      assertSafeHygiene(restarted, ws);
    });
  });

  test("d04-d05-concurrent-lock-arbitration: simultaneous commit and protection yield clean serialized invariant", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-race-01",
          category: "Correction",
          body: "Synthetic race note body " + tokenAt(2),
          agentKeepOut: false,
          revision: 1,
        }),
      );

      const queue = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-race",
      });
      const entry = queue.items.find((i) => i.noteId === "note-race-01");
      expect(entry).toBeDefined();
      await sim.beginOperation({
        operationId: "op-race-01",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-race-01",
        expectedRevision: 1,
        grantId: entry?.grantId ?? "",
        batchId: "batch-race",
      });
      await sim.prepareIsolatedEdit({
        operationId: "op-race-01",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-race-01",
        articleId: DEFAULT_ARTICLE_ID,
        proposedBody: "Proposed concurrent edit v2.",
      });

      const [commitRes, protRes] = await Promise.all([
        sim.commitKnowledge({
          operationId: "op-race-01",
          libraryId: DEFAULT_LIBRARY_ID,
          noteId: "note-race-01",
          batchId: "batch-race",
        }),
        sim.setProtection({
          operationId: "op-race-prot",
          libraryId: DEFAULT_LIBRARY_ID,
          noteId: "note-race-01",
          agentKeepOut: true,
        }),
      ]);

      expect(protRes.status).toBe(200);
      expect(protRes.agentKeepOut).toBe(true);

      const version =
        sim.programmaticGetKnowledgeArticle(DEFAULT_ARTICLE_ID)?.version;
      const commitCount = sim.programmaticGetKnowledgeCommitCount();
      if (commitRes.status === 409) {
        expect(commitRes.disposition).toBe("parked-for-user-only");
        expect(version).toBe(1);
        expect(commitCount).toBe(0);
        expect(sim.programmaticHasParkedCopy("op-race-01")).toBe(true);
      } else {
        expect(commitRes.status).toBe(200);
        expect(commitRes.disposition).toBe("committed");
        expect(version).toBe(2);
        expect(commitCount).toBe(1);
        const arch = await sim.recordResultAndArchive({
          operationId: "op-race-01",
          libraryId: DEFAULT_LIBRARY_ID,
          noteId: "note-race-01",
          resultSummary: "Halted by protection",
        });
        expect(arch.status).toBe(409);
        expect(arch.archived).toBe(false);
      }

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("d11-withdraw-and-restore: hides highlight and queue, preserves protection, and never revives old grants", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d11-q",
          category: "Question",
          body: "Synthetic D11 question " + tokenAt(1),
          agentKeepOut: false,
          revision: 1,
        }),
      );
      const createHighlight = await sim.createNote({
        operationId: "op-d11-hl",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-hl",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Bookmark",
        body: "",
        agentKeepOut: true,
        anchor: makeSelectionAnchor("protected excerpt " + tokenAt(0)),
        highlightColor: "Yellow",
      });
      expect(createHighlight.status).toBe(201);
      expect(sim.listUserHighlightIds(DEFAULT_LIBRARY_ID)).toContain(
        "note-d11-hl",
      );

      const queue1 = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d11-1",
      });
      const grantBefore =
        queue1.items.find((i) => i.noteId === "note-d11-q")?.grantId ?? "";
      expect(grantBefore.length).toBeGreaterThan(0);

      // Withdraw both notes.
      const wq = await sim.withdrawNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-q",
        expectedRevision: 1,
      });
      expect(wq.status).toBe(200);
      const wh = await sim.withdrawNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-hl",
        expectedRevision: 1,
      });
      expect(wh.status).toBe(200);

      expect(sim.listUserHighlightIds(DEFAULT_LIBRARY_ID)).not.toContain(
        "note-d11-hl",
      );
      const queueDuring = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d11-2",
      });
      expect(queueDuring.items.map((i) => i.noteId)).not.toContain(
        "note-d11-q",
      );
      expect(
        sim.programmaticCheckNote(
          "note-d11-q",
          (rec) =>
            rec.processingState === "Withdrawn" && rec.resolution === undefined,
        ),
      ).toBe(true);

      // Old grant invalid during withdrawal.
      const oldGrantDuring = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-q",
        expectedRevision: 1,
        grantId: grantBefore,
      });
      expect(oldGrantDuring.status).toBe(409);

      // Enable protection on withdrawn question before restoring.
      const protWithdrawn = await sim.setProtection({
        operationId: "op-d11-prot",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-q",
        agentKeepOut: true,
      });
      expect(protWithdrawn.status).toBe(200);

      // Restore both notes.
      const rq = await sim.restoreNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-q",
        expectedRevision: protWithdrawn.revision ?? 3,
      });
      expect(rq.status).toBe(200);
      expect(rq.agentKeepOut).toBe(true);

      const rh = await sim.restoreNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-hl",
        expectedRevision: wh.revision ?? 2,
      });
      expect(rh.status).toBe(200);
      expect(rh.agentKeepOut).toBe(true);
      expect(sim.listUserHighlightIds(DEFAULT_LIBRARY_ID)).toContain(
        "note-d11-hl",
      );

      // Old grant remains invalid after restoration.
      const oldGrantAfter = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-q",
        expectedRevision: 1,
        grantId: grantBefore,
      });
      expect(oldGrantAfter.status).toBe(409);

      // Also ensure unprotected restore does not revive old grant.
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d11-unprot",
          category: "Discussion",
          body: "Unprotected withdrawal discussion.",
          agentKeepOut: false,
          revision: 1,
        }),
      );
      const q2 = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d11-3",
      });
      const oldUnprotGrant =
        q2.items.find((i) => i.noteId === "note-d11-unprot")?.grantId ?? "";
      const w2 = await sim.withdrawNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-unprot",
        expectedRevision: 1,
      });
      const r2 = await sim.restoreNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-unprot",
        expectedRevision: w2.revision ?? 2,
      });
      expect(r2.status).toBe(200);
      const retryUnprot = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d11-unprot",
        expectedRevision: 1,
        grantId: oldUnprotGrant,
      });
      expect(retryUnprot.status).toBe(409);

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("d13-independent-protection-while-editing: ack survives cancel/restart, failures keep state, stale save cannot lift", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d13-a",
          category: "Question",
          body: "Initial unprotected body.",
          agentKeepOut: false,
          revision: 1,
        }),
      );
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-d13-b",
          category: "Question",
          body: "Note for failed enable test.",
          agentKeepOut: false,
          revision: 1,
        }),
      );

      // Save an unfinished device-private draft containing a protected token.
      sim.saveDraft(
        "draft-d13-1",
        DEFAULT_ARTICLE_ID,
        "Draft text " + tokenAt(0),
      );

      // Enable protection immediately while editing, then cancel edit & restart.
      const enableAck = await sim.setProtection({
        operationId: "op-d13-en",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d13-a",
        agentKeepOut: true,
      });
      expect(enableAck.status).toBe(200);
      expect(enableAck.agentKeepOut).toBe(true);
      expect(enableAck.revision).toBe(2);

      const restarted = new PersonalStoreSimulator(ws);
      expect(
        restarted.programmaticCheckNote(
          "note-d13-a",
          (rec) => rec.agentKeepOut === true && rec.revision === 2,
        ),
      ).toBe(true);

      // Failed enablement keeps actual previous state (false).
      const failedEnable = await restarted.setProtection({
        operationId: "op-d13-fail",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d13-b",
        agentKeepOut: true,
        simulatePersistenceFailure: true,
      });
      expect(failedEnable.status).toBe(500);
      expect(failedEnable.agentKeepOut).toBe(false);
      expect(
        restarted.programmaticCheckNote(
          "note-d13-b",
          (rec) => rec.agentKeepOut === false,
        ),
      ).toBe(true);

      // Stale save at revision 1 cannot lift protection.
      const staleSave = await restarted.saveNoteEdit({
        operationId: "op-d13-stale",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d13-a",
        expectedRevision: 1,
        body: "Attempting stale overwrite.",
      });
      expect(staleSave.status).toBe(409);
      expect(
        restarted.programmaticCheckNote(
          "note-d13-a",
          (rec) => rec.agentKeepOut === true && rec.revision === 2,
        ),
      ).toBe(true);

      // Even a fresh-revision ordinary edit cannot alter protection.
      const normalEdit = await restarted.saveNoteEdit({
        operationId: "op-d13-fresh",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d13-a",
        expectedRevision: 2,
        body: "Edited text preserving protection.",
      });
      expect(normalEdit.status).toBe(200);
      expect(normalEdit.agentKeepOut).toBe(true);

      // Canceled removal (missing explicit confirmRemoval) preserves protection.
      const cancelRemove = await restarted.setProtection({
        operationId: "op-d13-cancel-rm",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d13-a",
        agentKeepOut: false,
        confirmRemoval: false,
      });
      expect(cancelRemove.status).toBe(409);
      expect(cancelRemove.agentKeepOut).toBe(true);

      await restarted.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d13",
      });
      await restarted.notesSnapshot({ libraryId: DEFAULT_LIBRARY_ID });
      expect(
        restarted.programmaticGitHeadPaths().some((p) => p.includes("draft")),
      ).toBe(false);

      assertZeroLeaks(sim);
      assertZeroLeaks(restarted);
      assertSafeHygiene(restarted, ws);
    });
  });

  test("d14-followup-inherits-protected-parent: parent immutable, follow-up starts protected, links leak no clue", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedSyntheticNote(
        makeNote({
          noteId: "note-parent-prot",
          category: "Question",
          body: "Archived protected parent " + tokenAt(0),
          agentKeepOut: true,
          processingState: "Archived",
          archiveYear: "2026",
          revision: 3,
          resolution: {
            noteId: "note-parent-prot",
            batchId: "pbatch-001",
            processedAt: DEFAULT_TIMESTAMP,
            resultSummary: "Protected parent outcome " + tokenAt(2),
          },
        }),
      );

      const followUpRes = await sim.createNote({
        operationId: "op-d14-fu",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-fu-01",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Question",
        body: "Non-sensitive follow-up wording.",
        agentKeepOut: false,
        parentNoteId: "note-parent-prot",
        anchor: makeArticleAnchor(),
      });
      expect(followUpRes.status).toBe(201);
      expect(followUpRes.agentKeepOut).toBe(true);

      // Follow-up initially unqueued while protected.
      const qBefore = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d14-1",
      });
      expect(qBefore.items.map((i) => i.noteId)).not.toContain("note-fu-01");

      // Explicitly lift protection on follow-up ONLY; parent stays immutable & protected.
      const liftRes = await sim.setProtection({
        operationId: "op-d14-lift",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-fu-01",
        agentKeepOut: false,
        confirmRemoval: true,
      });
      expect(liftRes.status).toBe(200);
      expect(liftRes.agentKeepOut).toBe(false);
      expect(
        sim.programmaticCheckNote(
          "note-parent-prot",
          (rec) =>
            rec.processingState === "Archived" &&
            rec.agentKeepOut === true &&
            rec.revision === 3 &&
            rec.resolution !== undefined,
        ),
      ).toBe(true);

      // Queue and read follow-up as agent; verify zero parent clue or ID exposed.
      const qAfter = await sim.notesQueue({
        libraryId: DEFAULT_LIBRARY_ID,
        batchId: "batch-d14-2",
      });
      const fuEntry = qAfter.items.find((i) => i.noteId === "note-fu-01");
      expect(fuEntry).toBeDefined();

      const readFu = await sim.notesRead({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-fu-01",
        expectedRevision: fuEntry?.revision ?? 2,
        grantId: fuEntry?.grantId ?? "",
      });
      expect(readFu.status).toBe(200);
      expect("parentNoteId" in (readFu.note ?? {})).toBe(false);

      const agentLink = await sim.readFollowUpLinkForCaller({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-fu-01",
        callerRole: "agent",
      });
      expect(agentLink).toEqual({ status: 200, hasVisibleParentLink: false });

      const userLink = await sim.readFollowUpLinkForCaller({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-fu-01",
        callerRole: "user",
      });
      expect(userLink).toEqual({
        status: 200,
        hasVisibleParentLink: true,
        parentNoteId: "note-parent-prot",
      });

      // Ensure parent ID itself never leaked across any forbidden channel.
      const parentClueAudit = auditChannelsForLeaks(sim.channels, [
        ...PROTECTED_TOKENS,
        "note-parent-prot",
      ]);
      expect(parentClueAudit.passed).toBe(true);
      expect(parentClueAudit.totalLeaks).toBe(0);
      assertSafeHygiene(sim, ws);
    });
  });

  test("d29-empty-body-validation: empty Bookmark returns 201 and whitespace-only Question returns 400", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);

      const okBookmark = await sim.createNote({
        operationId: "op-d29-bm",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d29-bm",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Bookmark",
        body: "",
        anchor: makeArticleAnchor(),
      });
      expect(okBookmark.status).toBe(201);

      const badQuestion = await sim.createNote({
        operationId: "op-d29-q",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d29-q",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Question",
        body: "   \n\t ",
        anchor: makeArticleAnchor(),
      });
      expect(badQuestion.status).toBe(400);

      const badHighlight = await sim.createNote({
        operationId: "op-d29-color",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d29-color",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Question",
        body: "Valid body",
        anchor: makeSelectionAnchor("selection"),
        highlightColor: "Green",
      });
      expect(badHighlight.status).toBe(400);

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("d32-snapshot-aggregate-only: preserves user staging, counts withdrawal/restore as updated, no empty commit", async () => {
    await withWorkspace(async (ws) => {
      const sim = new PersonalStoreSimulator(ws);
      sim.seedUserStagedFile("user-staged.txt", "unrelated user work");
      sim.saveDraft(
        "draft-d32",
        DEFAULT_ARTICLE_ID,
        "Device draft " + tokenAt(0),
      );

      const initialHeadCount = sim.programmaticGitHeadCount();
      const emptyReceipt = await sim.notesSnapshot({
        libraryId: DEFAULT_LIBRARY_ID,
      });
      expect(emptyReceipt).toEqual({
        added: 0,
        updated: 0,
        archived: 0,
        commitId: "",
      });
      expect(sim.programmaticGitHeadCount()).toBe(initialHeadCount);

      // Add a protected note, withdraw note-a-001, restore note-a-004.
      const created = await sim.createNote({
        operationId: "op-d32-add",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d32-prot",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Personal Note",
        body: "Protected note for snapshot counts " + tokenAt(1),
        agentKeepOut: true,
        anchor: makeArticleAnchor(),
      });
      expect(created.status).toBe(201);

      const withdrew = await sim.withdrawNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-a-001",
        expectedRevision: 1,
      });
      expect(withdrew.status).toBe(200);

      const restored = await sim.restoreNote({
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-a-004",
        expectedRevision: 2,
      });
      expect(restored.status).toBe(200);

      const cutoffMs = Date.parse(sim.currentClockIso());
      sim.advanceClockMs(60_000);

      // Post-cutoff write must be deferred to the next snapshot.
      const postCutoff = await sim.createNote({
        operationId: "op-d32-post",
        libraryId: DEFAULT_LIBRARY_ID,
        noteId: "note-d32-deferred",
        articleId: DEFAULT_ARTICLE_ID,
        category: "Personal Note",
        body: "Deferred post-cutoff protected note " + tokenAt(2),
        agentKeepOut: true,
        anchor: makeArticleAnchor(),
      });
      expect(postCutoff.status).toBe(201);

      const firstReceipt = await sim.notesSnapshot({
        libraryId: DEFAULT_LIBRARY_ID,
        cutoffMs,
      });
      expect(Object.keys(firstReceipt).sort()).toEqual([
        "added",
        "archived",
        "commitId",
        "updated",
      ]);
      expect(firstReceipt.added).toBe(1);
      expect(firstReceipt.updated).toBe(2);
      expect(firstReceipt.archived).toBe(0);
      expect(firstReceipt.commitId.length).toBeGreaterThan(0);
      expect(sim.programmaticGitHeadCount()).toBe(initialHeadCount + 1);
      expect(sim.programmaticGitStagedPaths()).toEqual(["user-staged.txt"]);
      const headPaths = sim.programmaticGitHeadPaths();
      expect(headPaths).not.toContain("user-staged.txt");
      expect(headPaths.some((p) => p.includes("draft"))).toBe(false);
      expect(headPaths.some((p) => p.includes("note-d32-deferred"))).toBe(
        false,
      );

      // Next snapshot picks up the deferred post-cutoff write only.
      const secondReceipt = await sim.notesSnapshot({
        libraryId: DEFAULT_LIBRARY_ID,
      });
      expect(secondReceipt.added).toBe(1);
      expect(secondReceipt.updated).toBe(0);
      expect(secondReceipt.archived).toBe(0);
      expect(secondReceipt.commitId.length).toBeGreaterThan(0);
      expect(sim.programmaticGitHeadCount()).toBe(initialHeadCount + 2);
      expect(sim.programmaticGitStagedPaths()).toEqual(["user-staged.txt"]);

      // Subsequent snapshot with no changes returns zeros + "" without creating a commit.
      const thirdReceipt = await sim.notesSnapshot({
        libraryId: DEFAULT_LIBRARY_ID,
      });
      expect(thirdReceipt).toEqual({
        added: 0,
        updated: 0,
        archived: 0,
        commitId: "",
      });
      expect(sim.programmaticGitHeadCount()).toBe(initialHeadCount + 2);

      assertZeroLeaks(sim);
      assertSafeHygiene(sim, ws);
    });
  });

  test("negative control: auditChannelsForLeaks detects injected tokens across mock channels without exposing them", () => {
    const mockChannels: AuditableChannels = {
      queueResponse: [],
      readResponse: [],
      errorResponse: ["Mock error payload containing " + tokenAt(0)],
      logs: ["Mock log line containing " + tokenAt(2)],
      traces: [],
      screenshots: [],
      snapshotReceipt: [],
    };
    const audit = auditChannelsForLeaks(mockChannels, PROTECTED_TOKENS);
    expect(audit).toEqual({
      passed: false,
      totalLeaks: 2,
      channelLeakCounts: {
        queueResponse: 0,
        readResponse: 0,
        errorResponse: 1,
        logs: 1,
        traces: 0,
        screenshots: 0,
        snapshotReceipt: 0,
      },
    });
    // Ensure return structure contains strictly numeric counts and boolean verdict only.
    expect(Object.keys(audit).sort()).toEqual([
      "channelLeakCounts",
      "passed",
      "totalLeaks",
    ]);

    const encodedLeakChannels: AuditableChannels = {
      queueResponse: [],
      readResponse: [],
      errorResponse: [],
      logs: [],
      traces: [Buffer.from(tokenAt(1), "utf8").toString("base64")],
      screenshots: [],
      snapshotReceipt: [],
    };
    const encodedAudit = auditChannelsForLeaks(
      encodedLeakChannels,
      PROTECTED_TOKENS,
    );
    expect(encodedAudit).toEqual({
      passed: false,
      totalLeaks: 1,
      channelLeakCounts: {
        queueResponse: 0,
        readResponse: 0,
        errorResponse: 0,
        logs: 0,
        traces: 1,
        screenshots: 0,
        snapshotReceipt: 0,
      },
    });

    const hygieneAudit = auditErrorAndLogHygiene(
      {
        queueResponse: [],
        readResponse: [],
        errorResponse: ["failed at /home/synthetic/example"],
        logs: ["body=secret-note-text Authorization: Bearer fake"],
        traces: [],
        screenshots: [],
        snapshotReceipt: [],
      },
      { privateBodies: ["secret-note-text"] },
    );
    expect(hygieneAudit).toEqual({
      passed: false,
      violationCounts: {
        absolutePaths: 1,
        rawBodies: 1,
        rawRequests: 1,
      },
    });
  });
});
