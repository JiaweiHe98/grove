import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { GROVE_ERROR_CODES, isGroveError } from "../core/index.js";
import { runBindCommand, runStartCommand } from "../cli/personal-commands.js";
import {
  bindLibrary,
  createPersonalServer,
  getBindingsPath,
  loadBindingsRegistry,
  sanitizePublicMessage,
  type PersonalServer,
} from "../personal/index.js";
import { validateGroveHomeBindings } from "./schemas/validators.js";

const FIXTURE_ALPHA_LIB = join(
  process.cwd(),
  "tests/fixtures/libraries/lib-alpha",
);
const FIXTURE_BETA_LIB = join(
  process.cwd(),
  "tests/fixtures/libraries/lib-beta",
);
const FIXTURE_ALPHA_PERSONAL = join(
  process.cwd(),
  "tests/fixtures/personal/lib-alpha-personal",
);
const FIXTURE_BETA_PERSONAL = join(
  process.cwd(),
  "tests/fixtures/personal/lib-beta-personal",
);

const tempRoots: string[] = [];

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

function extractSessionCookie(setCookieHeader: string | string[] | undefined): {
  raw: string;
  pair: string;
} {
  const raw = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]!
    : setCookieHeader!;
  const pair = raw.split(";")[0]!.trim();
  return { raw, pair };
}

