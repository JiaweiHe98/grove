import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  GROVE_ERROR_CODES,
  isGroveError,
  TEXT_VERSION,
  type Anchor,
  type NoteRecord,
} from "../core/index.js";
import {
  acquireLock,
  bindLibrary,
  createPersonalServer,
  getLibraryOperationsDir,
  NotesService,
  resolveLockPath,
  sortNoteLockTargets,
  SseHub,
  unlinkIfSameIdentity,
  withOrderedLocks,
  type AtomicWriteHooks,
  type PersonalServer,
} from "../personal/index.js";
import {
  validateFavorites,
  validateGroveHomeLockFile,
  validateNoteDraft,
  validateNoteRecord,
  validateReadingState,
} from "./schemas/validators.js";

const FIXTURE_ALPHA_LIB = join(
  process.cwd(),
  "tests/fixtures/libraries/lib-alpha",
);
const FIXTURE_ALPHA_PERSONAL = join(
  process.cwd(),
  "tests/fixtures/personal/lib-alpha-personal",
);
const LOCK_WORKER_PATH = join(process.cwd(), "tests/m3-02-lock-worker.ts");

const SAMPLE_SHA =
  "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b";

const SELECTION_ANCHOR: Anchor = {
  scope: "selection",
  contentVersion: SAMPLE_SHA,
  textVersion: TEXT_VERSION,
  startBlockId: "blk-1",
  endBlockId: "blk-1",
  startOffset: 0,
  endOffset: 5,
  selectedText: "alpha",
  prefixContext: "",
  suffixContext: " beta",
};

const ARTICLE_ANCHOR: Anchor = {
  scope: "article",
  contentVersion: SAMPLE_SHA,
  textVersion: TEXT_VERSION,
};

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as AddressInfo).port;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
    srv.on("error", reject);
  });
}

