import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { buildStaticSite, verifyStaticOutputHygiene } from "../build/index.js";
import {
  buildPersonalReaderAssets,
  resetPersonalReaderAssetsCache,
} from "../cli/personal-assets.js";
import {
  startGroveService,
  type StartedGroveService,
} from "../cli/personal-commands.js";
import {
  TEXT_VERSION,
  manualReattachAnchor,
  sliceByCodePoints,
  type CanonicalBlock,
  type DeviceBindingRecord,
  type NoteRecord,
} from "../core/index.js";
import {
  composePersonalNotesPageHtml,
  createPersonalServer,
  enhanceHtmlForPersonalMode,
  getLibraryPreviewDir,
  resolveNotesRouteView,
  type PersonalNotesRouteView,
} from "../personal/index.js";
import {
  computeUnifiedAnnotationSegments,
  verifyAndResolveNoteAnchor,
} from "../reader/personal-anchors.js";
import { validateReadingState } from "./schemas/validators.js";

const FIXTURE_ALPHA_LIB = join(
  process.cwd(),
  "tests/fixtures/libraries/lib-alpha",
);
const FIXTURE_ALPHA_PERSONAL = join(
  process.cwd(),
  "tests/fixtures/personal/lib-alpha-personal",
);

const tempRoots: string[] = [];
const activeServices: StartedGroveService[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function copyFixture(src: string, dest: string): string {
  cpSync(src, dest, { recursive: true });
  return dest;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as AddressInfo;
      const port = addr.port;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
    srv.on("error", reject);
  });
}

function findFirstWasmFile(dir: string, prefix = ""): string | null {
  if (!existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findFirstWasmFile(full, rel);
      if (nested) return nested;
    } else if (entry.name.endsWith(".wasm")) {
      return `/${rel}`;
    }
  }
  return null;
}

