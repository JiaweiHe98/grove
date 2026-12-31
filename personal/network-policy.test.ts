import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { GROVE_ERROR_CODES, isGroveError } from "../core/index.js";
import {
  bindLibrary,
  createPersonalNetworkPolicy,
  createPersonalServer,
} from "./index.js";

const FIXTURE_ALPHA_LIB = resolve("tests/fixtures/libraries/lib-alpha");
const FIXTURE_ALPHA_PERSONAL = resolve(
  "tests/fixtures/personal/lib-alpha-personal",
);

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("PersonalNetworkPolicy", () => {
  test("defaults to strict 127.0.0.1 loopback-only policy", () => {
    const policy = createPersonalNetworkPolicy();
    expect(policy.listenHost).toBe("127.0.0.1");
    expect(policy.isLoopbackOnly).toBe(true);
    expect(policy.isPeerAllowed("127.0.0.1")).toBe(true);
    expect(policy.isPeerAllowed("::1")).toBe(true);
    expect(policy.isPeerAllowed("::ffff:127.0.0.1")).toBe(true);
    expect(policy.isPeerAllowed("192.168.1.10")).toBe(false);
    expect(policy.isPeerAllowed("100.64.0.12")).toBe(false);
    expect(policy.isPeerAllowed("203.0.113.5")).toBe(false);

    expect(policy.isHostAllowed("127.0.0.1:4321", 4321)).toBe(true);
    expect(policy.isHostAllowed("localhost:4321", 4321)).toBe(true);
    expect(policy.isHostAllowed("192.168.1.10:4321", 4321)).toBe(false);
    expect(policy.isHostAllowed("evil.example:4321", 4321)).toBe(false);
  });

  test("non-loopback bind without explicit CIDRs allows private/Tailscale/VPN and blocks public internet", () => {
    const policy = createPersonalNetworkPolicy({ host: "0.0.0.0" });
    expect(policy.listenHost).toBe("0.0.0.0");
    expect(policy.isLoopbackOnly).toBe(false);

    expect(policy.isPeerAllowed("127.0.0.1")).toBe(true);
    expect(policy.isPeerAllowed("10.0.0.5")).toBe(true);
    expect(policy.isPeerAllowed("172.17.0.1")).toBe(true);
    expect(policy.isPeerAllowed("192.168.1.42")).toBe(true);
    expect(policy.isPeerAllowed("100.64.12.34")).toBe(true);
    expect(policy.isPeerAllowed("::ffff:100.100.1.2")).toBe(true);
    expect(policy.isPeerAllowed("fd7a:115c:a1e0::1")).toBe(true);

    // Public internet peers stay blocked by default.
    expect(policy.isPeerAllowed("203.0.113.10")).toBe(false);
    expect(policy.isPeerAllowed("8.8.8.8")).toBe(false);
    expect(policy.isPeerAllowed("2001:db8::1")).toBe(false);
    expect(policy.isPeerAllowed(undefined)).toBe(false);
  });

  test("explicit allowedCidrs restricts strictly to loopback + configured subnets and allowedOrigins", () => {
    const policy = createPersonalNetworkPolicy({
      host: "0.0.0.0",
      allowedCidrs: ["100.64.0.0/10"],
      allowedOrigins: ["https://grove.tailnet.ts.net"],
    });

    expect(policy.isPeerAllowed("127.0.0.1")).toBe(true);
    expect(policy.isPeerAllowed("100.64.0.12")).toBe(true);
    expect(policy.isPeerAllowed("::ffff:100.127.255.1")).toBe(true);
    // LAN outside Tailscale CIDR is blocked when explicit CIDR is set.
    expect(policy.isPeerAllowed("192.168.1.20")).toBe(false);
    expect(policy.isPeerAllowed("203.0.113.9")).toBe(false);

    // Direct Tailscale IP literal and configured MagicDNS origin are allowed.
    expect(policy.isHostAllowed("100.64.0.12:4321", 4321)).toBe(true);
    expect(policy.isOriginAllowed("http://100.64.0.12:4321", 4321)).toBe(true);
    expect(policy.isHostAllowed("grove.tailnet.ts.net", 4321)).toBe(true);
    expect(policy.isOriginAllowed("https://grove.tailnet.ts.net", 4321)).toBe(
      true,
    );

    // DNS rebinding hostnames and out-of-CIDR IPs remain blocked.
    expect(policy.isHostAllowed("evil.example:4321", 4321)).toBe(false);
    expect(policy.isHostAllowed("192.168.1.20:4321", 4321)).toBe(false);
    expect(policy.isOriginAllowed("http://192.168.1.20:4321", 4321)).toBe(
      false,
    );
  });

  test("rejects malformed host, CIDR, and origin inputs", () => {
    expect(() =>
      createPersonalNetworkPolicy({ host: "not-a-valid-host" }),
    ).toThrowError(
      expect.objectContaining({ code: GROVE_ERROR_CODES.INVALID_BINDING }),
    );
    expect(() =>
      createPersonalNetworkPolicy({ allowedCidrs: ["100.64.0.0/33"] }),
    ).toThrowError(
      expect.objectContaining({ code: GROVE_ERROR_CODES.INVALID_BINDING }),
    );
    expect(() =>
      createPersonalNetworkPolicy({
        allowedOrigins: ["https://grove.tailnet.ts.net/extra-path"],
      }),
    ).toThrowError(
      expect.objectContaining({ code: GROVE_ERROR_CODES.INVALID_BINDING }),
    );
    try {
      createPersonalNetworkPolicy({ allowedCidrs: ["bad-cidr"] });
      expect.unreachable();
    } catch (err) {
      expect(isGroveError(err)).toBe(true);
    }
  });

  test("PersonalServer enforces CIDR allowlist on socket peer IP and ignores X-Forwarded-For spoofing", async () => {
    const root = makeTempDir("grove-cidr-srv-");
    const groveHome = join(root, "home");
    const libAlpha = join(root, "lib-alpha");
    const persAlpha = join(root, "pers-alpha");
    cpSync(FIXTURE_ALPHA_LIB, libAlpha, { recursive: true });
    cpSync(FIXTURE_ALPHA_PERSONAL, persAlpha, { recursive: true });

    const binding = await bindLibrary({
      libraryDir: libAlpha,
      personalDir: persAlpha,
      port: 4321,
      groveHome,
    });
    const server = createPersonalServer({
      binding,
      buildId: "build-cidr-1",
      scopeId: "scope-full",
      groveHome,
      host: "0.0.0.0",
      allowedCidrs: ["100.64.0.0/10"],
      allowedOrigins: ["https://grove.tailnet.ts.net"],
    });

    try {
      // Allowed Tailscale peer with Tailscale IP Host -> 200
      const okIp = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        remoteAddress: "100.64.0.12",
        headers: { host: "100.64.0.12:4321" },
      });
      expect(okIp.statusCode).toBe(200);

      // Allowed Tailscale peer with configured MagicDNS Host -> 200
      const okOrigin = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        remoteAddress: "::ffff:100.88.1.5",
        headers: { host: "grove.tailnet.ts.net" },
      });
      expect(okOrigin.statusCode).toBe(200);

      // Disallowed LAN peer outside Tailscale CIDR -> 403
      const blockedLan = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        remoteAddress: "192.168.1.50",
        headers: { host: "127.0.0.1:4321" },
      });
      expect(blockedLan.statusCode).toBe(403);
      expect(blockedLan.json().error.code).toBe(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
      );

      // Public internet peer attempting X-Forwarded-For spoofing -> 403
      const spoofedPublic = await server.app.inject({
        method: "GET",
        url: "/api/libraries/lib-alpha/session",
        remoteAddress: "203.0.113.9",
        headers: {
          host: "127.0.0.1:4321",
          "x-forwarded-for": "127.0.0.1",
        },
      });
      expect(spoofedPublic.statusCode).toBe(403);
      expect(spoofedPublic.json().error.code).toBe(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
      );
    } finally {
      await server.close();
    }
  });
});
