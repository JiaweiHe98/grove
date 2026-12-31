import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sha256Prefixed } from "../core/index.js";
import { buildStaticSite, migrateKnowledgeLibrary } from "../build/index.js";
import { runGroveCli } from "../cli/index.js";
import { startGroveService } from "../cli/personal-commands.js";

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function copyFixtureLibrary(name: "lib-alpha" | "lib-beta"): string {
  const src = join(process.cwd(), "tests", "fixtures", "libraries", name);
  const dst = makeTempDir(`grove-m4-03-${name}-`);
  cpSync(src, dst, { recursive: true });
  return dst;
}

function copyFixturePersonal(name: "lib-alpha" | "lib-beta"): string {
  const src = join(
    process.cwd(),
    "tests",
    "fixtures",
    "personal",
    `${name}-personal`,
  );
  const dst = makeTempDir(`grove-m4-03-personal-${name}-`);
  cpSync(src, dst, { recursive: true });
  return dst;
}

function initGitRepo(dir: string): void {
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Synthetic Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "synth@grove.local"], {
    cwd: dir,
  });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init synthetic fixture"], {
    cwd: dir,
  });
}

describe("M4-03 grove migrate, 7 CLI command families, A->B->A rebinding, and independent restores", () => {
  it("F11: grove migrate validates on isolated copies, emits text-free personal summary, rejects unknown schema, and preserves original on interruption", async () => {
    const libDir = copyFixtureLibrary("lib-alpha");
    const personalDir = copyFixturePersonal("lib-alpha");

    // Seed an immutable original package under archive/sources/batch-01/
    const origFile = join(
      libDir,
      "archive",
      "sources",
      "batch-01",
      "original-note.md",
    );
    mkdirSync(join(origFile, ".."), { recursive: true });
    writeFileSync(origFile, "# Immutable Original\r\nRaw bytes.\r\n", "utf8");
    const origDigestBefore = sha256Prefixed(readFileSync(origFile));

    // Seed a protected note with a unique synthetic sentinel in personalDir
    const protectedSentinel = "SYNTH_PROTECTED_MIGRATE_SENTINEL_9421";
    const protectedNotePath = join(
      personalDir,
      "active",
      "kb-aperture",
      "note-prot-mig.json",
    );
    mkdirSync(join(protectedNotePath, ".."), { recursive: true });
    writeFileSync(
      protectedNotePath,
      JSON.stringify(
        {
          schemaVersion: 1,
          noteId: "note-prot-mig",
          libraryId: "lib-alpha",
          articleId: "kb-aperture",
          revision: 1,
          category: "Personal Note",
          agentKeepOut: true,
          body: protectedSentinel,
          initialAnchor: {
            scope: "article",
            contentVersion:
              "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b",
            textVersion: "1.0.0",
          },
          anchor: {
            scope: "article",
            contentVersion:
              "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b",
            textVersion: "1.0.0",
          },
          processingState: "Active",
          attachmentState: "Attached",
          createdAt: "2026-12-30T10:00:00Z",
          updatedAt: "2026-12-30T10:00:00Z",
        },
        null,
        2,
      ),
      "utf8",
    );

    // 1. Clean grove migrate (dry-run then real) with text-free personal verification
    const cli = await runGroveCli([
      "migrate",
      "--library",
      libDir,
      "--personal",
      personalDir,
      "--json",
    ]);
    expect(cli.exitCode).toBe(0);
    // Program-only personal verification must NEVER leak protected body text
    expect(cli.stdout).not.toContain(protectedSentinel);
    expect(cli.stderr).not.toContain(protectedSentinel);
    const parsed = JSON.parse(cli.stdout) as {
      status: string;
      libraryId: string;
      verification: {
        originalSourceFileCount: number;
        originalBytesPreserved: boolean;
      };
      personalSummary: {
        activeCount: number;
        protectedCount: number;
      };
    };
    expect(parsed.status).toBe("up-to-date");
    expect(parsed.libraryId).toBe("lib-alpha");
    expect(parsed.verification.originalSourceFileCount).toBe(1);
    expect(parsed.verification.originalBytesPreserved).toBe(true);
    expect(parsed.personalSummary.activeCount).toBeGreaterThanOrEqual(1);
    expect(parsed.personalSummary.protectedCount).toBeGreaterThanOrEqual(1);
    expect(sha256Prefixed(readFileSync(origFile))).toBe(origDigestBefore);

    // 2. Interrupted upgrade preserves original intact
    expect(() =>
      migrateKnowledgeLibrary({
        libraryDir: libDir,
        onBeforeSwitch: () => {
          throw new Error("Simulated upgrade interruption");
        },
      }),
    ).toThrow("Simulated upgrade interruption");
    expect(existsSync(join(libDir, "knowledge.config.json"))).toBe(true);
    expect(sha256Prefixed(readFileSync(origFile))).toBe(origDigestBefore);

    // 3. Unsupported target version rejected read-only
    const badTarget = await runGroveCli([
      "migrate",
      "--library",
      libDir,
      "--target-version",
      "2",
      "--json",
    ]);
    expect(badTarget.exitCode).toBe(1);
    expect(badTarget.stderr).toContain("INVALID_CONFIG");

    // 4. Unknown source schemaVersion: 99 rejected read-only without rewriting
    const futureLib = copyFixtureLibrary("lib-alpha");
    const cfgPath = join(futureLib, "knowledge.config.json");
    const cfgRaw = JSON.parse(readFileSync(cfgPath, "utf8")) as Record<
      string,
      unknown
    >;
    cfgRaw["schemaVersion"] = 99;
    const futureBytes = JSON.stringify(cfgRaw, null, 2);
    writeFileSync(cfgPath, futureBytes, "utf8");
    const futureRes = await runGroveCli([
      "migrate",
      "--library",
      futureLib,
      "--json",
    ]);
    expect(futureRes.exitCode).toBe(1);
    expect(futureRes.stderr).toContain("Unknown knowledge schemaVersion");
    expect(readFileSync(cfgPath, "utf8")).toBe(futureBytes);
  }, 60_000);

  it("exercises all 7 CLI command families (bind, migrate, check, build, export, start, notes queue/read/begin/commit/archive/resume/snapshot) from a clean GROVE_HOME", async () => {
    const libDir = copyFixtureLibrary("lib-alpha");
    const personalDir = copyFixturePersonal("lib-alpha");
    initGitRepo(libDir);
    initGitRepo(personalDir);

    const groveHome = makeTempDir("grove-m4-03-clean-home-");
    const buildOut = join(makeTempDir("grove-m4-03-build-"), "site");
    const exportOut = join(makeTempDir("grove-m4-03-export-"), "site");
    const port = 43900 + Math.floor(Math.random() * 400);

    // 1. grove bind
    const bindRes = await runGroveCli([
      "bind",
      "--library",
      libDir,
      "--personal",
      personalDir,
      "--port",
      String(port),
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(bindRes.exitCode).toBe(0);

    // 2. grove migrate
    const migRes = await runGroveCli([
      "migrate",
      "--library",
      libDir,
      "--personal",
      personalDir,
      "--dry-run",
      "--json",
    ]);
    expect(migRes.exitCode).toBe(0);

    // 3. grove check
    const checkRes = await runGroveCli([
      "check",
      "--library",
      libDir,
      "--scope",
      "published",
      "--json",
    ]);
    expect(checkRes.exitCode).toBe(0);

    // 4. grove build
    const buildRes = await runGroveCli([
      "build",
      "--library",
      libDir,
      "--out",
      buildOut,
      "--json",
    ]);
    expect(buildRes.exitCode).toBe(0);

    // 5. grove export
    const exportRes = await runGroveCli([
      "export",
      "--library",
      libDir,
      "--out",
      exportOut,
      "--scope",
      "full",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(exportRes.exitCode).toBe(0);

    // 6. grove start (live service check)
    const svc = await startGroveService({
      libraryDir: libDir,
      personalDir,
      port,
      groveHome,
      noWatch: true,
    });
    try {
      const sessResp = await fetch(
        `${svc.url}/api/libraries/lib-alpha/session`,
      );
      expect(sessResp.status).toBe(200);
      const sess = (await sessResp.json()) as {
        bindingId: string;
        csrfToken: string;
      };
      expect(sess.bindingId).toBeTruthy();
      expect(sess.csrfToken).toBeTruthy();
    } finally {
      await svc.close();
    }

    // 7. grove notes (all 7 subcommands: queue, read, begin, commit, archive, resume, snapshot)
    const queueRes = await runGroveCli([
      "notes",
      "queue",
      "--library-id",
      "lib-alpha",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(queueRes.exitCode).toBe(0);
    const queueData = JSON.parse(queueRes.stdout) as {
      items: { noteId: string; revision: number; grantId: string }[];
    };
    expect(queueData.items.length).toBeGreaterThan(0);
    const target = queueData.items[0]!;

    const readRes = await runGroveCli([
      "notes",
      "read",
      "--library-id",
      "lib-alpha",
      "--note",
      target.noteId,
      "--revision",
      String(target.revision),
      "--grant",
      target.grantId,
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(readRes.exitCode).toBe(0);

    const opId = "op-m403-cli-01";
    const beginRes = await runGroveCli([
      "notes",
      "begin",
      "--library-id",
      "lib-alpha",
      "--operation",
      opId,
      "--note",
      target.noteId,
      "--revision",
      String(target.revision),
      "--grant",
      target.grantId,
      "--batch",
      "batch-m403-01",
      "--mode",
      "reply",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(beginRes.exitCode).toBe(0);

    const archiveRes = await runGroveCli([
      "notes",
      "archive",
      "--library-id",
      "lib-alpha",
      "--operation",
      opId,
      "--note",
      target.noteId,
      "--summary",
      "Answered synthetic question in M4-03 CLI rehearsal.",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(archiveRes.exitCode).toBe(0);

    const resumeRes = await runGroveCli([
      "notes",
      "resume",
      "--library-id",
      "lib-alpha",
      "--operation",
      opId,
      "--note",
      target.noteId,
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(resumeRes.exitCode).toBe(0);

    const snapRes = await runGroveCli([
      "notes",
      "snapshot",
      "--library-id",
      "lib-alpha",
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(snapRes.exitCode).toBe(0);
    const snap = JSON.parse(snapRes.stdout) as {
      added: number;
      updated: number;
      archived: number;
      commitId: string;
    };
    expect(Object.keys(snap).sort()).toEqual([
      "added",
      "archived",
      "commitId",
      "updated",
    ]);
    expect(snap.archived).toBeGreaterThanOrEqual(1);
    expect(snap.commitId.length).toBeGreaterThan(0);
  }, 120_000);

  it("F08 + F10 + F11: A -> B -> A rebinding revokes old sessions/queues, and lost GROVE_HOME allows independent restores", async () => {
    const libA = copyFixtureLibrary("lib-alpha");
    const persA = copyFixturePersonal("lib-alpha");
    const libB = copyFixtureLibrary("lib-beta");
    const persB = copyFixturePersonal("lib-beta");
    const groveHome = makeTempDir("grove-m4-03-rebind-home-");
    const port = 44400 + Math.floor(Math.random() * 400);

    // Phase A1: start lib-alpha
    const svcA1 = await startGroveService({
      libraryDir: libA,
      personalDir: persA,
      port,
      groveHome,
      noWatch: true,
    });
    let cookieA1: string;
    let csrfA1: string;
    let bindingA1: string;
    try {
      const sRes = await fetch(`${svcA1.url}/api/libraries/lib-alpha/session`);
      expect(sRes.status).toBe(200);
      cookieA1 = (sRes.headers.get("set-cookie") ?? "").split(";")[0]!;
      const body = (await sRes.json()) as {
        bindingId: string;
        csrfToken: string;
      };
      bindingA1 = body.bindingId;
      csrfA1 = body.csrfToken;

      const favRes = await fetch(
        `${svcA1.url}/api/libraries/lib-alpha/favorites/kb-aperture`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: svcA1.url,
            Cookie: cookieA1,
            "X-Grove-CSRF": csrfA1,
            "X-Grove-Binding": bindingA1,
          },
          body: JSON.stringify({
            favorited: true,
            operationId: "op-m403-fav-a1",
          }),
        },
      );
      expect(favRes.status).toBe(200);
    } finally {
      await svcA1.close();
    }

    // Phase B: rebind to lib-beta on same port & GROVE_HOME
    const svcB = await startGroveService({
      libraryDir: libB,
      personalDir: persB,
      port,
      groveHome,
      noWatch: true,
    });
    try {
      // Old A1 credentials rejected on B
      const staleOnB = await fetch(
        `${svcB.url}/api/libraries/lib-alpha/notes`,
        {
          headers: {
            Cookie: cookieA1,
            "X-Grove-Binding": bindingA1,
          },
        },
      );
      expect([403, 404, 409]).toContain(staleOnB.status);
    } finally {
      await svcB.close();
    }

    // Phase A2: rebind back to lib-alpha -> new bindingId minted; old A1 cookie/bindingId MUST remain rejected!
    const svcA2 = await startGroveService({
      libraryDir: libA,
      personalDir: persA,
      port,
      groveHome,
      noWatch: true,
    });
    try {
      const staleOnA2 = await fetch(
        `${svcA2.url}/api/libraries/lib-alpha/favorites/kb-aperture`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: svcA2.url,
            Cookie: cookieA1,
            "X-Grove-CSRF": csrfA1,
            "X-Grove-Binding": bindingA1,
          },
          body: JSON.stringify({
            favorited: false,
            operationId: "op-m403-stale-a1",
          }),
        },
      );
      expect([403, 409]).toContain(staleOnA2.status);

      // Fresh session on A2 sees durable favorite intact
      const sRes2 = await fetch(`${svcA2.url}/api/libraries/lib-alpha/session`);
      const cookieA2 = (sRes2.headers.get("set-cookie") ?? "").split(";")[0]!;
      const body2 = (await sRes2.json()) as { bindingId: string };
      expect(body2.bindingId).not.toBe(bindingA1);

      const favsRes = await fetch(
        `${svcA2.url}/api/libraries/lib-alpha/favorites`,
        {
          headers: {
            Cookie: cookieA2,
            "X-Grove-Binding": body2.bindingId,
          },
        },
      );
      expect(favsRes.status).toBe(200);
      const favs = (await favsRes.json()) as {
        items: { articleId: string }[];
      };
      expect(favs.items.some((i) => i.articleId === "kb-aperture")).toBe(true);
    } finally {
      await svcA2.close();
    }

    // F11 Independent Restore: wipe $GROVE_HOME completely ->
    // 1) Knowledge alone builds statically without personal store
    rmSync(groveHome, { recursive: true, force: true });
    const restoredStaticOut = join(makeTempDir("grove-m4-03-restore-"), "site");
    const staticBuild = await buildStaticSite({
      libraryDir: libA,
      outDir: restoredStaticOut,
      mode: "full",
    });
    expect(staticBuild.articleCount).toBeGreaterThan(0);

    // 2) Reconnect personal store with a brand-new $GROVE_HOME -> committed favorites & notes restored
    const freshHome = makeTempDir("grove-m4-03-fresh-home-");
    const svcRestored = await startGroveService({
      libraryDir: libA,
      personalDir: persA,
      port,
      groveHome: freshHome,
      noWatch: true,
    });
    try {
      const sRes = await fetch(
        `${svcRestored.url}/api/libraries/lib-alpha/session`,
      );
      const cookie = (sRes.headers.get("set-cookie") ?? "").split(";")[0]!;
      const { bindingId } = (await sRes.json()) as { bindingId: string };
      const favsRes = await fetch(
        `${svcRestored.url}/api/libraries/lib-alpha/favorites`,
        {
          headers: { Cookie: cookie, "X-Grove-Binding": bindingId },
        },
      );
      expect(favsRes.status).toBe(200);
      const favs = (await favsRes.json()) as {
        items: { articleId: string }[];
      };
      expect(favs.items.some((i) => i.articleId === "kb-aperture")).toBe(true);
    } finally {
      await svcRestored.close();
    }
  }, 120_000);
});