afterEach(async () => {
  while (activeServices.length > 0) {
    const svc = activeServices.pop()!;
    await svc.close();
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M3-03 Personal Mode asset bundling, HTML composition, and D30 invariants", () => {
  test("buildPersonalReaderAssets produces a browser-safe ESM bundle and CSS without server leaks", async () => {
    resetPersonalReaderAssetsCache();
    const assets = await buildPersonalReaderAssets();
    expect(assets.scriptJs.length).toBeGreaterThan(1000);
    expect(assets.styleCss.length).toBeGreaterThan(500);
    expect(assets.scriptJs).not.toContain("node:fs");
    expect(assets.scriptJs).not.toContain("fastify");
    expect(assets.scriptJs).not.toContain("/" + "home/");
    expect(assets.scriptJs).not.toContain("/" + "opt/");
    expect(assets.styleCss).toContain("#grove-selection-toolbar");
    expect(assets.styleCss).toContain("--grove-vv-bottom");
  });

  test("html-compose transforms real Astro build output in memory while disk output stays pure static", async () => {
    const root = makeTempDir("grove-m303-compose-");
    const libDir = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const outDir = join(root, "out");

    await buildStaticSite({
      libraryDir: libDir,
      outDir,
      mode: "full",
    });

    const hygiene = verifyStaticOutputHygiene(outDir, {
      forbiddenPaths: [libDir, root],
    });
    expect(hygiene.ok).toBe(true);
    expect(hygiene.violations).toHaveLength(0);

    const rawArticleHtml = readFileSync(
      join(outDir, "a", "kb-aperture", "index.html"),
      "utf8",
    );
    expect(rawArticleHtml).not.toContain("personal-reader");
    expect(rawArticleHtml).not.toContain('data-grove-store-mode="personal"');

    const enhanced = enhanceHtmlForPersonalMode(rawArticleHtml, "");
    expect(enhanced).toContain('<html data-grove-store-mode="personal"');
    expect(enhanced).toContain("/_grove/personal/personal-reader.css");
    expect(enhanced).toContain("/_grove/personal/personal-reader.js");
    expect(enhanced).toContain('id="grove-nav-notes"');
    expect(enhanced).toContain('id="grove-add-note-btn"');
    expect(enhanced).toContain('id="grove-article-note-count"');
    expect(enhanced).toContain(
      "Personal reading mode · local annotation service active",
    );
    expect(enhanced).toContain("<kbd>Alt+N</kbd>");

    // Idempotent double invocation.
    const enhancedTwice = enhanceHtmlForPersonalMode(enhanced, "");
    expect(enhancedTwice).toBe(enhanced);
    expect(enhancedTwice.match(/id="grove-nav-notes"/g)?.length ?? 0).toBe(1);
    expect(enhancedTwice.match(/id="grove-add-note-btn"/g)?.length ?? 0).toBe(
      1,
    );

    // Route resolution including basePath and trailing-slash redirect.
    expect(resolveNotesRouteView("/notes/")).toBe("active");
    expect(resolveNotesRouteView("/notes/highlights/")).toBe("highlights");
    expect(resolveNotesRouteView("/notes/updates/")).toBe("updates");
    expect(resolveNotesRouteView("/notes/withdrawn/")).toBe("withdrawn");
    expect(resolveNotesRouteView("/notes/archive/")).toBe("archive");
    expect(resolveNotesRouteView("/notes")).toBe("redirect-slash");
    expect(resolveNotesRouteView("/notes/highlights")).toBe("redirect-slash");
    expect(resolveNotesRouteView("/notes/updates")).toBe("redirect-slash");
    expect(resolveNotesRouteView("/notes/withdrawn")).toBe("redirect-slash");
    expect(resolveNotesRouteView("/notes/archive")).toBe("redirect-slash");
    expect(resolveNotesRouteView("/a/kb-aperture/")).toBeNull();
    expect(
      resolveNotesRouteView("/docs/grove/notes/updates/", "/docs/grove"),
    ).toBe("updates");
    expect(resolveNotesRouteView("/docs/grove/notes", "/docs/grove")).toBe(
      "redirect-slash",
    );

    const favTemplate = readFileSync(
      join(outDir, "favorites", "index.html"),
      "utf8",
    );
    const views: readonly PersonalNotesRouteView[] = [
      "active",
      "highlights",
      "updates",
      "withdrawn",
      "archive",
    ];
    for (const view of views) {
      const composed = composePersonalNotesPageHtml(favTemplate, view, "");
      expect(composed).toContain('<html data-grove-store-mode="personal"');
      expect(composed).toContain(`data-grove-route-kind="notes"`);
      expect(composed).toContain(`data-grove-notes-view="${view}"`);
      expect(composed).toContain(
        `data-grove-notes-tab="${view}" aria-current="page"`,
      );
      expect(composed).toContain('id="grove-notes-filters"');
      expect(composed).toContain('id="grove-notes-list"');
      expect(composed).toContain('id="grove-notes-pager"');
      expect(composed).toContain('id="grove-list-catalog"');
      expect(composed).toContain('id="grove-retired-catalog"');
      expect(composed).toContain('id="grove-breadcrumbs"');
      expect(composed).toMatch(
        /<span\b[^>]*id="grove-article-actions"[^>]*\bhidden\b/i,
      );
    }
  }, 30_000);

  test("personal loopback server serves composed /notes/*, no-store assets, /reading, and .wasm; static mode returns 404", async () => {
    const root = makeTempDir("grove-m303-srv-");
    const groveHome = join(root, "home");
    const libDir = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persDir = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-alpha"),
    );

    const port = await allocateFreePort();
    const personalSvc = await startGroveService({
      libraryDir: libDir,
      personalDir: persDir,
      port,
      groveHome,
      noWatch: true,
    });
    activeServices.push(personalSvc);

    // Pure static preview dir on disk must remain uncontaminated.
    const previewDir = getLibraryPreviewDir(groveHome, "lib-alpha");
    const previewHygiene = verifyStaticOutputHygiene(previewDir, {
      forbiddenPaths: [libDir, persDir, root],
    });
    expect(previewHygiene.ok).toBe(true);
    expect(existsSync(join(previewDir, "notes"))).toBe(false);

    const jsRes = await fetch(
      `${personalSvc.url}/_grove/personal/personal-reader.js`,
    );
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("text/javascript");
    expect(jsRes.headers.get("cache-control")).toBe("no-store");

    const cssRes = await fetch(
      `${personalSvc.url}/_grove/personal/personal-reader.css`,
    );
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toContain("text/css");
    expect(cssRes.headers.get("cache-control")).toBe("no-store");

    const redirRes = await fetch(`${personalSvc.url}/notes`, {
      redirect: "manual",
    });
    expect(redirRes.status).toBe(302);
    expect(redirRes.headers.get("location")).toBe("/notes/");

    for (const sub of [
      "/notes/",
      "/notes/highlights/",
      "/notes/updates/",
      "/notes/withdrawn/",
      "/notes/archive/",
    ]) {
      const r = await fetch(`${personalSvc.url}${sub}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/html");
      const html = await r.text();
      expect(html).toContain('data-grove-store-mode="personal"');
      expect(html).toContain('id="grove-nav-notes"');
    }

    const sessionRes = await fetch(
      `${personalSvc.url}/api/libraries/lib-alpha/session`,
    );
    expect(sessionRes.status).toBe(200);
    const rawCookie = sessionRes.headers.get("set-cookie") ?? "";
    const cookiePair = rawCookie.split(";")[0] ?? "";
    const session = (await sessionRes.json()) as {
      bindingId: string;
      csrfToken: string;
    };

    const readingRes = await fetch(
      `${personalSvc.url}/api/libraries/lib-alpha/reading`,
      {
        headers: {
          cookie: cookiePair,
          "x-grove-binding": session.bindingId,
        },
      },
    );
    expect(readingRes.status).toBe(200);
    const readingState = (await readingRes.json()) as unknown;
    expect(validateReadingState(readingState).ok).toBe(true);

    const wasmRel = findFirstWasmFile(previewDir);
    if (wasmRel) {
      const wasmRes = await fetch(`${personalSvc.url}${wasmRel}`);
      expect(wasmRes.status).toBe(200);
      expect(wasmRes.headers.get("content-type")).toContain("application/wasm");
    }

    await personalSvc.close();
    activeServices.pop();

    // Static-only service must reject personal assets and /notes/*.
    const staticPort = await allocateFreePort();
    const staticSvc = await startGroveService({
      libraryDir: libDir,
      port: staticPort,
      groveHome: join(root, "home-static"),
      noWatch: true,
    });
    activeServices.push(staticSvc);

    expect(
      (await fetch(`${staticSvc.url}/_grove/personal/personal-reader.js`))
        .status,
    ).toBe(404);
    expect(
      (await fetch(`${staticSvc.url}/_grove/personal/personal-reader.css`))
        .status,
    ).toBe(404);
    expect((await fetch(`${staticSvc.url}/notes/`)).status).toBe(404);

    const staticHomeHtml = await (await fetch(`${staticSvc.url}/`)).text();
    expect(staticHomeHtml).not.toContain('data-grove-store-mode="personal"');
    expect(staticHomeHtml).not.toContain('id="grove-nav-notes"');
  }, 30_000);

  test("pure D30 Unicode anchoring, ambiguity detachment, overlap sweep-line, and immutable initialAnchor reattach", () => {
    const ver1 = `sha256:${"a".repeat(64)}`;
    const ver2 = `sha256:${"b".repeat(64)}`;
    const unicodeText = "甲😀乙 calibration note";
    expect(sliceByCodePoints(unicodeText, 2, 3)).toBe("乙");

    const baseNote: NoteRecord = {
      schemaVersion: 1,
      noteId: "note-u-001",
      libraryId: "lib-alpha",
      articleId: "kb-anchor-lab",
      revision: 1,
      category: "Bookmark",
      agentKeepOut: false,
      body: "",
      highlightColor: "Yellow",
      initialAnchor: {
        scope: "selection",
        contentVersion: ver1,
        textVersion: TEXT_VERSION,
        startBlockId: "blk-1",
        endBlockId: "blk-1",
        startOffset: 2,
        endOffset: 3,
        selectedText: "乙",
        prefixContext: "甲😀",
        suffixContext: " calibration note",
      },
      anchor: {
        scope: "selection",
        contentVersion: ver1,
        textVersion: TEXT_VERSION,
        startBlockId: "blk-1",
        endBlockId: "blk-1",
        startOffset: 2,
        endOffset: 3,
        selectedText: "乙",
        prefixContext: "甲😀",
        suffixContext: " calibration note",
      },
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    };

    const attachedBlocks: readonly CanonicalBlock[] = [
      { blockId: "blk-1", kind: "paragraph", order: 0, text: unicodeText },
    ];
    const resolvedAttached = verifyAndResolveNoteAnchor(
      baseNote,
      ver1,
      attachedBlocks,
    );
    expect(resolvedAttached.effectiveAttachment).toBe("Attached");

    // Deleted passage -> Detached without guessing.
    const deletedBlocks: readonly CanonicalBlock[] = [
      {
        blockId: "blk-1",
        kind: "paragraph",
        order: 0,
        text: "Completely rewritten paragraph without glyph.",
      },
    ];
    const resolvedDeleted = verifyAndResolveNoteAnchor(
      baseNote,
      ver2,
      deletedBlocks,
    );
    expect(resolvedDeleted.effectiveAttachment).toBe("Detached");

    // Ambiguous repeated occurrences without unique context -> Detached.
    const dupNote: NoteRecord = {
      ...baseNote,
      anchor: {
        scope: "selection",
        contentVersion: ver1,
        textVersion: TEXT_VERSION,
        startBlockId: "blk-9",
        endBlockId: "blk-9",
        startOffset: 0,
        endOffset: 11,
        selectedText: "alpha-token",
      },
    };
    const dupBlocks: readonly CanonicalBlock[] = [
      {
        blockId: "blk-1",
        kind: "paragraph",
        order: 0,
        text: "First alpha-token and second alpha-token.",
      },
    ];
    expect(
      verifyAndResolveNoteAnchor(dupNote, ver2, dupBlocks).effectiveAttachment,
    ).toBe("Detached");

    // Deterministic sweep-line overlap segmentation (3-way crosshatch, 4-way multi).
    const segs3 = computeUnifiedAnnotationSegments([
      {
        noteId: "note-c",
        category: "Question",
        startOffset: 5,
        endOffset: 10,
      },
      {
        noteId: "note-b",
        category: "Bookmark",
        highlightColor: "Green",
        startOffset: 5,
        endOffset: 15,
      },
      {
        noteId: "note-a",
        category: "Bookmark",
        highlightColor: "Yellow",
        startOffset: 0,
        endOffset: 10,
      },
    ]);
    expect(segs3).toHaveLength(3);
    expect(segs3[0]).toMatchObject({
      startOffset: 0,
      endOffset: 5,
      count: 1,
      isOverlap: false,
      pattern: "solid",
      noteIds: ["note-a"],
    });
    expect(segs3[1]).toMatchObject({
      startOffset: 5,
      endOffset: 10,
      count: 3,
      isOverlap: true,
      pattern: "crosshatch",
      noteIds: ["note-a", "note-b", "note-c"],
    });
    expect(segs3[2]).toMatchObject({
      startOffset: 10,
      endOffset: 15,
      count: 1,
      isOverlap: false,
      pattern: "solid",
      noteIds: ["note-b"],
    });

    const segs4 = computeUnifiedAnnotationSegments([
      {
        noteId: "note-a",
        category: "Bookmark",
        highlightColor: "Yellow",
        startOffset: 0,
        endOffset: 10,
      },
      {
        noteId: "note-b",
        category: "Bookmark",
        highlightColor: "Green",
        startOffset: 0,
        endOffset: 10,
      },
      {
        noteId: "note-c",
        category: "Bookmark",
        highlightColor: "Blue",
        startOffset: 0,
        endOffset: 10,
      },
      {
        noteId: "note-d",
        category: "Personal Note",
        startOffset: 0,
        endOffset: 10,
      },
    ]);
    expect(segs4).toHaveLength(1);
    expect(segs4[0]).toMatchObject({
      count: 4,
      isOverlap: true,
      pattern: "multi",
      noteIds: ["note-a", "note-b", "note-c", "note-d"],
    });

    // Manual reattachment keeps initialAnchor immutable.
    const originalInitial = structuredClone(baseNote.initialAnchor);
    const reattached = manualReattachAnchor(
      { initialAnchor: baseNote.initialAnchor, anchor: baseNote.anchor },
      {
        scope: "selection",
        contentVersion: ver2,
        textVersion: TEXT_VERSION,
        startBlockId: "blk-1",
        endBlockId: "blk-1",
        startOffset: 0,
        endOffset: 10,
        selectedText: "Completely",
      },
    );
    expect(reattached.attachmentState).toBe("Attached");
    expect(reattached.initialAnchor).toEqual(originalInitial);
    expect(reattached.anchor.contentVersion).toBe(ver2);
  });

  test("hardens Personal Mode server: sub-path basePath, 404 cookies/security headers, Host/Origin on unknown /api/*, and 413 status", async () => {
    const root = makeTempDir("grove-m3-hardening-");
    const staticDir = join(root, "dist-docs");
    mkdirSync(join(staticDir, "favorites"), { recursive: true });
    writeFileSync(
      join(staticDir, ".grove-build-marker.json"),
      JSON.stringify({
        owner: "grove-engine",
        schemaVersion: 1,
        libraryId: "lib-alpha",
        scopeId: "scope-docs",
        buildId: "build-docs",
        mode: "static",
        basePath: "/docs",
      }),
    );
    const minimalShellHtml = [
      '<!doctype html><html lang="en" data-grove-base="/docs"><head><title>Library</title></head>',
      '<body><nav><a class="grove-nav-item" href="/docs/recent/">Recent</a></nav><main id="viewport"><article class="grove-main"></article></main></body></html>',
    ].join("");
    writeFileSync(join(staticDir, "index.html"), minimalShellHtml);
    writeFileSync(join(staticDir, "favorites", "index.html"), minimalShellHtml);
    writeFileSync(join(staticDir, "404.html"), minimalShellHtml);

    const personalRoot = join(root, "personal");
    mkdirSync(personalRoot, { recursive: true });
    const port = await allocateFreePort();
    const binding: DeviceBindingRecord = {
      bindingId: "bind-docs-001",
      libraryId: "lib-alpha",
      knowledgeRoot: join(root, "lib"),
      personalRoot,
      mode: "personal",
      port,
      updatedAt: "2026-12-30T00:00:00.000Z",
    };

    const server = createPersonalServer({
      binding,
      buildId: "build-docs",
      scopeId: "scope-docs",
      groveHome: join(root, "home"),
      staticDir,
      personalAssets: {
        scriptJs: "/* personal-reader */",
        styleCss: "/* personal-reader-css */",
      },
    });
    const addr = await server.listen();
    try {
      // 1. Sub-path basePath `/docs` routes & personal asset injection.
      const homeRes = await fetch(`${addr.url}/docs/`);
      expect(homeRes.status).toBe(200);
      expect(homeRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(homeRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(homeRes.headers.get("x-frame-options")).toBe("DENY");
      expect(homeRes.headers.get("content-security-policy")).toBe(
        "frame-ancestors 'none'",
      );
      const homeHtml = await homeRes.text();
      expect(homeHtml).toContain("/docs/_grove/personal/personal-reader.js");
      expect(homeHtml).toContain("/docs/_grove/personal/personal-reader.css");
      expect(homeHtml).toContain('href="/docs/notes/"');

      const notesRes = await fetch(`${addr.url}/docs/notes/`);
      expect(notesRes.status).toBe(200);
      const notesHtml = await notesRes.text();
      expect(notesHtml).toContain("<title>Notes · Library</title>");
      expect(notesHtml).toContain("/docs/_grove/personal/personal-reader.js");

      const jsRes = await fetch(
        `${addr.url}/docs/_grove/personal/personal-reader.js`,
      );
      expect(jsRes.status).toBe(200);
      expect(await jsRes.text()).toBe("/* personal-reader */");

      const cssRes = await fetch(
        `${addr.url}/docs/_grove/personal/personal-reader.css`,
      );
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toBe("/* personal-reader-css */");

      // 2. 404 fallback in personal mode sets cookie only when session is missing, always sends Cache-Control: no-store + security headers.
      const missNoCookie = await fetch(`${addr.url}/docs/no-such-page/`);
      expect(missNoCookie.status).toBe(404);
      expect(missNoCookie.headers.get("cache-control")).toBe("no-store");
      expect(missNoCookie.headers.get("set-cookie")).toContain(
        "grove_session=",
      );
      expect(missNoCookie.headers.get("x-frame-options")).toBe("DENY");
      const sessionCookiePair = (
        missNoCookie.headers.get("set-cookie") ?? ""
      ).split(";")[0]!;

      const missWithCookie = await fetch(`${addr.url}/docs/no-such-page/`, {
        headers: { cookie: sessionCookiePair },
      });
      expect(missWithCookie.status).toBe(404);
      expect(missWithCookie.headers.get("cache-control")).toBe("no-store");
      expect(missWithCookie.headers.get("set-cookie")).toBeNull();

      // 3. Unknown /api/* route must enforce Host and Origin BEFORE returning 404.
      const badHostRes = await server.app.inject({
        method: "GET",
        url: "/api/unknown-endpoint",
        headers: { host: "evil.example:9999" },
      });
      expect(badHostRes.statusCode).toBe(403);

      const badOriginRes = await server.app.inject({
        method: "GET",
        url: "/api/unknown-endpoint",
        headers: {
          host: `127.0.0.1:${port}`,
          origin: "https://evil.example",
        },
      });
      expect(badOriginRes.statusCode).toBe(403);

      const validUnknownApi = await server.app.inject({
        method: "GET",
        url: "/api/unknown-endpoint",
        headers: { host: `127.0.0.1:${port}` },
      });
      expect(validUnknownApi.statusCode).toBe(404);
      expect(validUnknownApi.headers["x-content-type-options"]).toBe("nosniff");
      expect(validUnknownApi.headers["referrer-policy"]).toBe("no-referrer");

      // 4. Oversized payload (> 1 MiB) must preserve 413 status code (not flatten to 400).
      const sess = server.getSessionInfo();
      const hugeBody = JSON.stringify({ pad: "x".repeat(1_200_000) });
      const tooLargeRes = await server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: sessionCookiePair,
          "x-grove-csrf": sess.csrfToken,
          "x-grove-binding": sess.bindingId,
          "content-type": "application/json",
        },
        payload: hugeBody,
      });
      expect(tooLargeRes.statusCode).toBe(413);
    } finally {
      await server.close();
    }

    // 5. Static mode 404 fallback must NOT issue Set-Cookie, and must still send Cache-Control: no-store.
    const staticPort = await allocateFreePort();
    const staticServer = createPersonalServer({
      binding: {
        ...binding,
        bindingId: "bind-docs-static-001",
        mode: "static",
        port: staticPort,
      },
      buildId: "build-docs",
      scopeId: "scope-docs",
      groveHome: join(root, "home-static-only"),
      staticDir,
    });
    const staticAddr = await staticServer.listen();
    try {
      const staticMiss = await fetch(`${staticAddr.url}/docs/no-such-page/`);
      expect(staticMiss.status).toBe(404);
      expect(staticMiss.headers.get("cache-control")).toBe("no-store");
      expect(staticMiss.headers.get("set-cookie")).toBeNull();
      expect(staticMiss.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      await staticServer.close();
    }
  });
});
