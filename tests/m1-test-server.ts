import { existsSync, readFileSync, statSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { extname, join, resolve } from "node:path";

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

export interface StaticTestServer {
  readonly origin: string;
  readonly baseUrl: string;
  readonly port: number;
  readonly requests: readonly string[];
  close(): Promise<void>;
}

/**
 * Minimal loopback-only static HTTP server for M1 browser tests.
 * Strips an optional `basePath` prefix (e.g. `/docs/grove`) when mapping
 * request URLs to files under `outDir`.
 */
export async function startBuiltSiteServer(
  outDir: string,
  basePath = "",
): Promise<StaticTestServer> {
  const root = resolve(outDir);
  const cleanBase =
    basePath && basePath !== "/"
      ? `/${basePath.replace(/^\/+|\/+$/g, "")}`
      : "";
  const requests: string[] = [];

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    requests.push(rawUrl);
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    let pathname = decodeURIComponent(parsed.pathname);

    if (cleanBase) {
      if (pathname === cleanBase) {
        res.writeHead(302, { Location: `${cleanBase}/` });
        res.end();
        return;
      }
      if (!pathname.startsWith(`${cleanBase}/`)) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      pathname = pathname.slice(cleanBase.length) || "/";
    }

    const rel = pathname.replace(/^\/+/, "");
    let candidate = resolve(root, rel);
    if (!candidate.startsWith(root)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      candidate = join(candidate, "index.html");
    } else if (!existsSync(candidate) && existsSync(`${candidate}.html`)) {
      candidate = `${candidate}.html`;
    }

    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      const notFound = join(root, "404.html");
      if (existsSync(notFound)) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end(readFileSync(notFound));
        return;
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const contentType =
      MIME[extname(candidate).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "content-type": contentType,
      "cache-control": "no-store",
    });
    res.end(readFileSync(candidate));
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });

  const addr = server.address();
  if (addr === null || typeof addr === "string") {
    await new Promise<void>((r) => server.close(() => r()));
    throw new Error("Failed to bind static test server");
  }
  const origin = `http://127.0.0.1:${String(addr.port)}`;

  return {
    origin,
    baseUrl: `${origin}${cleanBase}/`,
    port: addr.port,
    requests,
    close: async () => {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      });
    },
  };
}