function parseSseEvents(
  rawText: string,
): Array<{ event: string; data: unknown }> {
  const events: Array<{ event: string; data: unknown }> = [];
  const blocks = rawText.split("\n\n");
  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    let dataLine = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLine += line.slice("data:".length).trim();
      }
    }
    if (dataLine) {
      events.push({ event: eventName, data: JSON.parse(dataLine) as unknown });
    }
  }
  return events;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M3-01 binding validation and loopback personal service", () => {
  test("validates static and personal bindings and persists schema-compliant registry", async () => {
    const root = makeTempDir("grove-m3-01-bind-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persAlpha = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-alpha"),
    );

    const staticBinding = await bindLibrary({
      libraryDir: libAlpha,
      port: 4411,
      groveHome,
    });
    expect(staticBinding.libraryId).toBe("lib-alpha");
    expect(staticBinding.mode).toBe("static");
    expect(staticBinding.personalRoot).toBeUndefined();
    expect(staticBinding.bindingId).toMatch(/^bind-/);

    const personalBinding = await bindLibrary({
      libraryDir: libAlpha,
      personalDir: persAlpha,
      port: 4412,
      groveHome,
    });
    expect(personalBinding.mode).toBe("personal");
    expect(personalBinding.bindingId).not.toBe(staticBinding.bindingId);

    const registry = loadBindingsRegistry(groveHome);
    const validation = validateGroveHomeBindings(registry);
    expect(validation).toEqual({ ok: true });
  });

  test("rejects unknown format and mismatched personal library read-only without resetting data", async () => {
    const root = makeTempDir("grove-m3-01-invalid-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persBeta = copyFixture(
      FIXTURE_BETA_PERSONAL,
      join(root, "pers-beta"),
    );

    // Unknown knowledge.config.json schemaVersion
    const cfgPath = join(libAlpha, "knowledge.config.json");
    const badLib = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-unknown"));
    const badCfgPath = join(badLib, "knowledge.config.json");
    const originalCfg = JSON.parse(readFileSync(cfgPath, "utf8")) as Record<
      string,
      unknown
    >;
    const badCfgRaw = JSON.stringify(
      { ...originalCfg, schemaVersion: 99 },
      null,
      2,
    );
    writeFileSync(badCfgPath, badCfgRaw);

    await expect(
      bindLibrary({ libraryDir: badLib, groveHome, port: 4413 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isGroveError(err) && err.code === GROVE_ERROR_CODES.INVALID_BINDING,
    );
    expect(readFileSync(badCfgPath, "utf8")).toBe(badCfgRaw);
    expect(existsSync(getBindingsPath(groveHome))).toBe(false);

    // Mismatched personal library (lib-alpha + lib-beta-personal)
    const favBetaPath = join(persBeta, "favorites.json");
    const favBetaBefore = readFileSync(favBetaPath, "utf8");
    await expect(
      bindLibrary({
        libraryDir: libAlpha,
        personalDir: persBeta,
        groveHome,
        port: 4414,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isGroveError(err) && err.code === GROVE_ERROR_CODES.INVALID_BINDING,
    );
    expect(readFileSync(favBetaPath, "utf8")).toBe(favBetaBefore);
    expect(existsSync(getBindingsPath(groveHome))).toBe(false);

    // Unknown schemaVersion in personal favorites.json
    const persUnknown = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-unknown"),
    );
    const favUnknownPath = join(persUnknown, "favorites.json");
    const favUnknownRaw = JSON.stringify({
      schemaVersion: 2,
      libraryId: "lib-alpha",
      revision: 1,
      items: [],
    });
    writeFileSync(favUnknownPath, favUnknownRaw);
    await expect(
      bindLibrary({
        libraryDir: libAlpha,
        personalDir: persUnknown,
        groveHome,
        port: 4415,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isGroveError(err) && err.code === GROVE_ERROR_CODES.INVALID_BINDING,
    );
    expect(readFileSync(favUnknownPath, "utf8")).toBe(favUnknownRaw);

    // Nested personalDir inside libraryDir must fail
    const nestedPersonal = join(libAlpha, "nested-personal");
    mkdirSync(nestedPersonal);
    await expect(
      bindLibrary({
        libraryDir: libAlpha,
        personalDir: nestedPersonal,
        groveHome,
        port: 4416,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isGroveError(err) && err.code === GROVE_ERROR_CODES.INVALID_BINDING,
    );
  });

  test("fails with PORT_IN_USE instead of drifting when fixed loopback port is occupied", async () => {
    const root = makeTempDir("grove-m3-01-port-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));

    const occupied = createNetServer();
    await new Promise<void>((resolve) =>
      occupied.listen(0, "127.0.0.1", resolve),
    );
    const port = (occupied.address() as AddressInfo).port;

    try {
      const binding = await bindLibrary({
        libraryDir: libAlpha,
        port,
        groveHome,
      });
      const server = createPersonalServer({
        binding,
        buildId: "build-test-1",
        scopeId: "scope-full",
        groveHome,
      });
      await expect(server.listen()).rejects.toSatisfy(
        (err: unknown) =>
          isGroveError(err) && err.code === GROVE_ERROR_CODES.PORT_IN_USE,
      );
      await server.close();
    } finally {
      await new Promise<void>((resolve) => occupied.close(() => resolve()));
    }
  });

  test("enforces Host, Origin, Sec-Fetch-Site, Cookie, CSRF, bindingId, libraryId, and zero private leakage", async () => {
    const root = makeTempDir("grove-m3-01-sec-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persAlpha = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-alpha"),
    );
    const port = await allocateFreePort();
    const binding = await bindLibrary({
      libraryDir: libAlpha,
      personalDir: persAlpha,
      port,
      groveHome,
    });
    const server = createPersonalServer({
      binding,
      buildId: "build-sec-1",
      scopeId: "scope-full",
      groveHome,
    });

    const host = `127.0.0.1:${port}`;
    const origin = `http://${host}`;

    try {
      const sessionRes = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        headers: { host },
      });
      expect(sessionRes.statusCode).toBe(200);
      const cookie = extractSessionCookie(sessionRes.headers["set-cookie"]);
      expect(cookie.raw).toContain("HttpOnly");
      expect(cookie.raw).toContain("SameSite=Strict");
      expect(cookie.raw).toContain("Path=/");
      const session = sessionRes.json<{
        bindingId: string;
        libraryId: string;
        buildId: string;
        scopeId: string;
        csrfToken: string;
      }>();
      expect(session.bindingId).toBe(binding.bindingId);
      expect(session.libraryId).toBe("lib-alpha");
      expect(session.buildId).toBe("build-sec-1");
      expect(session.csrfToken).toMatch(/^[0-9a-f]{64}$/);
      // Session payload must never include private note bodies.
      expect(sessionRes.body).not.toContain("slit height");

      // Bad Host (wrong hostname & wrong port)
      for (const badHost of [
        "evil.example:" + String(port),
        `127.0.0.1:${port + 1}`,
        "127.0.0.1",
      ]) {
        const res = await server.app.inject({
          method: "GET",
          url: "/api/libraries/lib-alpha/session",
          headers: { host: badHost },
        });
        expect(res.statusCode).toBe(403);
        expect(res.json().error.code).toBe(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        );
      }

      // Cross-origin Origin on read & write
      const badOriginRead = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes",
        headers: { host, origin: "http://evil.example", cookie: cookie.pair },
      });
      expect(badOriginRead.statusCode).toBe(403);

      // Sec-Fetch-Site: cross-site
      const crossSiteRead = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes",
        headers: { host, "sec-fetch-site": "cross-site", cookie: cookie.pair },
      });
      expect(crossSiteRead.statusCode).toBe(403);

      // Missing & forged cookie on read and session
      const missingCookie = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes",
        headers: { host },
      });
      expect(missingCookie.statusCode).toBe(403);

      const forgedCookie = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        headers: { host, cookie: "grove_session=forged" },
      });
      expect(forgedCookie.statusCode).toBe(403);

      // Wrong libraryId
      const wrongLib = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-beta/notes",
        headers: { host, cookie: cookie.pair },
      });
      expect(wrongLib.statusCode).toBe(409);
      expect(wrongLib.json().error.code).toBe(
        GROVE_ERROR_CODES.BINDING_REVOKED,
      );

      // Write missing Origin
      const writeNoOrigin = await server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-aperture",
        headers: {
          host,
          cookie: cookie.pair,
          "x-grove-csrf": session.csrfToken,
          "x-grove-binding": binding.bindingId,
        },
        payload: { favorited: true, operationId: "op-sec-1" },
      });
      expect(writeNoOrigin.statusCode).toBe(403);

      // Write bad CSRF
      const writeBadCsrf = await server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-aperture",
        headers: {
          host,
          origin,
          cookie: cookie.pair,
          "x-grove-csrf": "bad-csrf",
          "x-grove-binding": binding.bindingId,
        },
        payload: { favorited: true, operationId: "op-sec-2" },
      });
      expect(writeBadCsrf.statusCode).toBe(403);

      // Write missing X-Grove-Binding
      const writeNoBinding = await server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-aperture",
        headers: {
          host,
          origin,
          cookie: cookie.pair,
          "x-grove-csrf": session.csrfToken,
        },
        payload: { favorited: true, operationId: "op-sec-3" },
      });
      expect(writeNoBinding.statusCode).toBe(409);
      expect(writeNoBinding.json().error.code).toBe(
        GROVE_ERROR_CODES.BINDING_REVOKED,
      );

      // Zero private leakage on malformed JSON / invalid note errors
      const sentinel = "SUPER_SECRET_SENTINEL_XYZ_99";
      const badJsonRes = await server.app.inject({
        method: "POST",
        url: "/api/libraries/lib-alpha/notes",
        headers: {
          host,
          origin,
          cookie: cookie.pair,
          "x-grove-csrf": session.csrfToken,
          "x-grove-binding": binding.bindingId,
          "content-type": "application/json",
        },
        payload: `{"body":"${sentinel}", broken`,
      });
      expect(badJsonRes.statusCode).toBe(400);
      expect(badJsonRes.body).not.toContain(sentinel);
      expect(badJsonRes.body).not.toContain(root);
      expect(badJsonRes.body).not.toContain(session.csrfToken);
      expect(badJsonRes.body).not.toContain(cookie.pair);

      // Static mode binding blocks personal endpoints
      const staticBinding = await bindLibrary({
        libraryDir: libAlpha,
        port: await allocateFreePort(),
        groveHome,
      });
      const staticServer = createPersonalServer({
        binding: staticBinding,
        buildId: "build-static-1",
        scopeId: "scope-full",
        groveHome,
      });
      const staticHost = `127.0.0.1:${staticBinding.port}`;
      const staticSession = await staticServer.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        headers: { host: staticHost },
      });
      const staticCookie = extractSessionCookie(
        staticSession.headers["set-cookie"],
      );
      const blockedNotes = await staticServer.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes",
        headers: { host: staticHost, cookie: staticCookie.pair },
      });
      expect(blockedNotes.statusCode).toBe(403);
      await staticServer.close();
    } finally {
      await server.close();
    }
  });

  test("executes SSE lifecycle events and full A -> B -> A rebinding revocation", async () => {
    const root = makeTempDir("grove-m3-01-rebind-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persAlpha = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-alpha"),
    );
    const libBeta = copyFixture(FIXTURE_BETA_LIB, join(root, "lib-beta"));
    const persBeta = copyFixture(
      FIXTURE_BETA_PERSONAL,
      join(root, "pers-beta"),
    );
    const port = await allocateFreePort();

    const bindA1 = await bindLibrary({
      libraryDir: libAlpha,
      personalDir: persAlpha,
      port,
      groveHome,
    });
    const server: PersonalServer = createPersonalServer({
      binding: bindA1,
      buildId: "build-a1",
      scopeId: "scope-a",
      groveHome,
    });
    const { url } = await server.listen();
    const host = `127.0.0.1:${port}`;

    try {
      // Session A1
      const sessA1Res = await fetch(`${url}/api/libraries/lib-alpha/session`);
      expect(sessA1Res.status).toBe(200);
      const cookieA1 = extractSessionCookie(
        sessA1Res.headers.get("set-cookie") ?? undefined,
      );
      const sessA1 = (await sessA1Res.json()) as {
        bindingId: string;
        csrfToken: string;
      };

      // Open SSE stream on A1
      const abort = new AbortController();
      const sseRes = await fetch(`${url}/api/libraries/lib-alpha/events`, {
        headers: { cookie: cookieA1.pair },
        signal: abort.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      const readUntil = async (marker: string): Promise<void> => {
        while (!sseBuffer.includes(marker)) {
          const chunk = await reader.read();
          if (chunk.done) break;
          sseBuffer += decoder.decode(chunk.value, { stream: true });
        }
      };

      await readUntil("event: ready");
      server.updateBuildMeta({
        buildId: "build-a1-v2",
        scopeId: "scope-a",
        changedArticleIds: ["kb-aperture"],
      });
      await readUntil("event: build-ready");
      server.reportBuildError("BUILD_FAILED", "Synthetic preview error");
      await readUntil("event: build-error");

      // Rebind A1 -> B1
      const bindB1 = await bindLibrary({
        libraryDir: libBeta,
        personalDir: persBeta,
        port,
        groveHome,
      });
      server.rebind(bindB1, { buildId: "build-b1", scopeId: "scope-b" });

      // Wait for binding-revoked and stream closure
      await readUntil("event: binding-revoked");
      while (true) {
        const tail = await reader.read();
        if (tail.done) break;
        sseBuffer += decoder.decode(tail.value, { stream: true });
      }
      const events = parseSseEvents(sseBuffer);
      expect(events.map((e) => e.event)).toEqual([
        "ready",
        "build-ready",
        "build-error",
        "binding-revoked",
      ]);
      expect(events[1]!.data).toMatchObject({
        type: "build-ready",
        buildId: "build-a1-v2",
        changedArticleIds: ["kb-aperture"],
      });
      expect(events[2]!.data).toMatchObject({
        type: "build-error",
        code: "BUILD_FAILED",
      });

      // Rebind B1 -> A2 (same libraryId lib-alpha, brand-new bindingId)
      const bindA2 = await bindLibrary({
        libraryDir: libAlpha,
        personalDir: persAlpha,
        port,
        groveHome,
      });
      expect(bindA2.bindingId).not.toBe(bindA1.bindingId);
      server.rebind(bindA2, { buildId: "build-a2", scopeId: "scope-a" });

      // Old A1 cookie, CSRF, and bindingId MUST ALL be rejected with 409 BINDING_REVOKED
      const oldRead = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/notes",
        headers: { host, cookie: cookieA1.pair },
      });
      expect(oldRead.statusCode).toBe(409);
      expect(oldRead.json().error.code).toBe(GROVE_ERROR_CODES.BINDING_REVOKED);

      const oldBindingHeader = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        headers: { host, "x-grove-binding": bindA1.bindingId },
      });
      expect(oldBindingHeader.statusCode).toBe(409);
      expect(oldBindingHeader.json().error.code).toBe(
        GROVE_ERROR_CODES.BINDING_REVOKED,
      );

      // Fresh session on A2 succeeds with new credentials
      const sessA2Res = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        headers: { host },
      });
      expect(sessA2Res.statusCode).toBe(200);
      const cookieA2 = extractSessionCookie(sessA2Res.headers["set-cookie"]);
      const sessA2 = sessA2Res.json<{ bindingId: string; csrfToken: string }>();
      expect(sessA2.bindingId).toBe(bindA2.bindingId);
      expect(sessA2.csrfToken).not.toBe(sessA1.csrfToken);

      // Old A1 CSRF rejected with 409 even with A2 cookie and bindingId
      const oldCsrfWrite = await server.app.inject({
        method: "PUT",
        url: "/api/libraries/lib-alpha/favorites/kb-aperture",
        headers: {
          host,
          origin: url,
          cookie: cookieA2.pair,
          "x-grove-csrf": sessA1.csrfToken,
          "x-grove-binding": bindA2.bindingId,
        },
        payload: { favorited: true, operationId: "op-revoked-csrf" },
      });
      expect(oldCsrfWrite.statusCode).toBe(409);
      expect(oldCsrfWrite.json().error.code).toBe(
        GROVE_ERROR_CODES.BINDING_REVOKED,
      );

      abort.abort();
    } finally {
      await server.close();
    }
  });

  test("runBindCommand and runStartCommand (--no-watch) smoke test with temp GROVE_HOME", async () => {
    const root = makeTempDir("grove-m3-01-cli-");
    const groveHome = join(root, "home");
    const libAlpha = copyFixture(FIXTURE_ALPHA_LIB, join(root, "lib-alpha"));
    const persAlpha = copyFixture(
      FIXTURE_ALPHA_PERSONAL,
      join(root, "pers-alpha"),
    );
    const port = await allocateFreePort();

    const bindRes = await runBindCommand([
      "--library",
      libAlpha,
      "--personal",
      persAlpha,
      "--port",
      String(port),
      "--grove-home",
      groveHome,
      "--json",
    ]);
    expect(bindRes.exitCode).toBe(0);
    const bindJson = JSON.parse(bindRes.stdout) as {
      bindingId: string;
      libraryId: string;
      mode: string;
      port: number;
    };
    expect(bindJson.libraryId).toBe("lib-alpha");
    expect(bindJson.mode).toBe("personal");
    expect(bindJson.port).toBe(port);

    const startRes = await runStartCommand(
      [
        "--library",
        libAlpha,
        "--personal",
        persAlpha,
        "--port",
        String(port),
        "--grove-home",
        groveHome,
        "--no-watch",
        "--json",
      ],
      {
        async onReady(handle) {
          const htmlRes = await fetch(`${handle.url}/`);
          expect(htmlRes.status).toBe(200);
          expect(htmlRes.headers.get("set-cookie")).toContain("HttpOnly");
          expect(htmlRes.headers.get("set-cookie")).toContain(
            "SameSite=Strict",
          );

          const sessRes = await fetch(
            `${handle.url}/api/libraries/lib-alpha/session`,
          );
          expect(sessRes.status).toBe(200);
          const sess = (await sessRes.json()) as {
            bindingId: string;
            buildId: string;
          };
          expect(sess.bindingId).toBe(handle.binding.bindingId);
          expect(sess.buildId).toBe(handle.buildResult.buildId);
        },
      },
    );
    expect(startRes.exitCode).toBe(0);
    const startJson = JSON.parse(startRes.stdout) as {
      watching: boolean;
      libraryId: string;
      port: number;
    };
    expect(startJson.watching).toBe(false);
    expect(startJson.libraryId).toBe("lib-alpha");
    expect(startJson.port).toBe(port);
  }, 60000);

  test("sanitizePublicMessage redacts paths preceded by punctuation or UNC prefixes", () => {
    const redacted = "Request failed due to a local service error";
    expect(sanitizePublicMessage('ENOENT: "/home/user/secret/note.json"')).toBe(
      redacted,
    );
    expect(sanitizePublicMessage("Failed at path=/tmp/grove-test/file")).toBe(
      redacted,
    );
    expect(sanitizePublicMessage("Error (C:\\Users\\alice\\note.json)")).toBe(
      redacted,
    );
    expect(sanitizePublicMessage("UNC error \\\\server\\share\\file")).toBe(
      redacted,
    );
    expect(sanitizePublicMessage("Invalid note payload")).toBe(
      "Invalid note payload",
    );
  });
});
