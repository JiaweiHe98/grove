import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { buildStaticSite } from "../build/index.js";
import { runGroveCli } from "../cli/index.js";
import { checkKnowledgeLibrary } from "../content/index.js";
import { GROVE_ERROR_CODES } from "../core/index.js";
import {
  DraftsService,
  FavoritesService,
  NotesService,
  NotesWorkflowService,
  WorkflowError,
  getLibraryIsolatedDir,
  getLibraryOperationsDir,
  getLibraryParkedDir,
  loadUserNotices,
  type WorkflowChannel,
  type WorkflowFaultHooks,
} from "../personal/index.js";

const LIB_ALPHA_FIXTURE = resolve("tests/fixtures/libraries/lib-alpha");
const PERS_ALPHA_FIXTURE = resolve(
  "tests/fixtures/personal/lib-alpha-personal",
);
const F06_EXPECTATIONS = JSON.parse(
  readFileSync(
    resolve("tests/expectations/f06-protection-and-annotations.json"),
    "utf8",
  ),
) as {
  readonly syntheticProtectedTokens: readonly string[];
};

const PROTECTED_TOKENS = F06_EXPECTATIONS.syntheticProtectedTokens;
const LIBRARY_ID = "lib-alpha";
const ARTICLE_ID = "kb-aperture";
const CONTENT_VERSION =
  "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b";

interface WorkflowTempEnv {
  readonly rootDir: string;
  readonly knowledgeDir: string;
  readonly personalDir: string;
  readonly groveHomeDir: string;
  readonly channels: Record<WorkflowChannel | "screenshots", string[]>;
  recordChannel(
    channel: WorkflowChannel | "screenshots",
    payload: unknown,
  ): void;
  cleanup(): void;
}

const activeEnvs: WorkflowTempEnv[] = [];

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Grove Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Grove Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepoWithBaseline(dir: string, message: string): string {
  runGit(dir, ["init"]);
  runGit(dir, ["config", "user.name", "Grove Test"]);
  runGit(dir, ["config", "user.email", "test@example.invalid"]);
  runGit(dir, ["add", "-A"]);
  runGit(dir, ["commit", "-m", message]);
  return runGit(dir, ["rev-parse", "HEAD"]);
}

function createTempEnv(): WorkflowTempEnv {
  const rootDir = mkdtempSync(join(tmpdir(), "grove-m3-04-"));
  const knowledgeDir = join(rootDir, "knowledge");
  const personalDir = join(rootDir, "personal");
  const groveHomeDir = join(rootDir, "grove-home");
  cpSync(LIB_ALPHA_FIXTURE, knowledgeDir, { recursive: true });
  cpSync(PERS_ALPHA_FIXTURE, personalDir, { recursive: true });
  mkdirSync(groveHomeDir, { recursive: true });

  initGitRepoWithBaseline(knowledgeDir, "init knowledge");
  initGitRepoWithBaseline(personalDir, "init personal");

  const channels: Record<WorkflowChannel | "screenshots", string[]> = {
    queueResponse: [],
    readResponse: [],
    errorResponse: [],
    logs: [],
    traces: [],
    screenshots: [],
    snapshotReceipt: [],
  };

  const env: WorkflowTempEnv = {
    rootDir,
    knowledgeDir,
    personalDir,
    groveHomeDir,
    channels,
    recordChannel(channel, payload) {
      channels[channel].push(
        typeof payload === "string" ? payload : JSON.stringify(payload),
      );
    },
    cleanup() {
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
  activeEnvs.push(env);
  return env;
}

afterEach(() => {
  while (activeEnvs.length > 0) {
    activeEnvs.pop()?.cleanup();
  }
});

function makeArticleAnchor(): {
  scope: "article";
  contentVersion: string;
  textVersion: string;
} {
  return {
    scope: "article",
    contentVersion: CONTENT_VERSION,
    textVersion: "1.0.0",
  };
}

function makeWorkflow(
  env: WorkflowTempEnv,
  options?: {
    readonly now?: () => number;
    readonly hooks?: WorkflowFaultHooks;
  },
): NotesWorkflowService {
  return new NotesWorkflowService({
    groveHome: env.groveHomeDir,
    libraryId: LIBRARY_ID,
    knowledgeRoot: env.knowledgeDir,
    personalRoot: env.personalDir,
    ...(options?.now !== undefined ? { now: options.now } : {}),
    ...(options?.hooks !== undefined ? { hooks: options.hooks } : {}),
    onEvent: (ch, payload) => env.recordChannel(ch, payload),
  });
}

function makeNotesService(
  env: WorkflowTempEnv,
  now?: () => number,
): NotesService {
  return new NotesService({
    groveHome: env.groveHomeDir,
    libraryId: LIBRARY_ID,
    personalRoot: env.personalDir,
    ...(now !== undefined ? { now } : {}),
  });
}

function makeKnowledgeEditBundle(
  env: WorkflowTempEnv,
  batchId: string,
  extraLine: string,
  iso = "2026-12-30T10:00:00Z",
): Record<string, string> {
  const aperturePath = "content/optics/aperture.md";
  const original = readFileSync(join(env.knowledgeDir, aperturePath), "utf8");
  const updated = `${original}\n${extraLine}\n`;
  const changeBatch = {
    schemaVersion: 1,
    libraryId: LIBRARY_ID,
    batchId,
    repositoryKind: "knowledge",
    recordedAt: iso,
    events: [
      {
        eventId: `ev-${batchId}`,
        batchId,
        subjectType: "article",
        subjectId: ARTICLE_ID,
        affectedArticleIds: [ARTICLE_ID],
        kind: "Updated",
        time: iso,
        summary: "Clarify diffraction note wording.",
        visibility: "public",
      },
    ],
  };
  return {
    [aperturePath]: updated,
    [`records/changes/${batchId}.json`]:
      JSON.stringify(changeBatch, null, 2) + "\n",
  };
}

function assertZeroProtectedLeaks(env: WorkflowTempEnv): void {
  let totalLeaks = 0;
  for (const [, entries] of Object.entries(env.channels)) {
    const joined = entries.join("\n");
    for (const token of PROTECTED_TOKENS) {
      if (joined.includes(token)) {
        totalLeaks++;
      }
    }
  }
  expect(totalLeaks).toBe(0);
}

function assertNoPathOrBodyHygieneLeaks(
  env: WorkflowTempEnv,
  extraForbiddenStrings: readonly string[] = [],
): void {
  const forbidden = [
    env.rootDir,
    env.knowledgeDir,
    env.personalDir,
    env.groveHomeDir,
    ...extraForbiddenStrings,
  ];
  const inspectedChannels = [
    ...env.channels.errorResponse,
    ...env.channels.logs,
    ...env.channels.traces,
    ...env.channels.snapshotReceipt,
  ].join("\n");
  let violations = 0;
  for (const target of forbidden) {
    if (target.length > 0 && inspectedChannels.includes(target)) {
      violations++;
    }
  }
  expect(violations).toBe(0);
}

async function expectWorkflowError(
  promise: Promise<unknown>,
  expectedStatus: number,
  expectedCode?: string,
): Promise<WorkflowError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(WorkflowError);
    const wf = err as WorkflowError;
    expect(wf.status).toBe(expectedStatus);
    if (expectedCode !== undefined) {
      expect(wf.code).toBe(expectedCode);
    }
    return wf;
  }
  throw new Error(
    `Expected WorkflowError status ${String(expectedStatus)}, but resolved`,
  );
}