async function setupServer(options?: {
  hooks?: AtomicWriteHooks;
  now?: () => number;
  generateId?: () => string;
}): Promise<{
  root: string;
  groveHome: string;
  libDir: string;
  personalDir: string;
  port: number;
  server: PersonalServer;
  host: string;
  origin: string;
  bindingId: string;
  cookie: string;
  csrf: string;
  authHeaders: (isWrite?: boolean) => Record<string, string>;
}> {
  const root = makeTempDir("grove-m3-02-");
  const groveHome = join(root, "home");
  const libDir = join(root, "lib-alpha");
  const personalDir = join(root, "pers-alpha");
  cpSync(FIXTURE_ALPHA_LIB, libDir, { recursive: true });
  cpSync(FIXTURE_ALPHA_PERSONAL, personalDir, { recursive: true });

  const port = await allocateFreePort();
  const binding = await bindLibrary({
    libraryDir: libDir,
    personalDir,
    port,
    groveHome,
  });
  const server = createPersonalServer({
    binding,
    buildId: "build-m3-02",
    scopeId: "scope-full",
    groveHome,
    ...(options?.hooks !== undefined ? { hooks: options.hooks } : {}),
    ...(options?.now !== undefined ? { now: options.now } : {}),
    ...(options?.generateId !== undefined
      ? { generateId: options.generateId }
      : {}),
  });
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const sessRes = await server.app.inject({
    method: "GET",
    url: "/api/libraries/lib-alpha/session",
    headers: { host },
  });
  const setCookie = sessRes.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : setCookie!)
    .split(";")[0]!
    .trim();
  const sess = sessRes.json<{ bindingId: string; csrfToken: string }>();

  return {
    root,
    groveHome,
    libDir,
    personalDir,
    port,
    server,
    host,
    origin,
    bindingId: sess.bindingId,
    cookie,
    csrf: sess.csrfToken,
    authHeaders(isWrite = false) {
      return isWrite
        ? {
            host,
            origin,
            cookie,
            "x-grove-csrf": sess.csrfToken,
            "x-grove-binding": sess.bindingId,
          }
        : {
            host,
            cookie,
            "x-grove-binding": sess.bindingId,
          };
    },
  };
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M3-02 notes CRUD, views, drafts, favorites, reading state, and locks", () => {
  test("creates notes enforcing D29 empty body, RT-11 highlightColor, and D14 protected follow-ups", async () => {
    let clockMs = Date.parse("2026-12-29T08:00:00Z");
    const ctx = await setupServer({ now: () => (clockMs += 1000) });

    try {
      // D29: empty Bookmark allowed
      const bmRes = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-bm-empty",
          articleId: "kb-aperture",
          category: "Bookmark",
          body: "",
          anchor: ARTICLE_ANCHOR,
        },
      });
      expect(bmRes.statusCode).toBe(201);
      const bm = bmRes.json<NoteRecord>();
      expect(bm.revision).toBe(1);
      expect(bm.processingState).toBe("Active");
      expect(bm.attachmentState).toBe("Attached");
      expect(validateNoteRecord(bm)).toEqual({ ok: true });

      // D29: whitespace-only Question rejected
      const qBlankRes = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-q-blank",
          articleId: "kb-aperture",
          category: "Question",
          body: "   \n\t ",
          anchor: ARTICLE_ANCHOR,
        },
      });
      expect(qBlankRes.statusCode).toBe(400);

      // RT-11: highlightColor allowed on selection Bookmark with nonempty selectedText
      const hlRes = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-hl-yellow",
          articleId: "kb-aperture",
          category: "Bookmark",
          body: "",
          highlightColor: "Yellow",
          anchor: SELECTION_ANCHOR,
        },
      });
      expect(hlRes.statusCode).toBe(201);
      const hl = hlRes.json<NoteRecord>();
      expect(hl.highlightColor).toBe("Yellow");
      expect(validateNoteRecord(hl)).toEqual({ ok: true });

      // RT-11: reject highlightColor on Question or non-selection anchor
      const badHlQuestion = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-hl-bad-q",
          articleId: "kb-aperture",
          category: "Question",
          body: "Why?",
          highlightColor: "Green",
          anchor: SELECTION_ANCHOR,
        },
      });
      expect(badHlQuestion.statusCode).toBe(400);

      const badHlArticle = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-hl-bad-anchor",
          articleId: "kb-aperture",
          category: "Bookmark",
          body: "",
          highlightColor: "Blue",
          anchor: ARTICLE_ANCHOR,
        },
      });
      expect(badHlArticle.statusCode).toBe(400);

      // D14: seed a protected archived parent note directly in fixture copy
      const protectedParent: NoteRecord = {
        schemaVersion: 1,
        noteId: "note-arch-protected",
        libraryId: "lib-alpha",
        articleId: "kb-aperture",
        revision: 3,
        category: "Question",
        agentKeepOut: true,
        body: "PRIVATE_PARENT_TEXT_DO_NOT_LEAK",
        initialAnchor: ARTICLE_ANCHOR,
        anchor: ARTICLE_ANCHOR,
        processingState: "Archived",
        attachmentState: "Attached",
        createdAt: "2026-12-20T10:00:00Z",
        updatedAt: "2026-12-21T10:00:00Z",
        archiveYear: "2026",
        resolution: {
          noteId: "note-arch-protected",
          batchId: "pbatch-001",
          processedAt: "2026-12-21T10:00:00Z",
          resultSummary: "PRIVATE_PARENT_SUMMARY_DO_NOT_LEAK",
        },
      };
      writeFileSync(
        join(ctx.personalDir, "archive", "2026", "note-arch-protected.json"),
        JSON.stringify(protectedParent, null, 2),
      );

      // Follow-up explicitly passing agentKeepOut: false must STILL default to true (D14)
      const followUpRes = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-followup-d14",
          articleId: "kb-aperture",
          category: "Question",
          body: "Follow-up question",
          parentNoteId: "note-arch-protected",
          agentKeepOut: false,
          anchor: ARTICLE_ANCHOR,
        },
      });
      expect(followUpRes.statusCode).toBe(201);
      expect(followUpRes.body).not.toContain("PRIVATE_PARENT_TEXT_DO_NOT_LEAK");
      expect(followUpRes.body).not.toContain(
        "PRIVATE_PARENT_SUMMARY_DO_NOT_LEAK",
      );
      const followUp = followUpRes.json<NoteRecord>();
      expect(followUp.agentKeepOut).toBe(true);
      expect(followUp.parentNoteId).toBe("note-arch-protected");

      // Unprotecting follow-up independently succeeds with confirmRemoval: true while parent stays protected
      const unprotectFollowUp = await ctx.server.app.inject({
        method: "PUT",
        url: `/api/libraries/lib-alpha/notes/${followUp.noteId}/protection`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-followup-unprotect",
          expectedRevision: 1,
          agentKeepOut: false,
          confirmRemoval: true,
        },
      });
      expect(unprotectFollowUp.statusCode).toBe(200);
      expect(unprotectFollowUp.json<NoteRecord>().agentKeepOut).toBe(false);

      const parentAfter = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes/note-arch-protected",
        headers: ctx.authHeaders(false),
      });
      expect(parentAfter.json<NoteRecord>().agentKeepOut).toBe(true);
    } finally {
      await ctx.server.close();
    }
  });

  test("enforces PATCH restrictions, D11 withdraw/restore moves, and D13 protection across all 3 states", async () => {
    const ctx = await setupServer();
    try {
      const createRes = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-life-create",
          articleId: "kb-aperture",
          category: "Bookmark",
          body: "",
          highlightColor: "Purple",
          anchor: SELECTION_ANCHOR,
        },
      });
      const created = createRes.json<NoteRecord>();

      // Reject forbidden fields in PATCH
      for (const forbidden of [
        { agentKeepOut: true },
        { initialAnchor: ARTICLE_ANCHOR },
        { processingState: "Archived" },
        { createdAt: "2020-01-01T00:00:00Z" },
      ]) {
        const res = await ctx.server.app.inject({
          method: "PATCH",
          url: `/api/libraries/lib-alpha/notes/${created.noteId}`,
          headers: ctx.authHeaders(true),
          payload: {
            operationId: "op-forbid-" + Object.keys(forbidden)[0],
            expectedRevision: created.revision,
            ...forbidden,
          },
        });
        expect(res.statusCode).toBe(400);
      }

      // Leaving Bookmark -> Question clears highlightColor and requires nonblank body
      const badConvert = await ctx.server.app.inject({
        method: "PATCH",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-bad-convert",
          expectedRevision: 1,
          category: "Question",
          body: "   ",
        },
      });
      expect(badConvert.statusCode).toBe(400);

      const newAnchor: Anchor = {
        ...SELECTION_ANCHOR,
        startBlockId: "blk-9",
        endBlockId: "blk-9",
        selectedText: "gamma",
      };
      const convertRes = await ctx.server.app.inject({
        method: "PATCH",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-convert",
          expectedRevision: 1,
          category: "Question",
          body: "Updated question body",
          anchor: newAnchor,
        },
      });
      expect(convertRes.statusCode).toBe(200);
      const converted = convertRes.json<NoteRecord>();
      expect(converted.revision).toBe(2);
      expect(converted.category).toBe("Question");
      expect(converted.highlightColor).toBeUndefined();
      expect(converted.initialAnchor).toEqual(SELECTION_ANCHOR);
      expect(converted.anchor).toEqual(newAnchor);

      // Stale revision conflict returns actual record
      const stalePatch = await ctx.server.app.inject({
        method: "PATCH",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-stale-patch",
          expectedRevision: 1,
          body: "Stale edit",
        },
      });
      expect(stalePatch.statusCode).toBe(409);
      expect(stalePatch.json().error.current.revision).toBe(2);

      // D13: enable protection, reject removal without confirmRemoval
      const protectOn = await ctx.server.app.inject({
        method: "PUT",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}/protection`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-prot-on",
          expectedRevision: 2,
          agentKeepOut: true,
        },
      });
      expect(protectOn.statusCode).toBe(200);
      expect(protectOn.json<NoteRecord>().revision).toBe(3);
      expect(protectOn.json<NoteRecord>().agentKeepOut).toBe(true);

      const protectOffDenied = await ctx.server.app.inject({
        method: "PUT",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}/protection`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-prot-off-denied",
          expectedRevision: 3,
          agentKeepOut: false,
        },
      });
      expect(protectOffDenied.statusCode).toBe(400);

      // D11: withdraw moves active -> withdrawn atomically and preserves agentKeepOut
      const withdrawRes = await ctx.server.app.inject({
        method: "POST",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}/withdraw`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-withdraw",
          expectedRevision: 3,
        },
      });
      expect(withdrawRes.statusCode).toBe(200);
      const withdrawn = withdrawRes.json<NoteRecord>();
      expect(withdrawn.revision).toBe(4);
      expect(withdrawn.processingState).toBe("Withdrawn");
      expect(withdrawn.agentKeepOut).toBe(true);
      expect(withdrawn.resolution).toBeUndefined();
      expect(
        existsSync(
          join(
            ctx.personalDir,
            "active",
            "kb-aperture",
            `${created.noteId}.json`,
          ),
        ),
      ).toBe(false);
      expect(
        existsSync(
          join(
            ctx.personalDir,
            "withdrawn",
            "kb-aperture",
            `${created.noteId}.json`,
          ),
        ),
      ).toBe(true);

      // Cannot edit Withdrawn note
      const editWithdrawn = await ctx.server.app.inject({
        method: "PATCH",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-edit-withdrawn",
          expectedRevision: 4,
          body: "Should fail",
        },
      });
      expect(editWithdrawn.statusCode).toBe(409);

      // D13 works on Withdrawn state (toggle off with confirmRemoval)
      const protectOffWithdrawn = await ctx.server.app.inject({
        method: "PUT",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}/protection`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-prot-off-w",
          expectedRevision: 4,
          agentKeepOut: false,
          confirmRemoval: true,
        },
      });
      expect(protectOffWithdrawn.statusCode).toBe(200);
      expect(protectOffWithdrawn.json<NoteRecord>().revision).toBe(5);
      expect(protectOffWithdrawn.json<NoteRecord>().agentKeepOut).toBe(false);

      // Restore moves withdrawn -> active
      const restoreRes = await ctx.server.app.inject({
        method: "POST",
        url: `/api/libraries/lib-alpha/notes/${created.noteId}/restore`,
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-restore",
          expectedRevision: 5,
        },
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(restoreRes.json<NoteRecord>().revision).toBe(6);
      expect(restoreRes.json<NoteRecord>().processingState).toBe("Active");
      expect(
        existsSync(
          join(
            ctx.personalDir,
            "active",
            "kb-aperture",
            `${created.noteId}.json`,
          ),
        ),
      ).toBe(true);
      expect(
        existsSync(
          join(
            ctx.personalDir,
            "withdrawn",
            "kb-aperture",
            `${created.noteId}.json`,
          ),
        ),
      ).toBe(false);

      // D13 works on Archived state too
      const protectArchived = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/notes/note-a-005/protection",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-prot-arch",
          expectedRevision: 2,
          agentKeepOut: true,
        },
      });
      expect(protectArchived.statusCode).toBe(200);
      expect(protectArchived.json<NoteRecord>().agentKeepOut).toBe(true);
      expect(protectArchived.json<NoteRecord>().processingState).toBe(
        "Archived",
      );
    } finally {
      await ctx.server.close();
    }
  });

  test("filters and paginates Highlights (RT-11) and My Updates (RT-12) with opaque snapshot cursors", async () => {
    const ctx = await setupServer();
    try {
      // Seed 3 highlights (Yellow, Green, Yellow) + 1 archived Bookmark (excluded from updates)
      for (const item of [
        { op: "op-h1", color: "Yellow", art: "kb-aperture" },
        { op: "op-h2", color: "Green", art: "kb-aperture" },
        { op: "op-h3", color: "Yellow", art: "kb-exposure" },
      ] as const) {
        const res = await ctx.server.app.inject({
          method: "POST",
          url: "/api/libraries/lib-alpha/notes",
          headers: ctx.authHeaders(true),
          payload: {
            operationId: item.op,
            articleId: item.art,
            category: "Bookmark",
            body: "",
            highlightColor: item.color,
            anchor: SELECTION_ANCHOR,
          },
        });
        expect(res.statusCode).toBe(201);
      }

      // Highlights filtered by color=Yellow paginated limit=1
      const page1 = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes?view=highlights&color=Yellow&limit=1",
        headers: ctx.authHeaders(false),
      });
      expect(page1.statusCode).toBe(200);
      const p1Body = page1.json<{ items: NoteRecord[]; nextCursor: string }>();
      expect(p1Body.items).toHaveLength(1);
      expect(p1Body.items[0]!.highlightColor).toBe("Yellow");
      expect(p1Body.nextCursor.length).toBeGreaterThan(0);

      const page2 = await ctx.server.app.inject({
        method: "GET",
        url: `/api/libraries/lib-alpha/notes?view=highlights&color=Yellow&limit=1&cursor=${encodeURIComponent(p1Body.nextCursor)}`,
        headers: ctx.authHeaders(false),
      });
      expect(page2.statusCode).toBe(200);
      const p2Body = page2.json<{ items: NoteRecord[]; nextCursor: string }>();
      expect(p2Body.items).toHaveLength(1);
      expect(p2Body.items[0]!.noteId).not.toBe(p1Body.items[0]!.noteId);
      expect(p2Body.nextCursor.length).toBeGreaterThan(0);

      // Includes seeded fixture note-a-002 (Yellow highlight) + 2 newly created Yellow highlights = 3 total.
      const page3 = await ctx.server.app.inject({
        method: "GET",
        url: `/api/libraries/lib-alpha/notes?view=highlights&color=Yellow&limit=1&cursor=${encodeURIComponent(p2Body.nextCursor)}`,
        headers: ctx.authHeaders(false),
      });
      expect(page3.statusCode).toBe(200);
      const p3Body = page3.json<{ items: NoteRecord[]; nextCursor: string }>();
      expect(p3Body.items).toHaveLength(1);
      expect(p3Body.nextCursor).toBe("");
      const seenHighlightIds = new Set([
        p1Body.items[0]!.noteId,
        p2Body.items[0]!.noteId,
        p3Body.items[0]!.noteId,
      ]);
      expect(seenHighlightIds.size).toBe(3);
      expect(seenHighlightIds.has("note-a-002")).toBe(true);

      // Cursor bound to query: using Yellow cursor on Green query fails with 409
      const badQueryCursor = await ctx.server.app.inject({
        method: "GET",
        url: `/api/libraries/lib-alpha/notes?view=highlights&color=Green&limit=1&cursor=${encodeURIComponent(p1Body.nextCursor)}`,
        headers: ctx.authHeaders(false),
      });
      expect(badQueryCursor.statusCode).toBe(409);

      // Empty result returns { items: [], nextCursor: "" }
      const emptyRes = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes?view=highlights&color=Blue",
        headers: ctx.authHeaders(false),
      });
      expect(emptyRes.statusCode).toBe(200);
      expect(emptyRes.json()).toEqual({ items: [], nextCursor: "" });

      // Seed an extra archived feedback item with newer processedAt and one archived Bookmark
      writeFileSync(
        join(ctx.personalDir, "archive", "2026", "note-u-newer.json"),
        JSON.stringify({
          schemaVersion: 1,
          noteId: "note-u-newer",
          libraryId: "lib-alpha",
          articleId: "kb-aperture",
          revision: 2,
          category: "Discussion",
          agentKeepOut: false,
          body: "Open topic summarized.",
          initialAnchor: ARTICLE_ANCHOR,
          anchor: ARTICLE_ANCHOR,
          processingState: "Archived",
          attachmentState: "Attached",
          createdAt: "2026-12-27T00:00:00Z",
          updatedAt: "2026-12-29T05:00:00Z",
          archiveYear: "2026",
          resolution: {
            noteId: "note-u-newer",
            batchId: "pbatch-002",
            processedAt: "2026-12-29T05:00:00Z",
            resultSummary: "Answered in batch 2.",
          },
        }),
      );
      writeFileSync(
        join(ctx.personalDir, "archive", "2026", "note-u-bookmark.json"),
        JSON.stringify({
          schemaVersion: 1,
          noteId: "note-u-bookmark",
          libraryId: "lib-alpha",
          articleId: "kb-aperture",
          revision: 2,
          category: "Bookmark",
          agentKeepOut: false,
          body: "",
          initialAnchor: ARTICLE_ANCHOR,
          anchor: ARTICLE_ANCHOR,
          processingState: "Archived",
          attachmentState: "Attached",
          createdAt: "2026-12-27T00:00:00Z",
          updatedAt: "2026-12-29T06:00:00Z",
          archiveYear: "2026",
          resolution: {
            noteId: "note-u-bookmark",
            batchId: "pbatch-002",
            processedAt: "2026-12-29T06:00:00Z",
            resultSummary: "Should not appear in updates.",
          },
        }),
      );

      // RT-12 My Updates sorted processedAt DESC, noteId ASC; excludes Bookmark
      const updatesRes = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes?view=updates",
        headers: ctx.authHeaders(false),
      });
      expect(updatesRes.statusCode).toBe(200);
      const updateIds = updatesRes
        .json<{ items: NoteRecord[] }>()
        .items.map((n) => n.noteId);
      expect(updateIds).toEqual(["note-u-newer", "note-a-005", "note-a-006"]);

      // Conflicting filter rejection -> 400
      for (const qs of [
        "view=highlights&processingState=Archived",
        "view=highlights&category=Question",
        "view=updates&processingState=Active",
        "view=updates&category=Bookmark",
        "view=updates&color=Yellow",
        "dateFrom=2026-12-30&dateTo=2026-12-01",
      ]) {
        const res = await ctx.server.app.inject({
          method: "GET",
          url: `/api/libraries/lib-alpha/notes?${qs}`,
          headers: ctx.authHeaders(false),
        });
        expect(res.statusCode).toBe(400);
      }

      // Duplicate partition file refuses silent overwrite
      cpSync(
        join(ctx.personalDir, "active", "kb-aperture", "note-a-001.json"),
        join(ctx.personalDir, "withdrawn", "kb-aperture", "note-a-001.json"),
      );
      writeFileSync(
        join(ctx.personalDir, "withdrawn", "kb-aperture", "note-a-001.json"),
        JSON.stringify({
          ...JSON.parse(
            readFileSync(
              join(ctx.personalDir, "active", "kb-aperture", "note-a-001.json"),
              "utf8",
            ),
          ),
          processingState: "Withdrawn",
        }),
      );
      const dupRes = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(false),
      });
      expect(dupRes.statusCode).toBe(500);
      expect(dupRes.json().error.code).toBe(
        GROVE_ERROR_CODES.PERSISTENCE_ERROR,
      );
    } finally {
      await ctx.server.close();
    }
  });

  test("replays idempotent rev 3 -> 4 after simulated lost response and rejects payload mismatch or pre-rename crash", async () => {
    let failBeforeRename = false;
    let failAfterWrite = false;
    const ctx = await setupServer({
      hooks: {
        beforeRename() {
          if (failBeforeRename) {
            failBeforeRename = false;
            throw new Error("SIMULATED_POWER_LOSS_BEFORE_RENAME");
          }
        },
        afterWriteBeforeReply() {
          if (failAfterWrite) {
            failAfterWrite = false;
            throw new Error("SIMULATED_LOST_REPLY");
          }
        },
      },
    });

    try {
      // Bump note-a-001 from rev 1 -> 2 -> 3
      for (const rev of [1, 2]) {
        const res = await ctx.server.app.inject({
          method: "PATCH",
          url: "/api/libraries/lib-alpha/notes/note-a-001",
          headers: ctx.authHeaders(true),
          payload: {
            operationId: `op-bump-${rev}`,
            expectedRevision: rev,
            body: `Edit at rev ${rev}`,
          },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json<NoteRecord>().revision).toBe(rev + 1);
      }

      // Crash before rename: rev stays 3 atomically
      failBeforeRename = true;
      const crashRes = await ctx.server.app.inject({
        method: "PATCH",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-rev3-to-4",
          expectedRevision: 3,
          body: "Revision 4 body",
        },
      });
      expect(crashRes.statusCode).toBe(500);
      const stillRev3 = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(false),
      });
      expect(stillRev3.json<NoteRecord>().revision).toBe(3);
      expect(stillRev3.json<NoteRecord>().body).toBe("Edit at rev 2");

      // Retry succeeds durably as rev 4, but reply is lost!
      failAfterWrite = true;
      const lostRes = await ctx.server.app.inject({
        method: "PATCH",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-rev3-to-4",
          expectedRevision: 3,
          body: "Revision 4 body",
        },
      });
      expect(lostRes.statusCode).toBe(500);

      // Replaying exact same operationId + payload returns rev 4 without incrementing to 5
      const replayRes = await ctx.server.app.inject({
        method: "PATCH",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-rev3-to-4",
          expectedRevision: 3,
          body: "Revision 4 body",
        },
      });
      expect(replayRes.statusCode).toBe(200);
      expect(replayRes.json<NoteRecord>().revision).toBe(4);
      expect(replayRes.json<NoteRecord>().body).toBe("Revision 4 body");

      // Reusing same operationId with different payload -> 409 OPERATION_CONFLICT
      const conflictOpRes = await ctx.server.app.inject({
        method: "PATCH",
        url: "/api/libraries/lib-alpha/notes/note-a-001",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-rev3-to-4",
          expectedRevision: 3,
          body: "DIFFERENT body",
        },
      });
      expect(conflictOpRes.statusCode).toBe(409);
      expect(conflictOpRes.json().error.code).toBe(
        GROVE_ERROR_CODES.OPERATION_CONFLICT,
      );
    } finally {
      await ctx.server.close();
    }
  });

  test("manages D12 device drafts, explicit Favorites, and D08/D09/D34 ReadingState", async () => {
    const ctx = await setupServer();
    try {
      // D12 drafts stored exclusively in $GROVE_HOME/libraries/lib-alpha/note-drafts/
      const dCreate = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/note-drafts/draft-001",
        headers: ctx.authHeaders(true),
        payload: {
          articleId: "kb-aperture",
          category: "Question",
          body: "Draft text v1",
          expectedDraftRevision: 0,
        },
      });
      expect(dCreate.statusCode).toBe(201);
      const draft1 = dCreate.json();
      expect(draft1.draftRevision).toBe(1);
      expect(validateNoteDraft(draft1)).toEqual({ ok: true });
      expect(
        existsSync(
          join(
            ctx.groveHome,
            "libraries",
            "lib-alpha",
            "note-drafts",
            "draft-001.json",
          ),
        ),
      ).toBe(true);
      expect(existsSync(join(ctx.personalDir, "note-drafts"))).toBe(false);

      // Update draft to rev 2
      const dUpdate = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/note-drafts/draft-001",
        headers: ctx.authHeaders(true),
        payload: {
          articleId: "kb-aperture",
          category: "Question",
          body: "Draft text v2 newer typing",
          expectedDraftRevision: 1,
        },
      });
      expect(dUpdate.statusCode).toBe(200);
      expect(dUpdate.json().draftRevision).toBe(2);

      // Creating note with stale expectedDraftRevision=1 preserves newer draft v2
      const noteFromDraft = await ctx.server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: ctx.authHeaders(true),
        payload: {
          operationId: "op-from-draft",
          articleId: "kb-aperture",
          category: "Question",
          body: "Draft text v1",
          anchor: ARTICLE_ANCHOR,
          draftId: "draft-001",
          expectedDraftRevision: 1,
        },
      });
      expect(noteFromDraft.statusCode).toBe(201);
      const draftStillExists = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/note-drafts/draft-001",
        headers: ctx.authHeaders(false),
      });
      expect(draftStillExists.statusCode).toBe(200);
      expect(draftStillExists.json().body).toBe("Draft text v2 newer typing");

      // Delete with stale revision fails (409), matching revision succeeds
      const badDel = await ctx.server.app.inject({
        method: "DELETE",
        url: "/api/libraries/lib-alpha/note-drafts/draft-001?expectedDraftRevision=1",
        headers: ctx.authHeaders(true),
      });
      expect(badDel.statusCode).toBe(409);
      const okDel = await ctx.server.app.inject({
        method: "DELETE",
        url: "/api/libraries/lib-alpha/note-drafts/draft-001?expectedDraftRevision=2",
        headers: ctx.authHeaders(true),
      });
      expect(okDel.statusCode).toBe(200);

      // Favorites: explicit boolean (never toggle) & retired item preserved
      const retiredFav = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/favorites/kb-retired-01",
        headers: ctx.authHeaders(false),
      });
      expect(retiredFav.json().favorited).toBe(true);
      expect(retiredFav.json().item.retired).toBe(true);

      const favOn1 = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-exposure",
        headers: ctx.authHeaders(true),
        payload: { favorited: true, operationId: "op-fav-1" },
      });
      expect(favOn1.statusCode).toBe(200);
      expect(favOn1.json().favorited).toBe(true);
      const favOn2 = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-exposure",
        headers: ctx.authHeaders(true),
        payload: { favorited: true, operationId: "op-fav-2" },
      });
      expect(favOn2.json().favorited).toBe(true);
      const favList = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/favorites",
        headers: ctx.authHeaders(false),
      });
      expect(validateFavorites(favList.json())).toEqual({ ok: true });

      // Reading state: ignores background preload and programmatic positioning
      const bgRes = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/reading/kb-aperture",
        headers: ctx.authHeaders(true),
        payload: { eventKind: "background-preload" },
      });
      expect(bgRes.json().accepted).toBe(false);
      const progRes = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/reading/kb-aperture",
        headers: ctx.authHeaders(true),
        payload: { eventKind: "programmatic-position" },
      });
      expect(progRes.json().accepted).toBe(false);

      // Out-of-order actionSequence merge: seq 8 @ 30% (block 3) then seq 7 @ 80% (block 8)
      const seq8 = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/reading/kb-aperture",
        headers: ctx.authHeaders(true),
        payload: {
          eventKind: "active-reading",
          point: {
            contentVersion: SAMPLE_SHA,
            textVersion: TEXT_VERSION,
            blockIndex: 3,
            inBlockOffset: 0,
            actionSequence: 8,
            recordedAt: "2026-12-29T08:00:08Z",
          },
        },
      });
      expect(seq8.statusCode).toBe(200);
      const seq7 = await ctx.server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/reading/kb-aperture",
        headers: ctx.authHeaders(true),
        payload: {
          eventKind: "active-reading",
          point: {
            contentVersion: SAMPLE_SHA,
            textVersion: TEXT_VERSION,
            blockIndex: 8,
            inBlockOffset: 0,
            actionSequence: 7,
            recordedAt: "2026-12-29T08:00:07Z",
          },
        },
      });
      expect(seq7.statusCode).toBe(200);
      const readingAfter = seq7.json();
      expect(readingAfter.record.continuePoint.blockIndex).toBe(3);
      expect(readingAfter.record.continuePoint.actionSequence).toBe(8);
      expect(readingAfter.record.farthestPoint.blockIndex).toBe(8);
      expect(readingAfter.record.farthestPoint.actionSequence).toBe(7);

      // D34: 101 foreground displays cap recent at 100 while preserving evicted kb-aperture points
      for (let i = 0; i < 101; i++) {
        const artId =
          i === 0 ? "kb-aperture" : `art-${String(i).padStart(3, "0")}`;
        const ts = new Date(
          Date.parse("2026-12-29T09:00:00Z") + i * 1000,
        ).toISOString();
        const disp = await ctx.server.app.inject({
          method: "PUT",
          url: `/api/libraries/lib-alpha/reading/${artId}`,
          headers: ctx.authHeaders(true),
          payload: { eventKind: "foreground-display", displayedAt: ts },
        });
        expect(disp.statusCode).toBe(200);
      }

      const recentRes = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/recent",
        headers: ctx.authHeaders(false),
      });
      const recentItems = recentRes.json<{ items: { articleId: string }[] }>()
        .items;
      expect(recentItems).toHaveLength(100);
      expect(recentItems.some((r) => r.articleId === "kb-aperture")).toBe(
        false,
      );

      const evictedReading = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/reading/kb-aperture",
        headers: ctx.authHeaders(false),
      });
      expect(evictedReading.json().record.continuePoint.blockIndex).toBe(3);
      expect(evictedReading.json().record.farthestPoint.blockIndex).toBe(8);

      const favStillKept = await ctx.server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/favorites/kb-aperture",
        headers: ctx.authHeaders(false),
      });
      expect(favStillKept.json().favorited).toBe(true);

      const stateOnDisk = JSON.parse(
        readFileSync(
          join(ctx.groveHome, "libraries", "lib-alpha", "reading-state.json"),
          "utf8",
        ),
      );
      expect(validateReadingState(stateOnDisk)).toEqual({ ok: true });
    } finally {
      await ctx.server.close();
    }
  });

  test("serializes real multi-process lock contention and recovers stale PID / expired lease locks", async () => {
    const root = makeTempDir("grove-m3-02-locks-");
    const groveHome = join(root, "home");
    const counterPath = join(root, "counter.json");

    // Lock ordering check: sorted lexicographically by (libraryId, noteId) before knowledge-commit
    const sorted = sortNoteLockTargets([
      { libraryId: "lib-b", noteId: "note-1" },
      { libraryId: "lib-a", noteId: "note-2" },
      { libraryId: "lib-a", noteId: "note-1" },
      { libraryId: "lib-a", noteId: "note-1" },
    ]);
    expect(sorted).toEqual([
      { libraryId: "lib-a", noteId: "note-1" },
      { libraryId: "lib-a", noteId: "note-2" },
      { libraryId: "lib-b", noteId: "note-1" },
    ]);

    const orderKeys: string[] = [];
    await withOrderedLocks(
      {
        groveHome,
        noteTargets: sorted,
        knowledgeCommitLibraryId: "lib-a",
      },
      (locks) => {
        for (const lock of locks) {
          expect(validateGroveHomeLockFile(lock.record)).toEqual({ ok: true });
          orderKeys.push(lock.lockKey);
        }
      },
    );
    expect(orderKeys).toEqual([
      "note:lib-a:note-1",
      "note:lib-a:note-2",
      "note:lib-b:note-1",
      "library:lib-a:knowledge-commit",
    ]);

    // Stale dead-PID lock recovery
    const deadKey = "note:lib-alpha:dead-note";
    const deadPath = resolveLockPath(groveHome, deadKey);
    mkdirSync(join(groveHome, "locks"), { recursive: true });
    writeFileSync(
      deadPath,
      JSON.stringify({
        schemaVersion: 1,
        lockKey: deadKey,
        libraryId: "lib-alpha",
        noteId: "dead-note",
        pid: 999999,
        acquiredAt: "2026-12-29T00:00:00Z",
        leaseExpiresAt: "2099-01-01T00:00:00Z",
      }),
    );
    const deadLock = await acquireLock({
      groveHome,
      libraryId: "lib-alpha",
      noteId: "dead-note",
      timeoutMs: 1000,
    });
    expect(deadLock.record.pid).toBe(process.pid);
    deadLock.release();

    // Expired-lease lock recovery (even with live PID)
    const expKey = "note:lib-alpha:exp-note";
    const expPath = resolveLockPath(groveHome, expKey);
    writeFileSync(
      expPath,
      JSON.stringify({
        schemaVersion: 1,
        lockKey: expKey,
        libraryId: "lib-alpha",
        noteId: "exp-note",
        pid: process.pid,
        acquiredAt: "2020-01-01T00:00:00Z",
        leaseExpiresAt: "2020-01-01T00:01:00Z",
      }),
    );
    const expLock = await acquireLock({
      groveHome,
      libraryId: "lib-alpha",
      noteId: "exp-note",
      timeoutMs: 1000,
    });
    expLock.release();

    // Active unexpired lock held by current live PID times out cleanly
    const activeLock = await acquireLock({
      groveHome,
      libraryId: "lib-alpha",
      noteId: "busy-note",
      leaseMs: 30000,
    });
    try {
      await expect(
        acquireLock({
          groveHome,
          libraryId: "lib-alpha",
          noteId: "busy-note",
          timeoutMs: 120,
          pollIntervalMs: 20,
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          isGroveError(err) && err.code === GROVE_ERROR_CODES.LOCK_TIMEOUT,
      );
    } finally {
      activeLock.release();
    }

    // Real multi-process contention: 4 child processes x 5 increments = 20 exact updates
    const workers = [0, 1, 2, 3].map(
      (idx) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [
              LOCK_WORKER_PATH,
              groveHome,
              "lib-alpha",
              "shared-note",
              counterPath,
              "5",
              `w${idx}`,
            ],
            { stdio: ["ignore", "pipe", "pipe"] },
          );
          let stderr = "";
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
          });
          child.on("exit", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`Worker ${idx} failed (${code}): ${stderr}`));
          });
        }),
    );
    await Promise.all(workers);

    const counter = JSON.parse(readFileSync(counterPath, "utf8")) as {
      value: number;
      events: string[];
    };
    expect(counter.value).toBe(20);
    // Verify strict mutual exclusion: every enter must be immediately followed by its matching exit.
    expect(counter.events).toHaveLength(40);
    for (let i = 0; i < counter.events.length; i += 2) {
      const enter = counter.events[i]!;
      const exit = counter.events[i + 1]!;
      expect(enter.startsWith("enter:")).toBe(true);
      expect(exit).toBe(enter.replace("enter:", "exit:"));
    }
  }, 30000);

  test("hardening: serializes cross-note same-operationId conflicts and recovers createNote from preparing journal without duplicates", async () => {
    const root = makeTempDir("grove-m3-02-op-harden-");
    const groveHome = join(root, "home");
    const personalRoot = join(root, "pers-alpha");
    cpSync(FIXTURE_ALPHA_PERSONAL, personalRoot, { recursive: true });
    const reqAnchor = {
      scope: ARTICLE_ANCHOR.scope,
      contentVersion: ARTICLE_ANCHOR.contentVersion,
      textVersion: ARTICLE_ANCHOR.textVersion,
    };

    let seq = 0;
    const svc = new NotesService({
      groveHome,
      libraryId: "lib-alpha",
      personalRoot,
      generateId: () => `note-prep-${++seq}`,
    });

    // 1. Concurrent cross-note operations sharing one operationId: exactly one succeeds, one fails with OPERATION_CONFLICT.
    const [r1, r2] = await Promise.allSettled([
      svc.createNote({
        operationId: "op-shared-race",
        articleId: "kb-aperture",
        category: "Question",
        body: "First note payload",
        anchor: reqAnchor,
      }),
      svc.updateProtection("note-a-005", {
        operationId: "op-shared-race",
        expectedRevision: 2,
        agentKeepOut: true,
      }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(
      isGroveError((rejected[0] as PromiseRejectedResult).reason) &&
        ((rejected[0] as PromiseRejectedResult).reason as { code: string })
          .code === GROVE_ERROR_CODES.OPERATION_CONFLICT,
    ).toBe(true);

    // 2. Crash after note file write, before receipt/journal result-recorded write.
    let crashOnce = true;
    let allocated = 0;
    const crashingDrafts = {
      deleteDraftIfRevisionMatches: async () => {
        if (crashOnce) {
          crashOnce = false;
          throw new Error("Simulated crash after note write before receipt");
        }
      },
    };
    const crashingSvc = new NotesService({
      groveHome,
      libraryId: "lib-alpha",
      personalRoot,
      draftsService: crashingDrafts as never,
      generateId: () => `note-crash-${++allocated}`,
    });
    const payload = {
      operationId: "op-crash-after-note",
      articleId: "kb-aperture",
      category: "Question" as const,
      body: "Crash-safe note creation",
      draftId: "draft-crash-1",
      expectedDraftRevision: 1,
      anchor: reqAnchor,
    };
    await expect(crashingSvc.createNote(payload)).rejects.toThrow(
      "Simulated crash after note write before receipt",
    );
    expect(
      existsSync(
        join(personalRoot, "active", "kb-aperture", "note-crash-1.json"),
      ),
    ).toBe(true);
    const journalPath = join(
      getLibraryOperationsDir(groveHome, "lib-alpha"),
      "op-crash-after-note.json",
    );
    expect(existsSync(journalPath)).toBe(true);
    expect(JSON.parse(readFileSync(journalPath, "utf8")).stage).toBe(
      "preparing",
    );

    // Retrying with the same operationId recovers the exact pre-allocated note without creating a duplicate!
    const recovered = await crashingSvc.createNote(payload);
    expect(recovered.statusCode).toBe(201);
    expect(recovered.body.noteId).toBe("note-crash-1");
    expect(allocated).toBe(1);

    // Replay returns the exact same record.
    const replayed = await crashingSvc.createNote(payload);
    expect(replayed.body.noteId).toBe("note-crash-1");
  });

  test("hardens SseHub maxClients cap & keepalive cleanup and protects .reclaim guard by dev/ino identity", async () => {
    // 1. SseHub connection cap + heartbeat comments + dead socket pruning + timer cleanup.
    class FakeSseResponse extends EventEmitter {
      chunks: string[] = [];
      writableEnded = false;
      destroyed = false;
      failOnWrite = false;
      write(chunk: string): boolean {
        if (this.failOnWrite) throw new Error("EPIPE");
        this.chunks.push(chunk);
        return true;
      }
      end(): this {
        this.writableEnded = true;
        this.emit("close");
        return this;
      }
    }

    const hub = new SseHub({ maxClients: 2, heartbeatIntervalMs: 25 });
    const c1 = new FakeSseResponse();
    const c2 = new FakeSseResponse();
    const c3 = new FakeSseResponse();

    hub.register({
      res: c1 as unknown as ServerResponse,
      bindingId: "bind-1",
      libraryId: "lib-alpha",
      buildId: "b1",
      scopeId: "s1",
    });
    hub.register({
      res: c2 as unknown as ServerResponse,
      bindingId: "bind-1",
      libraryId: "lib-alpha",
      buildId: "b1",
      scopeId: "s1",
    });
    expect(hub.clientCount).toBe(2);
    expect(hub.hasActiveHeartbeat).toBe(true);

    // Third client evicts oldest client (c1) so clientCount never exceeds maxClients.
    hub.register({
      res: c3 as unknown as ServerResponse,
      bindingId: "bind-1",
      libraryId: "lib-alpha",
      buildId: "b1",
      scopeId: "s1",
    });
    expect(hub.clientCount).toBe(2);
    expect(c1.writableEnded).toBe(true);

    // Heartbeat writes `: keepalive\n\n` and prunes broken sockets.
    c2.failOnWrite = true;
    hub.sendHeartbeat();
    expect(hub.clientCount).toBe(1);
    expect(c3.chunks.some((ch) => ch === ": keepalive\n\n")).toBe(true);

    // Closing last client stops heartbeat timer cleanly.
    c3.end();
    expect(hub.clientCount).toBe(0);
    expect(hub.hasActiveHeartbeat).toBe(false);

    // 2. `.reclaim` guard dev/ino identity check prevents deleting a concurrently replaced guard.
    const root = makeTempDir("grove-reclaim-race-");
    const guardPath = join(root, "sample.lock.reclaim");
    writeFileSync(guardPath, "1001:old-guard");
    const oldStat = statSync(guardPath);

    // Simulate concurrent reclaimer replacing the guard with a brand-new file (new inode / content).
    unlinkSync(guardPath);
    writeFileSync(guardPath, "2002:fresh-guard");

    const removedStale = unlinkIfSameIdentity(guardPath, {
      dev: oldStat.dev,
      ino: oldStat.ino,
      raw: "1001:old-guard",
    });
    expect(removedStale).toBe(false);
    expect(existsSync(guardPath)).toBe(true);
    expect(readFileSync(guardPath, "utf8")).toBe("2002:fresh-guard");

    // Matching dev/ino + content removes the guard cleanly.
    const freshStat = statSync(guardPath);
    const removedFresh = unlinkIfSameIdentity(guardPath, {
      dev: freshStat.dev,
      ino: freshStat.ino,
      raw: "2002:fresh-guard",
    });
    expect(removedFresh).toBe(true);
    expect(existsSync(guardPath)).toBe(false);
  });
});