function writeRawFile(baseDir: string, relPath: string, content: string): void {
  const full = join(baseDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function getStagedPaths(repoDir: string): string[] {
  const out = runGit(repoDir, ["diff", "--cached", "--name-only"]);
  return out.length === 0 ? [] : out.split(/\r?\n/).filter(Boolean);
}

describe("M3-04 restricted grove notes workflow, isolated commits, and snapshots", () => {
  test("F06 fail-closed: protected, corrupt, unknown, duplicate, and revoked grants return 403/409 with zero leaks", async () => {
    const env = createTempEnv();
    const notesSvc = makeNotesService(env);
    const wf = makeWorkflow(env);

    // Seed corrupt JSON, null agentKeepOut, unknown processingState, and duplicate noteId.
    writeRawFile(
      env.personalDir,
      `active/${ARTICLE_ID}/note-corrupt-01.json`,
      `{"noteId":"note-corrupt-01","body":"${PROTECTED_TOKENS[1]}"`,
    );
    writeRawFile(
      env.personalDir,
      `active/${ARTICLE_ID}/note-null-keepout.json`,
      JSON.stringify({
        schemaVersion: 1,
        noteId: "note-null-keepout",
        libraryId: LIBRARY_ID,
        articleId: ARTICLE_ID,
        revision: 1,
        category: "Question",
        agentKeepOut: null,
        body: PROTECTED_TOKENS[1],
        initialAnchor: makeArticleAnchor(),
        anchor: makeArticleAnchor(),
        processingState: "Active",
        attachmentState: "Attached",
        createdAt: "2026-12-30T10:00:00Z",
        updatedAt: "2026-12-30T10:00:00Z",
      }),
    );
    writeRawFile(
      env.personalDir,
      `active/${ARTICLE_ID}/note-unknown-state.json`,
      JSON.stringify({
        schemaVersion: 1,
        noteId: "note-unknown-state",
        libraryId: LIBRARY_ID,
        articleId: ARTICLE_ID,
        revision: 1,
        category: "Question",
        agentKeepOut: false,
        body: PROTECTED_TOKENS[2],
        initialAnchor: makeArticleAnchor(),
        anchor: makeArticleAnchor(),
        processingState: "Mystery",
        attachmentState: "Attached",
        createdAt: "2026-12-30T10:00:00Z",
        updatedAt: "2026-12-30T10:00:00Z",
      }),
    );
    const dup = await notesSvc.createNote({
      operationId: "op-dup-seed",
      articleId: ARTICLE_ID,
      category: "Question",
      body: `Duplicate synthetic token ${PROTECTED_TOKENS[0]}`,
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    writeRawFile(
      env.personalDir,
      `active/kb-bayes-mixed/${dup.body.noteId}.json`,
      JSON.stringify({
        ...dup.body,
        articleId: "kb-bayes-mixed",
        revision: 2,
      }),
    );

    const queued = await wf.queue({ batchId: "batch-f06-check" });
    const ids = queued.items.map((item) => item.noteId);
    expect(ids).toContain("note-a-001");
    expect(ids).not.toContain("note-a-002"); // Personal Note excluded
    expect(ids).not.toContain("note-a-003"); // Agent Keep Out excluded
    expect(ids).not.toContain("note-corrupt-01");
    expect(ids).not.toContain("note-null-keepout");
    expect(ids).not.toContain("note-unknown-state");
    expect(ids).not.toContain(dup.body.noteId);

    // Forged grant, initially protected, corrupt, duplicate -> 403 FORBIDDEN.
    for (const target of [
      "note-a-003",
      "note-corrupt-01",
      "note-null-keepout",
      "note-unknown-state",
      dup.body.noteId,
    ]) {
      await expectWorkflowError(
        wf.read({
          noteId: target,
          expectedRevision: 1,
          grantId: "grant-forged-001",
        }),
        403,
        GROVE_ERROR_CODES.FORBIDDEN,
      );
    }

    // Queue a valid unprotected note, then protect it -> read returns 409 GRANT_INVALIDATED.
    const created = await notesSvc.createNote({
      operationId: "op-prot-after-queue",
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Temporary question before protection",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const q2 = await wf.queue({ batchId: "batch-f06-q2" });
    const entry = q2.items.find((i) => i.noteId === created.body.noteId)!;
    expect(entry).toBeDefined();

    await notesSvc.updateProtection(created.body.noteId, {
      operationId: "op-enable-prot",
      expectedRevision: created.body.revision,
      agentKeepOut: true,
    });
    await expectWorkflowError(
      wf.read({
        noteId: created.body.noteId,
        expectedRevision: entry.revision,
        grantId: entry.grantId,
      }),
      409,
      GROVE_ERROR_CODES.GRANT_INVALIDATED,
    );

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env, [
      "Temporary question before protection",
    ]);
  });

  test("D32 explicit individual selection and aggregate-only snapshots preserve staging, drafts, and cutoff", async () => {
    const t0 = Date.parse("2026-12-30T10:00:00Z");
    const env = createTempEnv();
    const notesSvc = makeNotesService(env, () => t0);
    const favSvc = new FavoritesService({
      groveHome: env.groveHomeDir,
      libraryId: LIBRARY_ID,
      personalRoot: env.personalDir,
      now: () => t0,
    });
    const draftsSvc = new DraftsService({
      groveHome: env.groveHomeDir,
      libraryId: LIBRARY_ID,
      now: () => t0,
    });
    const wf = makeWorkflow(env, { now: () => t0 });

    // Empty snapshot immediately after baseline commit produces 0/0/0/"" and no commit.
    const headBefore = runGit(env.personalDir, ["rev-parse", "HEAD"]);
    const emptyReceipt = await wf.snapshot({ cutoffMs: t0 + 60_000 });
    expect(emptyReceipt).toEqual({
      added: 0,
      updated: 0,
      archived: 0,
      commitId: "",
    });
    expect(runGit(env.personalDir, ["rev-parse", "HEAD"])).toBe(headBefore);

    // D32 explicit selection: Personal Note disallowed in general queue, allowed individually only if unprotected.
    await expectWorkflowError(
      wf.queue({ category: "Personal Note" }),
      403,
      GROVE_ERROR_CODES.FORBIDDEN,
    );
    const unprotectedPersonal = await notesSvc.createNote({
      operationId: "op-personal-unprot",
      articleId: ARTICLE_ID,
      category: "Personal Note",
      body: "Explicitly allowed individual personal note.",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const protectedPersonal = await notesSvc.createNote({
      operationId: "op-personal-prot",
      articleId: ARTICLE_ID,
      category: "Personal Note",
      body: `Protected personal note ${PROTECTED_TOKENS[0]}`,
      agentKeepOut: true,
      anchor: makeArticleAnchor(),
    });

    const indQueue = await wf.queue({
      batchId: "batch-ind-01",
      explicitNoteId: unprotectedPersonal.body.noteId,
    });
    expect(indQueue.items).toHaveLength(1);
    expect(indQueue.items[0]!.noteId).toBe(unprotectedPersonal.body.noteId);
    const indRead = await wf.read({
      noteId: unprotectedPersonal.body.noteId,
      expectedRevision: indQueue.items[0]!.revision,
      grantId: indQueue.items[0]!.grantId,
    });
    expect(indRead.note.body).toBe(
      "Explicitly allowed individual personal note.",
    );

    // Agent Keep Out overrides explicit selection.
    await expectWorkflowError(
      wf.queue({
        batchId: "batch-ind-deny",
        explicitNoteId: protectedPersonal.body.noteId,
      }),
      403,
      GROVE_ERROR_CODES.FORBIDDEN,
    );

    // Also withdraw note-a-001 (counts as updated), update favorites.json, write a device draft, and stage unrelated file.
    await notesSvc.withdrawNote("note-a-001", {
      operationId: "op-withdraw-a001",
      expectedRevision: 1,
    });
    await favSvc.putFavorite("kb-exposure-quick", {
      operationId: "op-fav-snap",
      favorited: true,
    });
    await draftsSvc.putDraft("draft-priv-01", {
      articleId: ARTICLE_ID,
      category: "Personal Note",
      body: "Device-private draft must stay out of Git and snapshots.",
    });

    // Set file mtimes cleanly within cutoff; create one post-cutoff note.
    const cutoffMs = t0 + 10_000;
    const postCutoffNote = await notesSvc.createNote({
      operationId: "op-post-cutoff",
      articleId: ARTICLE_ID,
      category: "Bookmark",
      body: "",
      anchor: makeArticleAnchor(),
    });
    const touchPast = (relPath: string, ms: number): void => {
      const full = join(env.personalDir, relPath);
      const sec = ms / 1000;
      utimesSync(full, sec, sec);
    };
    touchPast(
      `active/${ARTICLE_ID}/${unprotectedPersonal.body.noteId}.json`,
      t0,
    );
    touchPast(`active/${ARTICLE_ID}/${protectedPersonal.body.noteId}.json`, t0);
    touchPast(`withdrawn/${ARTICLE_ID}/note-a-001.json`, t0);
    touchPast("favorites.json", t0);
    touchPast(
      `active/${ARTICLE_ID}/${postCutoffNote.body.noteId}.json`,
      cutoffMs + 60_000,
    );

    // Unrelated user-staged file in personal repo must remain staged.
    writeRawFile(env.personalDir, "user-scratch.txt", "keep-staged\n");
    runGit(env.personalDir, ["add", "--", "user-scratch.txt"]);

    const receipt1 = await wf.snapshot({ cutoffMs });
    expect(Object.keys(receipt1).sort()).toEqual([
      "added",
      "archived",
      "commitId",
      "updated",
    ]);
    // Added: unprotectedPersonal + protectedPersonal (2). Updated: note-a-001 withdrawn + favorites.json (2).
    expect(receipt1.added).toBe(2);
    expect(receipt1.updated).toBe(2);
    expect(receipt1.archived).toBe(0);
    expect(receipt1.commitId).toMatch(/^[0-9a-f]{40}$/);

    // User staging preserved; device drafts & post-cutoff note excluded from HEAD commit.
    expect(getStagedPaths(env.personalDir)).toEqual(["user-scratch.txt"]);
    const committedTree = runGit(env.personalDir, [
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
    ]);
    expect(committedTree).toContain(
      `active/${ARTICLE_ID}/${protectedPersonal.body.noteId}.json`,
    );
    expect(committedTree).not.toContain("user-scratch.txt");
    expect(committedTree).not.toContain("note-drafts");
    expect(committedTree).not.toContain(postCutoffNote.body.noteId);

    // Second snapshot advancing cutoff picks up the deferred post-cutoff Bookmark.
    const receipt2 = await wf.snapshot({ cutoffMs: cutoffMs + 120_000 });
    expect(receipt2.added).toBe(1);
    expect(receipt2.updated).toBe(0);
    expect(receipt2.archived).toBe(0);
    expect(receipt2.commitId).toMatch(/^[0-9a-f]{40}$/);
    expect(getStagedPaths(env.personalDir)).toEqual(["user-scratch.txt"]);

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env, [
      "Device-private draft must stay out of Git and snapshots.",
    ]);
  });

  test("D04 and D29: protection or withdrawal before commit parks isolated edits without touching knowledge repo", async () => {
    const env = createTempEnv();
    const notesSvc = makeNotesService(env);
    const wf = makeWorkflow(env);

    // D29 empty Bookmark allowed; whitespace-only Question rejected.
    const bm = await notesSvc.createNote({
      operationId: "op-d29-bm",
      articleId: ARTICLE_ID,
      category: "Bookmark",
      body: "",
      anchor: makeArticleAnchor(),
    });
    expect(bm.statusCode).toBe(201);
    await expect(
      notesSvc.createNote({
        operationId: "op-d29-q-blank",
        articleId: ARTICLE_ID,
        category: "Question",
        body: "  \n\t ",
        anchor: makeArticleAnchor(),
      }),
    ).rejects.toMatchObject({ code: GROVE_ERROR_CODES.INVALID_NOTE });

    // Seed unrelated user-staged file in knowledge repo.
    writeRawFile(
      env.knowledgeDir,
      "content/field-notes/user-wip.md",
      "# WIP\n",
    );
    runGit(env.knowledgeDir, ["add", "--", "content/field-notes/user-wip.md"]);
    const kHeadBefore = runGit(env.knowledgeDir, ["rev-parse", "HEAD"]);

    // Case 1: Protection enabled after staging isolated edit before commit.
    const queued = await wf.queue({ batchId: "batch-d04-01" });
    const qItem = queued.items.find((i) => i.noteId === "note-a-001")!;
    await wf.begin({
      operationId: "op-d04-prot",
      noteId: qItem.noteId,
      expectedRevision: qItem.revision,
      grantId: qItem.grantId,
      batchId: "batch-d04-01",
      mode: "edit",
    });
    await wf.stageIsolatedEdit({
      operationId: "op-d04-prot",
      noteId: qItem.noteId,
      isolatedFiles: makeKnowledgeEditBundle(
        env,
        "batch-d04-01",
        "Proposed isolated edit.",
      ),
    });

    await notesSvc.updateProtection(qItem.noteId, {
      operationId: "op-d04-enable-prot",
      expectedRevision: qItem.revision,
      agentKeepOut: true,
    });

    const commitErr = await expectWorkflowError(
      wf.commit({
        operationId: "op-d04-prot",
        noteId: qItem.noteId,
        batchId: "batch-d04-01",
      }),
      409,
      GROVE_ERROR_CODES.OPERATION_PARKED,
    );
    expect(commitErr.disposition).toBe("parked-for-user-only");
    expect(runGit(env.knowledgeDir, ["rev-parse", "HEAD"])).toBe(kHeadBefore);
    expect(getStagedPaths(env.knowledgeDir)).toEqual([
      "content/field-notes/user-wip.md",
    ]);
    expect(
      existsSync(
        getLibraryParkedDir(env.groveHomeDir, LIBRARY_ID, "op-d04-prot"),
      ),
    ).toBe(true);
    expect(
      existsSync(
        getLibraryIsolatedDir(env.groveHomeDir, LIBRARY_ID, "op-d04-prot"),
      ),
    ).toBe(false);

    // Resume stays parked forever.
    await expectWorkflowError(
      wf.resume({ operationId: "op-d04-prot", noteId: qItem.noteId }),
      409,
      GROVE_ERROR_CODES.OPERATION_PARKED,
    );
    const notices = await loadUserNotices(env.groveHomeDir, LIBRARY_ID);
    expect(
      notices.some(
        (n) =>
          n.operationId === "op-d04-prot" &&
          n.code === "PARKED_FOR_USER_DISPOSITION",
      ),
    ).toBe(true);

    // Case 2: Withdrawal before commit also parks cleanly.
    const wNote = await notesSvc.createNote({
      operationId: "op-d29-note",
      articleId: ARTICLE_ID,
      category: "Correction",
      body: "Fix caption text",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const wQueue = await wf.queue({ batchId: "batch-d29-wd" });
    const wItem = wQueue.items.find((i) => i.noteId === wNote.body.noteId)!;
    await wf.begin({
      operationId: "op-d29-wd",
      noteId: wItem.noteId,
      expectedRevision: wItem.revision,
      grantId: wItem.grantId,
      batchId: "batch-d29-wd",
      isolatedFiles: makeKnowledgeEditBundle(
        env,
        "batch-d29-wd",
        "Withdrawal race edit.",
      ),
    });
    await notesSvc.withdrawNote(wItem.noteId, {
      operationId: "op-d29-withdraw",
      expectedRevision: wItem.revision,
    });
    await expectWorkflowError(
      wf.commit({
        operationId: "op-d29-wd",
        noteId: wItem.noteId,
        batchId: "batch-d29-wd",
      }),
      409,
      GROVE_ERROR_CODES.OPERATION_PARKED,
    );
    expect(runGit(env.knowledgeDir, ["rev-parse", "HEAD"])).toBe(kHeadBefore);

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env);
  });

  test("D05: protection after knowledge commit preserves commit, blocks archive, and emits user-only notice", async () => {
    const env = createTempEnv();
    const notesSvc = makeNotesService(env);
    const wf = makeWorkflow(env);

    // Stage an unrelated file in knowledge repo to confirm isolated commit leaves it untouched.
    writeRawFile(env.knowledgeDir, "content/optics/notes-wip.md", "# Draft\n");
    runGit(env.knowledgeDir, ["add", "--", "content/optics/notes-wip.md"]);

    const note = await notesSvc.createNote({
      operationId: "op-d05-seed",
      articleId: ARTICLE_ID,
      category: "Correction",
      body: "Clarify approximation wording.",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const q = await wf.queue({ batchId: "batch-d05-01" });
    const item = q.items.find((i) => i.noteId === note.body.noteId)!;

    await wf.begin({
      operationId: "op-d05-op",
      noteId: item.noteId,
      expectedRevision: item.revision,
      grantId: item.grantId,
      batchId: "batch-d05-01",
      isolatedFiles: makeKnowledgeEditBundle(
        env,
        "batch-d05-01",
        "Clarified monochromatic approximation note.",
      ),
    });
    const committed = await wf.commit({
      operationId: "op-d05-op",
      noteId: item.noteId,
      batchId: "batch-d05-01",
    });
    expect(committed.commitRef).toMatch(/^[0-9a-f]{40}$/);
    expect(getStagedPaths(env.knowledgeDir)).toEqual([
      "content/optics/notes-wip.md",
    ]);

    // User enables protection AFTER commit, BEFORE archive.
    await notesSvc.updateProtection(item.noteId, {
      operationId: "op-d05-prot",
      expectedRevision: item.revision,
      agentKeepOut: true,
    });
    await expectWorkflowError(
      wf.archive({
        operationId: "op-d05-op",
        noteId: item.noteId,
        resultSummary: "Updated wording",
      }),
      409,
      GROVE_ERROR_CODES.GRANT_INVALIDATED,
    );

    // Double consecutive resume stays halted with zero rollback and zero duplicate commit.
    await expectWorkflowError(
      wf.resume({
        operationId: "op-d05-op",
        noteId: item.noteId,
        resultSummary: "Updated wording",
      }),
      409,
      GROVE_ERROR_CODES.GRANT_INVALIDATED,
    );
    await expectWorkflowError(
      wf.resume({
        operationId: "op-d05-op",
        noteId: item.noteId,
        resultSummary: "Updated wording",
      }),
      409,
      GROVE_ERROR_CODES.GRANT_INVALIDATED,
    );

    expect(runGit(env.knowledgeDir, ["rev-parse", "HEAD"])).toBe(
      committed.commitRef,
    );
    expect(
      readFileSync(
        join(env.knowledgeDir, "content/optics/aperture.md"),
        "utf8",
      ),
    ).toContain("Clarified monochromatic approximation note.");
    expect(notesSvc.getNote(item.noteId).processingState).toBe("Active");
    const notices = await loadUserNotices(env.groveHomeDir, LIBRARY_ID);
    expect(
      notices.some(
        (n) =>
          n.operationId === "op-d05-op" &&
          n.code === "COMMITTED_REQUIRES_USER_OUTCOME",
      ),
    ).toBe(true);

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env);
  });

  test("D11, D12, and D14: withdrawal/restore, draft isolation, and protected parent link omission", async () => {
    const env = createTempEnv();
    const notesSvc = makeNotesService(env);
    const wf = makeWorkflow(env);

    // D11: withdraw invalidates grant; restore preserves agentKeepOut and never revives old grant.
    const d11 = await notesSvc.createNote({
      operationId: "op-d11-seed",
      articleId: ARTICLE_ID,
      category: "Improvement",
      body: "Add table note",
      agentKeepOut: true,
      anchor: makeArticleAnchor(),
    });
    const withdrawn = await notesSvc.withdrawNote(d11.body.noteId, {
      operationId: "op-d11-wd",
      expectedRevision: d11.body.revision,
    });
    const restored = await notesSvc.restoreNote(d11.body.noteId, {
      operationId: "op-d11-rs",
      expectedRevision: withdrawn.body.revision,
    });
    expect(restored.body.agentKeepOut).toBe(true);

    // D11 with unprotected queued note: grant invalidates on withdraw and stays invalid after restore.
    const d11u = await notesSvc.createNote({
      operationId: "op-d11u-seed",
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Check angle",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const q = await wf.queue({ batchId: "batch-d11u" });
    const item = q.items.find((i) => i.noteId === d11u.body.noteId)!;
    const wd2 = await notesSvc.withdrawNote(item.noteId, {
      operationId: "op-d11u-wd",
      expectedRevision: item.revision,
    });
    await notesSvc.restoreNote(item.noteId, {
      operationId: "op-d11u-rs",
      expectedRevision: wd2.body.revision,
    });
    await expectWorkflowError(
      wf.read({
        noteId: item.noteId,
        expectedRevision: item.revision,
        grantId: item.grantId,
      }),
      409,
      GROVE_ERROR_CODES.GRANT_INVALIDATED,
    );

    // D12: device drafts stay isolated from queue and snapshot.
    const drafts = new DraftsService({
      groveHome: env.groveHomeDir,
      libraryId: LIBRARY_ID,
    });
    await drafts.putDraft("draft-d12", {
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Unfinished draft question",
    });
    const otherLibDrafts = new DraftsService({
      groveHome: env.groveHomeDir,
      libraryId: "lib-beta",
    });
    let crossLibErr: unknown;
    try {
      otherLibDrafts.getDraft("draft-d12");
    } catch (err) {
      crossLibErr = err;
    }
    expect(crossLibErr).toMatchObject({
      code: GROVE_ERROR_CODES.NOT_FOUND,
    });
    expect(drafts.getDraft("draft-d12")).toBeDefined();

    // D14: follow-up inherits protected archived parent; unprotected follow-up omits parentNoteId clue.
    // Fixture note-a-006 starts Archived and unprotected; protect it before creating the follow-up.
    const initialParent = notesSvc.getNote("note-a-006");
    expect(initialParent.processingState).toBe("Archived");
    const protectedParentRes = await notesSvc.updateProtection(
      initialParent.noteId,
      {
        operationId: "op-d14-protect-parent",
        expectedRevision: initialParent.revision,
        agentKeepOut: true,
      },
    );
    const parent = protectedParentRes.body;
    expect(parent.agentKeepOut).toBe(true);
    expect(parent.processingState).toBe("Archived");

    const followUp = await notesSvc.createNote({
      operationId: "op-d14-fu",
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Follow-up on protected archived parent",
      agentKeepOut: false, // Must be overridden to true by D14!
      parentNoteId: parent.noteId,
      anchor: makeArticleAnchor(),
    });
    expect(followUp.body.agentKeepOut).toBe(true);

    // User explicitly removes protection from the follow-up; restricted agent read MUST omit parentNoteId!
    const unprotectedFu = await notesSvc.updateProtection(
      followUp.body.noteId,
      {
        operationId: "op-d14-unprot",
        expectedRevision: followUp.body.revision,
        agentKeepOut: false,
        confirmRemoval: true,
      },
    );
    const fuQueue = await wf.queue({ batchId: "batch-d14-fu" });
    const fuItem = fuQueue.items.find(
      (i) => i.noteId === unprotectedFu.body.noteId,
    )!;
    const fuRead = await wf.read({
      noteId: fuItem.noteId,
      expectedRevision: fuItem.revision,
      grantId: fuItem.grantId,
    });
    expect("parentNoteId" in fuRead.note).toBe(false);
    expect(notesSvc.getNote(parent.noteId)).toEqual(parent);

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env, ["Unfinished draft question"]);
  });

  test("F05 interruption recovery: post-commit crash, ambiguous batch, cross-year rollover, duplicates, reply/discussion, and operation conflict", async () => {
    let clockMs = Date.parse("2026-12-31T23:59:50Z");
    const env = createTempEnv();
    const notesSvc = makeNotesService(env, () => clockMs);

    // 1. Crash after knowledge commit before journal update -> resume reconciles and archives without duplicate commit.
    const crashNote = await notesSvc.createNote({
      operationId: "op-crash-seed",
      articleId: ARTICLE_ID,
      category: "Correction",
      body: "Fix wording once.",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const wfCrash = makeWorkflow(env, {
      now: () => clockMs,
      hooks: {
        afterKnowledgeCommitBeforeJournal: () => {
          throw new Error("Simulated crash after git commit");
        },
      },
    });
    const q1 = await wfCrash.queue({ batchId: "batch-crash-01" });
    const item1 = q1.items.find((i) => i.noteId === crashNote.body.noteId)!;
    await wfCrash.begin({
      operationId: "op-crash-01",
      noteId: item1.noteId,
      expectedRevision: item1.revision,
      grantId: item1.grantId,
      batchId: "batch-crash-01",
      isolatedFiles: makeKnowledgeEditBundle(
        env,
        "batch-crash-01",
        "Crash-recovered edit line.",
      ),
    });
    await expect(
      wfCrash.commit({
        operationId: "op-crash-01",
        noteId: item1.noteId,
        batchId: "batch-crash-01",
      }),
    ).rejects.toThrow("Simulated crash after git commit");
    const commitCountAfterCrash = Number(
      runGit(env.knowledgeDir, ["rev-list", "--count", "HEAD"]),
    );

    // Resume on clean workflow instance finishes archive with zero duplicate commits.
    const wfClean = makeWorkflow(env, { now: () => clockMs });
    const resumed = await wfClean.resume({
      operationId: "op-crash-01",
      noteId: item1.noteId,
      resultSummary: "Recovered after interrupted commit.",
    });
    expect(resumed.stage).toBe("archived");
    expect(resumed.completedSteps).toEqual(["reconcile-commit", "archive"]);
    expect(
      Number(runGit(env.knowledgeDir, ["rev-list", "--count", "HEAD"])),
    ).toBe(commitCountAfterCrash);
    // Second consecutive resume is idempotent.
    const resumedAgain = await wfClean.resume({
      operationId: "op-crash-01",
      noteId: item1.noteId,
      resultSummary: "Recovered after interrupted commit.",
    });
    expect(resumedAgain.stage).toBe("archived");
    expect(resumedAgain.completedSteps).toEqual([]);

    // 2. Ambiguous batch (2 commits matching batchId) -> resume halts with UNCERTAIN_STATE twice.
    const ambigNote = await notesSvc.createNote({
      operationId: "op-ambig-seed",
      articleId: ARTICLE_ID,
      category: "Improvement",
      body: "Ambiguous batch test",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const qAmbig = await wfClean.queue({ batchId: "batch-ambig-01" });
    const ambigItem = qAmbig.items.find(
      (i) => i.noteId === ambigNote.body.noteId,
    )!;
    await wfClean.begin({
      operationId: "op-ambig-01",
      noteId: ambigItem.noteId,
      expectedRevision: ambigItem.revision,
      grantId: ambigItem.grantId,
      batchId: "batch-ambig-01",
      isolatedFiles: makeKnowledgeEditBundle(
        env,
        "batch-ambig-01",
        "Ambiguous draft.",
      ),
    });
    runGit(env.knowledgeDir, [
      "commit",
      "--allow-empty",
      "-m",
      "knowledge batch batch-ambig-01",
    ]);
    runGit(env.knowledgeDir, [
      "commit",
      "--allow-empty",
      "-m",
      "knowledge batch batch-ambig-01",
    ]);
    await expectWorkflowError(
      wfClean.resume({
        operationId: "op-ambig-01",
        noteId: ambigItem.noteId,
        resultSummary: "Should stop",
      }),
      409,
      GROVE_ERROR_CODES.UNCERTAIN_STATE,
    );
    await expectWorkflowError(
      wfClean.resume({
        operationId: "op-ambig-01",
        noteId: ambigItem.noteId,
        resultSummary: "Should stop",
      }),
      409,
      GROVE_ERROR_CODES.UNCERTAIN_STATE,
    );

    // 3. Cross-year UTC rollover crash between archive write and active unlink -> finishes in 2026/, not 2027/.
    const yrNote = await notesSvc.createNote({
      operationId: "op-year-seed",
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Pure question across UTC midnight",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const wfYrCrash = makeWorkflow(env, {
      now: () => clockMs,
      hooks: {
        afterArchiveWriteBeforeUnlink: () => {
          throw new Error("Simulated crash mid-archive-move");
        },
      },
    });
    const qYr = await wfYrCrash.queue({ batchId: "batch-year-01" });
    const yrItem = qYr.items.find((i) => i.noteId === yrNote.body.noteId)!;
    await wfYrCrash.begin({
      operationId: "op-year-01",
      noteId: yrItem.noteId,
      expectedRevision: yrItem.revision,
      grantId: yrItem.grantId,
      batchId: "batch-year-01",
      mode: "reply",
    });
    await expect(
      wfYrCrash.archive({
        operationId: "op-year-01",
        noteId: yrItem.noteId,
        resultSummary: "Answer-only clarification.",
      }),
    ).rejects.toThrow("Simulated crash mid-archive-move");

    // Advance clock past UTC midnight into 2027.
    clockMs = Date.parse("2027-01-01T00:00:05Z");
    const wf2027 = makeWorkflow(env, { now: () => clockMs });
    const yrResumed = await wf2027.resume({
      operationId: "op-year-01",
      noteId: yrItem.noteId,
      resultSummary: "Answer-only clarification.",
    });
    expect(yrResumed.stage).toBe("archived");
    expect(yrResumed.completedSteps).toEqual(["finalize-archive-move"]);
    expect(
      existsSync(
        join(env.personalDir, "archive", "2026", `${yrItem.noteId}.json`),
      ),
    ).toBe(true);
    expect(
      existsSync(
        join(env.personalDir, "archive", "2027", `${yrItem.noteId}.json`),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(env.personalDir, "active", ARTICLE_ID, `${yrItem.noteId}.json`),
      ),
    ).toBe(false);
    expect(
      notesSvc.getNote(yrItem.noteId).resolution?.knowledgeCommitRef,
    ).toBeUndefined();

    // 4. Conflicting duplicate active+archive preserved without overwrite.
    const conflictNote = await notesSvc.createNote({
      operationId: "op-conf-seed",
      articleId: ARTICLE_ID,
      category: "Question",
      body: "Original active question",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const qConf = await wf2027.queue({ batchId: "batch-conf-01" });
    const confItem = qConf.items.find(
      (i) => i.noteId === conflictNote.body.noteId,
    )!;
    await wf2027.begin({
      operationId: "op-conf-01",
      noteId: confItem.noteId,
      expectedRevision: confItem.revision,
      grantId: confItem.grantId,
      batchId: "batch-conf-01",
      mode: "reply",
    });
    // Seed a conflicting archive copy (revision + 3 instead of +1).
    writeRawFile(
      env.personalDir,
      `archive/2027/${confItem.noteId}.json`,
      JSON.stringify({
        ...conflictNote.body,
        revision: conflictNote.body.revision + 3,
        processingState: "Archived",
        archiveYear: "2027",
        resolution: {
          noteId: confItem.noteId,
          batchId: "batch-other-999",
          processedAt: "2027-01-01T00:00:05Z",
          resultSummary: "Conflicting external copy",
        },
      }),
    );
    await expectWorkflowError(
      wf2027.archive({
        operationId: "op-conf-01",
        noteId: confItem.noteId,
        resultSummary: "Attempt archive",
      }),
      409,
      GROVE_ERROR_CODES.PERSISTENCE_ERROR,
    );
    expect(
      existsSync(
        join(env.personalDir, "active", ARTICLE_ID, `${confItem.noteId}.json`),
      ),
    ).toBe(true);
    expect(
      existsSync(
        join(env.personalDir, "archive", "2027", `${confItem.noteId}.json`),
      ),
    ).toBe(true);

    // 5. Open Discussion stays Active after begin(mode: "reply"); reused operationId with different payload conflicts.
    const discNote = await notesSvc.createNote({
      operationId: "op-disc-seed",
      articleId: ARTICLE_ID,
      category: "Discussion",
      body: "Open topic for discussion",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const qDisc = await wf2027.queue({ batchId: "batch-disc-01" });
    const discItem = qDisc.items.find(
      (i) => i.noteId === discNote.body.noteId,
    )!;
    const discBegun = await wf2027.begin({
      operationId: "op-disc-01",
      noteId: discItem.noteId,
      expectedRevision: discItem.revision,
      grantId: discItem.grantId,
      batchId: "batch-disc-01",
      mode: "reply",
    });
    expect(discBegun.stage).toBe("replied");
    expect(notesSvc.getNote(discItem.noteId).processingState).toBe("Active");

    await expectWorkflowError(
      wf2027.begin({
        operationId: "op-disc-01",
        noteId: discItem.noteId,
        expectedRevision: discItem.revision,
        grantId: discItem.grantId,
        batchId: "batch-different-02",
        mode: "reply",
      }),
      409,
      GROVE_ERROR_CODES.OPERATION_CONFLICT,
    );

    // 6. Commit rejects broken isolated Markdown via validateIsolatedKnowledge without touching knowledgeRoot.
    const badNote = await notesSvc.createNote({
      operationId: "op-bad-seed",
      articleId: ARTICLE_ID,
      category: "Correction",
      body: "Trigger broken link check",
      agentKeepOut: false,
      anchor: makeArticleAnchor(),
    });
    const qBad = await wf2027.queue({ batchId: "batch-bad-01" });
    const badItem = qBad.items.find((i) => i.noteId === badNote.body.noteId)!;
    const badBundle = makeKnowledgeEditBundle(
      env,
      "batch-bad-01",
      "See [Broken](does-not-exist.md).",
    );
    await wf2027.begin({
      operationId: "op-bad-01",
      noteId: badItem.noteId,
      expectedRevision: badItem.revision,
      grantId: badItem.grantId,
      batchId: "batch-bad-01",
      isolatedFiles: badBundle,
    });
    const headBeforeBad = runGit(env.knowledgeDir, ["rev-parse", "HEAD"]);
    await expectWorkflowError(
      wf2027.commit({
        operationId: "op-bad-01",
        noteId: badItem.noteId,
        batchId: "batch-bad-01",
        validateIsolatedKnowledge: (isoRoot) => {
          const checked = checkKnowledgeLibrary({
            libraryDir: isoRoot,
            scope: "published",
          });
          if (!checked.ok) {
            throw new WorkflowError({
              status: 400,
              code: GROVE_ERROR_CODES.INVALID_NOTE,
              message: "Isolated validation failed",
            });
          }
        },
      }),
      400,
      GROVE_ERROR_CODES.INVALID_NOTE,
    );
    expect(runGit(env.knowledgeDir, ["rev-parse", "HEAD"])).toBe(headBeforeBad);
    expect(
      existsSync(
        join(getLibraryOperationsDir(env.groveHomeDir, LIBRARY_ID), ".check-"),
      ),
    ).toBe(false);

    assertZeroProtectedLeaks(env);
    assertNoPathOrBodyHygieneLeaks(env);
  });

  test("F10 and F11 CLI end-to-end across all 7 grove notes subcommands, path escapes, unknown schema, and independent clone restore", async () => {
    const env = createTempEnv();

    // Create a staged file for the CLI begin --file flow.
    const stageBundleDir = join(env.rootDir, "stage-src");
    const bundle = makeKnowledgeEditBundle(
      env,
      "batch-cli-01",
      "CLI isolated commit verified.",
    );
    const apertureSrc = join(stageBundleDir, "aperture.md");
    const changeSrc = join(stageBundleDir, "batch-cli-01.json");
    writeRawFile(
      stageBundleDir,
      "aperture.md",
      bundle["content/optics/aperture.md"]!,
    );
    writeRawFile(
      stageBundleDir,
      "batch-cli-01.json",
      bundle["records/changes/batch-cli-01.json"]!,
    );

    const commonArgs = [
      "--library",
      env.knowledgeDir,
      "--personal",
      env.personalDir,
      "--grove-home",
      env.groveHomeDir,
      "--json",
    ];

    // 1. queue
    const qRes = await runGroveCli([
      "notes",
      "queue",
      ...commonArgs,
      "--batch",
      "batch-cli-01",
    ]);
    expect(qRes.exitCode).toBe(0);
    const qJson = JSON.parse(qRes.stdout) as {
      items: Array<{ noteId: string; revision: number; grantId: string }>;
    };
    const item = qJson.items.find((i) => i.noteId === "note-a-001")!;
    expect(item).toBeDefined();

    // 2. read
    const rRes = await runGroveCli([
      "notes",
      "read",
      ...commonArgs,
      "--note",
      item.noteId,
      "--revision",
      String(item.revision),
      "--grant",
      item.grantId,
    ]);
    expect(rRes.exitCode).toBe(0);

    // 3. Reject path escape in --file
    const escRes = await runGroveCli([
      "notes",
      "begin",
      ...commonArgs,
      "--operation",
      "op-cli-esc",
      "--note",
      item.noteId,
      "--revision",
      String(item.revision),
      "--grant",
      item.grantId,
      "--batch",
      "batch-cli-01",
      "--file",
      `../escape.md=${apertureSrc}`,
    ]);
    expect(escRes.exitCode).toBe(1);
    expect(escRes.stderr).not.toContain(env.rootDir);

    // 4. begin + commit + archive + resume + snapshot
    const bRes = await runGroveCli([
      "notes",
      "begin",
      ...commonArgs,
      "--operation",
      "op-cli-01",
      "--note",
      item.noteId,
      "--revision",
      String(item.revision),
      "--grant",
      item.grantId,
      "--batch",
      "batch-cli-01",
      "--file",
      `content/optics/aperture.md=${apertureSrc}`,
      "--file",
      `records/changes/batch-cli-01.json=${changeSrc}`,
    ]);
    expect(bRes.exitCode).toBe(0);

    const cRes = await runGroveCli([
      "notes",
      "commit",
      ...commonArgs,
      "--operation",
      "op-cli-01",
      "--note",
      item.noteId,
      "--batch",
      "batch-cli-01",
    ]);
    expect(cRes.exitCode).toBe(0);
    const cJson = JSON.parse(cRes.stdout) as { commitRef: string };
    expect(cJson.commitRef).toMatch(/^[0-9a-f]{40}$/);

    const aRes = await runGroveCli([
      "notes",
      "archive",
      ...commonArgs,
      "--operation",
      "op-cli-01",
      "--note",
      item.noteId,
      "--summary",
      "Clarified aperture wording via CLI.",
    ]);
    expect(aRes.exitCode).toBe(0);

    const rsRes = await runGroveCli([
      "notes",
      "resume",
      ...commonArgs,
      "--operation",
      "op-cli-01",
      "--note",
      item.noteId,
    ]);
    expect(rsRes.exitCode).toBe(0);

    const sRes = await runGroveCli(["notes", "snapshot", ...commonArgs]);
    expect(sRes.exitCode).toBe(0);
    const sJson = JSON.parse(sRes.stdout) as {
      added: number;
      updated: number;
      archived: number;
      commitId: string;
    };
    expect(sJson.archived).toBe(1);
    expect(sJson.commitId).toMatch(/^[0-9a-f]{40}$/);
    expect(Object.keys(sJson).sort()).toEqual([
      "added",
      "archived",
      "commitId",
      "updated",
    ]);

    // 5. F11 independent clone restore with empty fresh GROVE_HOME.
    const cloneParent = join(env.rootDir, "restore");
    mkdirSync(cloneParent, { recursive: true });
    const kClone = join(cloneParent, "knowledge");
    const pClone = join(cloneParent, "personal");
    const hClone = join(cloneParent, "grove-home");
    const outClone = join(cloneParent, "site");
    mkdirSync(hClone, { recursive: true });
    runGit(cloneParent, ["clone", env.knowledgeDir, kClone]);
    runGit(cloneParent, ["clone", env.personalDir, pClone]);

    const built = await buildStaticSite({
      libraryDir: kClone,
      outDir: outClone,
      mode: "full",
    });
    expect(built.articleCount).toBeGreaterThan(0);

    const restoredNotes = new NotesService({
      groveHome: hClone,
      libraryId: LIBRARY_ID,
      personalRoot: pClone,
    });
    expect(restoredNotes.getNote("note-a-001").processingState).toBe(
      "Archived",
    );
    expect(
      restoredNotes.getNote("note-a-001").resolution?.knowledgeCommitRef,
    ).toBe(cJson.commitRef);
    const emptyCloneSnap = await runGroveCli([
      "notes",
      "snapshot",
      "--library",
      kClone,
      "--personal",
      pClone,
      "--grove-home",
      hClone,
      "--json",
    ]);
    expect(emptyCloneSnap.exitCode).toBe(0);
    expect(JSON.parse(emptyCloneSnap.stdout)).toEqual({
      added: 0,
      updated: 0,
      archived: 0,
      commitId: "",
    });

    // 6. Unknown schemaVersion 99 rejected read-only without resetting data.
    const badSchemaPath = join(
      pClone,
      `active/${ARTICLE_ID}/note-v99-unknown.json`,
    );
    const badSchemaRaw = JSON.stringify({
      schemaVersion: 99,
      noteId: "note-v99-unknown",
      libraryId: LIBRARY_ID,
    });
    writeFileSync(badSchemaPath, badSchemaRaw, "utf8");
    const failSnap = await runGroveCli([
      "notes",
      "snapshot",
      "--library",
      kClone,
      "--personal",
      pClone,
      "--grove-home",
      hClone,
      "--json",
    ]);
    expect(failSnap.exitCode).toBe(1);
    expect(readFileSync(badSchemaPath, "utf8")).toBe(badSchemaRaw);
    expect(failSnap.stderr).not.toContain(env.rootDir);

    assertZeroProtectedLeaks(env);
  }, 30_000);
});
