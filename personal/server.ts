import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import {
  GROVE_ERROR_CODES,
  GroveError,
  isGroveError,
  type DeviceBindingRecord,
} from "../core/index.js";
import { DraftsService, RevisionConflictError } from "./drafts-service.js";
import { FavoritesService } from "./favorites-service.js";
import type { AtomicWriteHooks } from "./fs-atomic.js";
import {
  composePersonalNotesPageHtml,
  enhanceHtmlForPersonalMode,
  resolveNotesRouteView,
  type PersonalReaderAssets,
} from "./html-compose.js";
import { isSubPathOrSame, resolveGroveHome } from "./home.js";
import {
  createPersonalNetworkPolicy,
  type PersonalNetworkPolicy,
} from "./network-policy.js";
import { NotesService } from "./notes-service.js";
import { ReadingService } from "./reading-service.js";
import {
  createNoteRequestSchema,
  entityIdSchema,
  listNotesQuerySchema,
  patchNoteRequestSchema,
  protectionUpdateRequestSchema,
  putDraftRequestSchema,
  putFavoriteRequestSchema,
  putReadingRequestSchema,
  withdrawOrRestoreRequestSchema,
} from "./schemas.js";
import { SseHub } from "./sse.js";

const SESSION_COOKIE_NAME = "grove_session";

const MIME_TYPES: Readonly<Record<string, string>> = {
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
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
  ".pagefind": "application/octet-stream",
};

export interface PersonalServerOptions {
  readonly binding: DeviceBindingRecord;
  readonly buildId: string;
  readonly scopeId: string;
  readonly groveHome?: string;
  readonly staticDir?: string;
  readonly personalAssets?: PersonalReaderAssets;
  readonly host?: string;
  readonly allowedCidrs?: readonly string[];
  readonly allowedOrigins?: readonly string[];
  readonly hooks?: AtomicWriteHooks;
  readonly now?: () => number;
  readonly generateId?: () => string;
}

export interface SessionInfoResponse {
  readonly bindingId: string;
  readonly libraryId: string;
  readonly buildId: string;
  readonly scopeId: string;
  readonly csrfToken: string;
}

export interface RebindMeta {
  readonly buildId?: string;
  readonly scopeId?: string;
  readonly staticDir?: string;
  readonly personalAssets?: PersonalReaderAssets | undefined;
}

export interface PersonalServer {
  readonly app: FastifyInstance;
  readonly sseHub: SseHub;
  readonly networkPolicy: PersonalNetworkPolicy;
  listen(): Promise<{
    readonly url: string;
    readonly host: string;
    readonly port: number;
  }>;
  close(): Promise<void>;
  rebind(nextBinding: DeviceBindingRecord, meta?: RebindMeta): void;
  updateBuildMeta(meta: {
    readonly buildId: string;
    readonly scopeId: string;
    readonly changedArticleIds?: readonly string[];
    readonly staticDir?: string;
  }): void;
  reportBuildError(code: string, message: string): void;
  getActiveBinding(): DeviceBindingRecord;
  getSessionInfo(): SessionInfoResponse;
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function readCookieValue(
  cookieHeader: string | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return undefined;
}

function readSingleHeader(
  headers: FastifyRequest["headers"],
  name: string,
): string | undefined {
  const raw = headers[name];
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return raw[0];
  return undefined;
}

function formatSessionCookie(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`;
}

function normalizeServerBasePath(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function readStaticBasePath(dir: string | undefined): string {
  if (!dir || !existsSync(dir)) return "";
  const candidates = [
    join(dir, ".grove-build-marker.json"),
    join(dir, "_grove", "manifest.json"),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as {
        basePath?: unknown;
      };
      if (typeof parsed.basePath === "string") {
        return normalizeServerBasePath(parsed.basePath);
      }
    } catch {
      // Ignore unreadable metadata and try next candidate.
    }
  }
  return "";
}

function statusCodeForError(err: GroveError): number {
  switch (err.code) {
    case GROVE_ERROR_CODES.INVALID_NOTE:
    case GROVE_ERROR_CODES.INVALID_ANCHOR:
    case GROVE_ERROR_CODES.INVALID_COORDINATE:
    case GROVE_ERROR_CODES.INDIVISIBLE_BLOCK_OFFSET:
    case GROVE_ERROR_CODES.SURROGATE_SPLIT:
    case GROVE_ERROR_CODES.INVALID_HIGHLIGHT_COLOR:
    case GROVE_ERROR_CODES.UNSUPPORTED_TEXT_VERSION:
    case GROVE_ERROR_CODES.INVALID_ENTITY_ID:
    case GROVE_ERROR_CODES.INVALID_PATH:
    case GROVE_ERROR_CODES.PATH_ESCAPE:
      return 400;
    case GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN:
      return 403;
    case GROVE_ERROR_CODES.NOT_FOUND:
      return 404;
    case GROVE_ERROR_CODES.BINDING_REVOKED:
    case GROVE_ERROR_CODES.REVISION_CONFLICT:
    case GROVE_ERROR_CODES.OPERATION_CONFLICT:
    case GROVE_ERROR_CODES.INVALID_BINDING:
      return 409;
    case GROVE_ERROR_CODES.LOCK_TIMEOUT:
      return 503;
    default:
      return 500;
  }
}

export function sanitizePublicMessage(message: string): string {
  // Never echo absolute POSIX, Windows drive, or UNC paths in HTTP error responses.
  if (
    /(?:^|[\s"'`(=:,;[\]{}])\/[a-zA-Z0-9._-]+\//.test(message) ||
    /[A-Za-z]:\\/.test(message) ||
    /\\\\[a-zA-Z0-9._-]+\\/.test(message)
  ) {
    return "Request failed due to a local service error";
  }
  return message;
}

function parseBodyOrThrow<T>(
  schema: {
    safeParse(v: unknown): { success: true; data: T } | { success: false };
  },
  raw: unknown,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_NOTE,
      "Invalid request payload",
    );
  }
  return parsed.data;
}

function parseEntityParam(value: unknown, field: string): string {
  const parsed = entityIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_ENTITY_ID,
      `Invalid ${field} parameter`,
      { field },
    );
  }
  return parsed.data;
}

function resolveStaticFile(
  staticRoot: string,
  urlPath: string,
):
  | { readonly filePath: string; readonly isHtml: boolean }
  | "escape"
  | "not-found" {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return "escape";
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    return "escape";
  }
  const normalizedRel = decoded.replace(/^\/+/, "");
  const realRoot = realpathSync(resolve(staticRoot));
  const candidate = resolve(realRoot, normalizedRel);
  if (!isSubPathOrSame(realRoot, candidate)) {
    return "escape";
  }

  const tryFile = (p: string): string | undefined => {
    if (!existsSync(p)) return undefined;
    const real = realpathSync(p);
    if (!isSubPathOrSame(realRoot, real)) return undefined;
    const st = statSync(real);
    if (st.isFile()) return real;
    return undefined;
  };

  if (decoded.endsWith("/") || normalizedRel === "") {
    const idx = tryFile(join(candidate, "index.html"));
    if (idx !== undefined) return { filePath: idx, isHtml: true };
    return "not-found";
  }

  const direct = tryFile(candidate);
  if (direct !== undefined) {
    return {
      filePath: direct,
      isHtml: extname(direct).toLowerCase() === ".html",
    };
  }

  const dirIndex = tryFile(join(candidate, "index.html"));
  if (dirIndex !== undefined) {
    return { filePath: dirIndex, isHtml: true };
  }

  return "not-found";
}

function buildLibraryServices(input: {
  binding: DeviceBindingRecord;
  groveHome: string;
  scopeId: string;
  hooks?: AtomicWriteHooks | undefined;
  now?: (() => number) | undefined;
  generateId?: (() => string) | undefined;
}): {
  drafts: DraftsService;
  reading: ReadingService;
  notes: NotesService | undefined;
  favorites: FavoritesService | undefined;
} {
  const drafts = new DraftsService({
    groveHome: input.groveHome,
    libraryId: input.binding.libraryId,
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.hooks !== undefined ? { hooks: input.hooks } : {}),
  });
  const reading = new ReadingService({
    groveHome: input.groveHome,
    libraryId: input.binding.libraryId,
    mode: input.binding.mode,
    scopeId: input.scopeId,
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.hooks !== undefined ? { hooks: input.hooks } : {}),
  });

  if (
    input.binding.mode === "personal" &&
    input.binding.personalRoot !== undefined
  ) {
    const notes = new NotesService({
      groveHome: input.groveHome,
      libraryId: input.binding.libraryId,
      personalRoot: input.binding.personalRoot,
      draftsService: drafts,
      ...(input.now !== undefined ? { now: input.now } : {}),
      ...(input.generateId !== undefined
        ? { generateId: input.generateId }
        : {}),
      ...(input.hooks !== undefined ? { hooks: input.hooks } : {}),
    });
    const favorites = new FavoritesService({
      groveHome: input.groveHome,
      libraryId: input.binding.libraryId,
      personalRoot: input.binding.personalRoot,
      ...(input.now !== undefined ? { now: input.now } : {}),
      ...(input.hooks !== undefined ? { hooks: input.hooks } : {}),
    });
    return { drafts, reading, notes, favorites };
  }

  return { drafts, reading, notes: undefined, favorites: undefined };
}

/**
 * Creates a strict loopback-only Fastify 5 personal API server.
 * Disables raw request logging and never leaks cookies, CSRF tokens, private bodies, or paths.
 */
export function createPersonalServer(
  options: PersonalServerOptions,
): PersonalServer {
  const initialPort = options.binding.port;
  if (
    !Number.isInteger(initialPort) ||
    initialPort < 1024 ||
    initialPort > 65535
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Server port must be an integer between 1024 and 65535",
      { field: "port" },
    );
  }

  const groveHome = resolveGroveHome(options.groveHome);
  let activeBinding: DeviceBindingRecord = options.binding;
  let buildId = options.buildId;
  let scopeId = options.scopeId;
  let staticDir = options.staticDir;
  let personalAssets = options.personalAssets;

  let activeSessionToken = randomBytes(32).toString("hex");
  let activeCsrfToken = randomBytes(32).toString("hex");

  const revokedBindingIds = new Set<string>();
  const revokedSessionTokens = new Set<string>();
  const revokedCsrfTokens = new Set<string>();

  let services = buildLibraryServices({
    binding: activeBinding,
    groveHome,
    scopeId,
    hooks: options.hooks,
    now: options.now,
    generateId: options.generateId,
  });

  const networkPolicy = createPersonalNetworkPolicy({
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.allowedCidrs !== undefined
      ? { allowedCidrs: options.allowedCidrs }
      : {}),
    ...(options.allowedOrigins !== undefined
      ? { allowedOrigins: options.allowedOrigins }
      : {}),
  });

  const sseHub = new SseHub();
  const app = Fastify({
    logger: false,
    bodyLimit: 1024 * 1024,
  });

  app.addHook("onRequest", async (req, reply) => {
    if (!networkPolicy.isPeerAllowed(req.socket.remoteAddress)) {
      reply.header("Cache-Control", "no-store");
      return reply.code(403).send({
        error: {
          code: GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          message: "Client IP address is outside the allowed CIDR ranges",
        },
      });
    }
  });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    const contentType = String(
      reply.getHeader("content-type") ?? "",
    ).toLowerCase();
    if (contentType.startsWith("text/html")) {
      reply.header("X-Frame-Options", "DENY");
      reply.header("Content-Security-Policy", "frame-ancestors 'none'");
    }
    return payload;
  });

  let activeBasePath = readStaticBasePath(staticDir);

  function getActiveBasePath(): string {
    if (activeBasePath === "" && staticDir !== undefined) {
      activeBasePath = readStaticBasePath(staticDir);
    }
    return activeBasePath;
  }

  function hasActiveSessionCookie(req: FastifyRequest): boolean {
    const cookieHeader = readSingleHeader(req.headers, "cookie");
    const cookieVal = readCookieValue(cookieHeader, SESSION_COOKIE_NAME);
    return (
      cookieVal !== undefined && safeEqualString(cookieVal, activeSessionToken)
    );
  }

  function assertHostAndOrigin(
    req: FastifyRequest,
    requireOrigin: boolean,
  ): void {
    const host = readSingleHeader(req.headers, "host");
    if (!networkPolicy.isHostAllowed(host, activeBinding.port)) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Request Host header does not match allowed host and port",
        { field: "host" },
      );
    }

    const secFetchSite = readSingleHeader(req.headers, "sec-fetch-site");
    if (
      secFetchSite !== undefined &&
      secFetchSite.toLowerCase() === "cross-site"
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Cross-site requests are forbidden",
        { field: "sec-fetch-site" },
      );
    }

    const origin = readSingleHeader(req.headers, "origin");
    if (requireOrigin) {
      if (!networkPolicy.isOriginAllowed(origin, activeBinding.port)) {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Matching allowed Origin header is required for write requests",
          { field: "origin" },
        );
      }
    } else if (
      origin !== undefined &&
      !networkPolicy.isOriginAllowed(origin, activeBinding.port)
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Cross-origin requests are forbidden",
        { field: "origin" },
      );
    }
  }

  function validateApiRequest(
    req: FastifyRequest,
    reply: FastifyReply,
    kind: "session" | "read" | "write",
  ): void {
    reply.header("Cache-Control", "no-store");
    assertHostAndOrigin(req, kind === "write");

    const bindingHeader = readSingleHeader(req.headers, "x-grove-binding");
    const cookieToken = readCookieValue(
      readSingleHeader(req.headers, "cookie"),
      SESSION_COOKIE_NAME,
    );
    const csrfHeader = readSingleHeader(req.headers, "x-grove-csrf");

    // Check revocation lists before library/session equality so A -> B -> A always reports 409 BINDING_REVOKED.
    if (bindingHeader !== undefined && revokedBindingIds.has(bindingHeader)) {
      throw new GroveError(
        GROVE_ERROR_CODES.BINDING_REVOKED,
        "Binding has been revoked; refresh session",
        { field: "x-grove-binding" },
      );
    }
    if (cookieToken !== undefined && revokedSessionTokens.has(cookieToken)) {
      throw new GroveError(
        GROVE_ERROR_CODES.BINDING_REVOKED,
        "Session has been revoked; refresh session",
        { field: "cookie" },
      );
    }
    if (csrfHeader !== undefined && revokedCsrfTokens.has(csrfHeader)) {
      throw new GroveError(
        GROVE_ERROR_CODES.BINDING_REVOKED,
        "CSRF token has been revoked; refresh session",
        { field: "x-grove-csrf" },
      );
    }

    const params = req.params as Record<string, unknown>;
    const routeLibraryId = params["libraryId"];
    if (routeLibraryId !== activeBinding.libraryId) {
      throw new GroveError(
        GROVE_ERROR_CODES.BINDING_REVOKED,
        "Requested library does not match active binding",
        { field: "libraryId" },
      );
    }

    if (kind === "write") {
      if (
        bindingHeader === undefined ||
        bindingHeader !== activeBinding.bindingId
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.BINDING_REVOKED,
          "Missing or stale X-Grove-Binding header",
          { field: "x-grove-binding" },
        );
      }
    } else if (
      bindingHeader !== undefined &&
      bindingHeader !== activeBinding.bindingId
    ) {
      throw new GroveError(
        GROVE_ERROR_CODES.BINDING_REVOKED,
        "Stale X-Grove-Binding header",
        { field: "x-grove-binding" },
      );
    }

    if (kind === "session") {
      if (
        cookieToken !== undefined &&
        !safeEqualString(cookieToken, activeSessionToken)
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Invalid session credential",
          { field: "cookie" },
        );
      }
    } else {
      if (
        cookieToken === undefined ||
        !safeEqualString(cookieToken, activeSessionToken)
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Valid session cookie is required",
          { field: "cookie" },
        );
      }
    }

    if (kind === "write") {
      if (
        csrfHeader === undefined ||
        !safeEqualString(csrfHeader, activeCsrfToken)
      ) {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Missing or invalid X-Grove-CSRF header",
          { field: "x-grove-csrf" },
        );
      }
    }

    reply.header("X-Grove-Binding", activeBinding.bindingId);
  }

  function requireNotesService(): NotesService {
    if (services.notes === undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Personal note endpoints are unavailable in static mode",
      );
    }
    return services.notes;
  }

  function requireFavoritesService(): FavoritesService {
    if (services.favorites === undefined) {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Favorites endpoints are unavailable in static mode",
      );
    }
    return services.favorites;
  }

  app.setErrorHandler((err, req, reply) => {
    void req;
    reply.header("Cache-Control", "no-store");
    if (err instanceof RevisionConflictError) {
      return reply.code(409).send({
        error: {
          code: err.code,
          message: sanitizePublicMessage(err.message),
          ...(err.field !== undefined ? { field: err.field } : {}),
          current: err.current,
        },
      });
    }
    if (isGroveError(err)) {
      return reply.code(statusCodeForError(err)).send({
        error: {
          code: err.code,
          message: sanitizePublicMessage(err.message),
          ...(err.field !== undefined ? { field: err.field } : {}),
        },
      });
    }
    const statusCandidate =
      err && typeof err === "object" && "statusCode" in err
        ? (err as { statusCode?: unknown }).statusCode
        : undefined;
    if (
      typeof statusCandidate === "number" &&
      statusCandidate >= 400 &&
      statusCandidate < 500
    ) {
      const message =
        statusCandidate === 413
          ? "Request payload too large"
          : statusCandidate === 415
            ? "Unsupported media type"
            : "Invalid request payload";
      return reply.code(statusCandidate).send({
        error: {
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message,
        },
      });
    }
    return reply.code(500).send({
      error: {
        code: GROVE_ERROR_CODES.PERSISTENCE_ERROR,
        message: "Internal persistence error",
      },
    });
  });

  // --- Session & SSE ---

  app.get("/api/libraries/:libraryId/session", async (req, reply) => {
    validateApiRequest(req, reply, "session");
    reply.header("Set-Cookie", formatSessionCookie(activeSessionToken));
    return {
      bindingId: activeBinding.bindingId,
      libraryId: activeBinding.libraryId,
      buildId,
      scopeId,
      csrfToken: activeCsrfToken,
    } satisfies SessionInfoResponse;
  });

  app.get("/api/libraries/:libraryId/events", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Grove-Binding": activeBinding.bindingId,
    });
    res.flushHeaders();
    sseHub.register({
      res,
      bindingId: activeBinding.bindingId,
      libraryId: activeBinding.libraryId,
      buildId,
      scopeId,
    });
  });

  // --- Notes ---

  app.post("/api/libraries/:libraryId/notes", async (req, reply) => {
    validateApiRequest(req, reply, "write");
    const notes = requireNotesService();
    const input = parseBodyOrThrow(createNoteRequestSchema, req.body);
    const result = await notes.createNote(input);
    return reply.code(result.statusCode).send(result.body);
  });

  app.get("/api/libraries/:libraryId/notes", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    const notes = requireNotesService();
    const query = parseBodyOrThrow(listNotesQuerySchema, req.query ?? {});
    return notes.listNotes(query, activeBinding.bindingId);
  });

  app.get("/api/libraries/:libraryId/notes/:noteId", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    const notes = requireNotesService();
    const noteId = parseEntityParam(
      (req.params as Record<string, unknown>)["noteId"],
      "noteId",
    );
    return notes.getNote(noteId);
  });

  app.patch("/api/libraries/:libraryId/notes/:noteId", async (req, reply) => {
    validateApiRequest(req, reply, "write");
    const notes = requireNotesService();
    const noteId = parseEntityParam(
      (req.params as Record<string, unknown>)["noteId"],
      "noteId",
    );
    const input = parseBodyOrThrow(patchNoteRequestSchema, req.body);
    const result = await notes.patchNote(noteId, input);
    return reply.code(result.statusCode).send(result.body);
  });

  app.put(
    "/api/libraries/:libraryId/notes/:noteId/protection",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      const notes = requireNotesService();
      const noteId = parseEntityParam(
        (req.params as Record<string, unknown>)["noteId"],
        "noteId",
      );
      const input = parseBodyOrThrow(protectionUpdateRequestSchema, req.body);
      const result = await notes.updateProtection(noteId, input);
      return reply.code(result.statusCode).send(result.body);
    },
  );

  app.post(
    "/api/libraries/:libraryId/notes/:noteId/withdraw",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      const notes = requireNotesService();
      const noteId = parseEntityParam(
        (req.params as Record<string, unknown>)["noteId"],
        "noteId",
      );
      const input = parseBodyOrThrow(withdrawOrRestoreRequestSchema, req.body);
      const result = await notes.withdrawNote(noteId, input);
      return reply.code(result.statusCode).send(result.body);
    },
  );

  app.post(
    "/api/libraries/:libraryId/notes/:noteId/restore",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      const notes = requireNotesService();
      const noteId = parseEntityParam(
        (req.params as Record<string, unknown>)["noteId"],
        "noteId",
      );
      const input = parseBodyOrThrow(withdrawOrRestoreRequestSchema, req.body);
      const result = await notes.restoreNote(noteId, input);
      return reply.code(result.statusCode).send(result.body);
    },
  );

  // --- Drafts ---

  app.get("/api/libraries/:libraryId/note-drafts", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    if (activeBinding.mode !== "personal") {
      throw new GroveError(
        GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
        "Draft endpoints are unavailable in static mode",
      );
    }
    const query = (req.query ?? {}) as Record<string, unknown>;
    const rawArticleId = query["articleId"];
    const articleId =
      typeof rawArticleId === "string" && rawArticleId.length > 0
        ? parseEntityParam(rawArticleId, "articleId")
        : undefined;
    const items = services.drafts.listDrafts(articleId);
    return { items, nextCursor: "" };
  });

  app.get(
    "/api/libraries/:libraryId/note-drafts/:draftId",
    async (req, reply) => {
      validateApiRequest(req, reply, "read");
      if (activeBinding.mode !== "personal") {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Draft endpoints are unavailable in static mode",
        );
      }
      const draftId = parseEntityParam(
        (req.params as Record<string, unknown>)["draftId"],
        "draftId",
      );
      return services.drafts.getDraft(draftId);
    },
  );

  app.put(
    "/api/libraries/:libraryId/note-drafts/:draftId",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      if (activeBinding.mode !== "personal") {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Draft endpoints are unavailable in static mode",
        );
      }
      const draftId = parseEntityParam(
        (req.params as Record<string, unknown>)["draftId"],
        "draftId",
      );
      const input = parseBodyOrThrow(putDraftRequestSchema, req.body);
      const result = await services.drafts.putDraft(draftId, input);
      return reply.code(result.created ? 201 : 200).send(result.draft);
    },
  );

  app.delete(
    "/api/libraries/:libraryId/note-drafts/:draftId",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      if (activeBinding.mode !== "personal") {
        throw new GroveError(
          GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          "Draft endpoints are unavailable in static mode",
        );
      }
      const draftId = parseEntityParam(
        (req.params as Record<string, unknown>)["draftId"],
        "draftId",
      );
      const query = (req.query ?? {}) as Record<string, unknown>;
      const rawRev = query["expectedDraftRevision"];
      let expectedDraftRevision: number | undefined;
      if (rawRev !== undefined) {
        const parsedRev = Number(rawRev);
        if (!Number.isInteger(parsedRev) || parsedRev < 1) {
          throw new GroveError(
            GROVE_ERROR_CODES.INVALID_NOTE,
            "Invalid expectedDraftRevision query parameter",
            { field: "expectedDraftRevision" },
          );
        }
        expectedDraftRevision = parsedRev;
      }
      return services.drafts.deleteDraft(draftId, expectedDraftRevision);
    },
  );

  // --- Favorites ---

  app.get("/api/libraries/:libraryId/favorites", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    return requireFavoritesService().listFavorites();
  });

  app.get(
    "/api/libraries/:libraryId/favorites/:articleId",
    async (req, reply) => {
      validateApiRequest(req, reply, "read");
      const articleId = parseEntityParam(
        (req.params as Record<string, unknown>)["articleId"],
        "articleId",
      );
      return requireFavoritesService().getFavorite(articleId);
    },
  );

  app.put(
    "/api/libraries/:libraryId/favorites/:articleId",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      const articleId = parseEntityParam(
        (req.params as Record<string, unknown>)["articleId"],
        "articleId",
      );
      const input = parseBodyOrThrow(putFavoriteRequestSchema, req.body);
      const result = await requireFavoritesService().putFavorite(
        articleId,
        input,
      );
      return reply.code(result.statusCode).send(result.body);
    },
  );

  // --- Reading state & Recent ---

  app.get("/api/libraries/:libraryId/reading", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    return services.reading.getAllState();
  });

  app.get(
    "/api/libraries/:libraryId/reading/:articleId",
    async (req, reply) => {
      validateApiRequest(req, reply, "read");
      const articleId = parseEntityParam(
        (req.params as Record<string, unknown>)["articleId"],
        "articleId",
      );
      return services.reading.getReading(articleId);
    },
  );

  app.put(
    "/api/libraries/:libraryId/reading/:articleId",
    async (req, reply) => {
      validateApiRequest(req, reply, "write");
      const articleId = parseEntityParam(
        (req.params as Record<string, unknown>)["articleId"],
        "articleId",
      );
      const input = parseBodyOrThrow(putReadingRequestSchema, req.body);
      return services.reading.putReading(articleId, input);
    },
  );

  app.get("/api/libraries/:libraryId/recent", async (req, reply) => {
    validateApiRequest(req, reply, "read");
    const query = (req.query ?? {}) as Record<string, unknown>;
    const rawLimit = query["limit"];
    let limit = 100;
    if (rawLimit !== undefined) {
      const parsed = Number(rawLimit);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_NOTE,
          "Invalid limit query parameter",
          { field: "limit" },
        );
      }
      limit = parsed;
    }
    return services.reading.getRecent(limit);
  });

  // --- Personal Mode reader assets (served from memory; never written into staticDir) ---

  app.get("/_grove/personal/personal-reader.js", async (req, reply) => {
    assertHostAndOrigin(req, false);
    reply.header("Cache-Control", "no-store");
    if (activeBinding.mode !== "personal" || personalAssets === undefined) {
      return reply.code(404).send({
        error: {
          code: GROVE_ERROR_CODES.NOT_FOUND,
          message: "Resource not found",
        },
      });
    }
    reply.header("Content-Type", "text/javascript; charset=utf-8");
    return reply.code(200).send(personalAssets.scriptJs);
  });

  app.get("/_grove/personal/personal-reader.css", async (req, reply) => {
    assertHostAndOrigin(req, false);
    reply.header("Cache-Control", "no-store");
    if (activeBinding.mode !== "personal" || personalAssets === undefined) {
      return reply.code(404).send({
        error: {
          code: GROVE_ERROR_CODES.NOT_FOUND,
          message: "Resource not found",
        },
      });
    }
    reply.header("Content-Type", "text/css; charset=utf-8");
    return reply.code(200).send(personalAssets.styleCss);
  });

  // --- Static site fallback (when staticDir is configured) ---

  app.setNotFoundHandler(async (req, reply) => {
    assertHostAndOrigin(req, false);

    const rawUrl = req.url.split("?")[0] ?? "/";
    if (rawUrl.startsWith("/api/")) {
      reply.header("Cache-Control", "no-store");
      return reply.code(404).send({
        error: {
          code: GROVE_ERROR_CODES.NOT_FOUND,
          message: "API route not found",
        },
      });
    }

    if (staticDir === undefined || !existsSync(staticDir)) {
      reply.header("Cache-Control", "no-store");
      return reply.code(404).send({
        error: {
          code: GROVE_ERROR_CODES.NOT_FOUND,
          message: "Route not found",
        },
      });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      reply.header("Cache-Control", "no-store");
      return reply.code(405).send({
        error: {
          code: GROVE_ERROR_CODES.UNAUTHORIZED_ORIGIN,
          message: "Method not allowed",
        },
      });
    }

    const currentBasePath = getActiveBasePath();
    const usePersonalComposition =
      activeBinding.mode === "personal" && personalAssets !== undefined;

    // Support prefixed Personal Mode reader assets when built with a non-root basePath.
    if (currentBasePath !== "") {
      if (rawUrl === `${currentBasePath}/_grove/personal/personal-reader.js`) {
        reply.header("Cache-Control", "no-store");
        if (!usePersonalComposition || personalAssets === undefined) {
          return reply.code(404).send({
            error: {
              code: GROVE_ERROR_CODES.NOT_FOUND,
              message: "Resource not found",
            },
          });
        }
        reply.header("Content-Type", "text/javascript; charset=utf-8");
        return reply.code(200).send(personalAssets.scriptJs);
      }
      if (rawUrl === `${currentBasePath}/_grove/personal/personal-reader.css`) {
        reply.header("Cache-Control", "no-store");
        if (!usePersonalComposition || personalAssets === undefined) {
          return reply.code(404).send({
            error: {
              code: GROVE_ERROR_CODES.NOT_FOUND,
              message: "Resource not found",
            },
          });
        }
        reply.header("Content-Type", "text/css; charset=utf-8");
        return reply.code(200).send(personalAssets.styleCss);
      }
      if (rawUrl === currentBasePath) {
        const qs = req.url.includes("?")
          ? req.url.slice(req.url.indexOf("?"))
          : "";
        return reply.redirect(`${currentBasePath}/${qs}`, 302);
      }
    }

    if (usePersonalComposition) {
      const notesView = resolveNotesRouteView(rawUrl, currentBasePath);
      if (notesView === "redirect-slash") {
        const qs = req.url.includes("?")
          ? req.url.slice(req.url.indexOf("?"))
          : "";
        return reply.redirect(`${rawUrl}/${qs}`, 302);
      }
      if (notesView !== null) {
        const favTemplatePath = join(staticDir, "favorites", "index.html");
        const indexTemplatePath = join(staticDir, "index.html");
        const templatePath = existsSync(favTemplatePath)
          ? favTemplatePath
          : existsSync(indexTemplatePath)
            ? indexTemplatePath
            : undefined;
        if (templatePath !== undefined) {
          const templateHtml = readFileSync(templatePath, "utf8");
          const composed = composePersonalNotesPageHtml(
            templateHtml,
            notesView,
            currentBasePath,
          );
          reply.header("Content-Type", "text/html; charset=utf-8");
          reply.header("Set-Cookie", formatSessionCookie(activeSessionToken));
          reply.header("Cache-Control", "no-store");
          return reply.code(200).send(composed);
        }
      }
    }

    const staticUrlPath =
      currentBasePath === ""
        ? rawUrl
        : rawUrl.startsWith(`${currentBasePath}/`)
          ? rawUrl.slice(currentBasePath.length)
          : null;

    const resolved =
      staticUrlPath === null
        ? "not-found"
        : resolveStaticFile(staticDir, staticUrlPath);
    if (resolved === "escape") {
      reply.header("Cache-Control", "no-store");
      return reply.code(403).send({
        error: {
          code: GROVE_ERROR_CODES.PATH_ESCAPE,
          message: "Requested path is forbidden",
        },
      });
    }

    if (resolved === "not-found") {
      reply.header("Cache-Control", "no-store");
      const fallback404 = join(staticDir, "404.html");
      if (existsSync(fallback404)) {
        const rawHtml = readFileSync(fallback404, "utf8");
        const html = usePersonalComposition
          ? enhanceHtmlForPersonalMode(rawHtml, currentBasePath)
          : rawHtml;
        reply.header("Content-Type", "text/html; charset=utf-8");
        if (activeBinding.mode === "personal" && !hasActiveSessionCookie(req)) {
          reply.header("Set-Cookie", formatSessionCookie(activeSessionToken));
        }
        return reply.code(404).send(html);
      }
      return reply.code(404).send({
        error: {
          code: GROVE_ERROR_CODES.NOT_FOUND,
          message: "Resource not found",
        },
      });
    }

    const ext = extname(resolved.filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    reply.header("Content-Type", contentType);
    if (resolved.isHtml) {
      if (activeBinding.mode === "personal") {
        reply.header("Set-Cookie", formatSessionCookie(activeSessionToken));
      }
      reply.header("Cache-Control", "no-store");
      if (usePersonalComposition) {
        const rawHtml = readFileSync(resolved.filePath, "utf8");
        return reply
          .code(200)
          .send(enhanceHtmlForPersonalMode(rawHtml, currentBasePath));
      }
    }
    const content = readFileSync(resolved.filePath);
    return reply.code(200).send(content);
  });

  return {
    app,
    sseHub,
    networkPolicy,
    async listen() {
      try {
        await app.listen({
          host: networkPolicy.listenHost,
          port: activeBinding.port,
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: unknown }).code === "EADDRINUSE"
        ) {
          throw new GroveError(
            GROVE_ERROR_CODES.PORT_IN_USE,
            `Port ${activeBinding.port} on ${networkPolicy.listenHost} is already in use`,
            { field: "port" },
          );
        }
        throw new GroveError(
          GROVE_ERROR_CODES.PERSISTENCE_ERROR,
          "Failed to start personal service",
        );
      }
      return {
        url: networkPolicy.formatListenUrl(activeBinding.port),
        host: networkPolicy.listenHost,
        port: activeBinding.port,
      };
    },
    async close() {
      sseHub.closeAll();
      await app.close();
    },
    rebind(nextBinding: DeviceBindingRecord, meta?: RebindMeta) {
      if (revokedBindingIds.has(nextBinding.bindingId)) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Cannot reuse a previously revoked bindingId",
          { field: "bindingId" },
        );
      }
      if (nextBinding.port !== activeBinding.port) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Live rebind cannot drift the fixed loopback port",
          { field: "port" },
        );
      }

      const prevBindingId = activeBinding.bindingId;
      const prevLibraryId = activeBinding.libraryId;

      revokedBindingIds.add(prevBindingId);
      revokedSessionTokens.add(activeSessionToken);
      revokedCsrfTokens.add(activeCsrfToken);

      sseHub.revokeAll(prevBindingId, prevLibraryId, "binding-revoked");

      activeBinding = nextBinding;
      if (meta?.buildId !== undefined) buildId = meta.buildId;
      if (meta?.scopeId !== undefined) scopeId = meta.scopeId;
      if (meta?.staticDir !== undefined) {
        staticDir = meta.staticDir;
        activeBasePath = readStaticBasePath(staticDir);
      }
      if (meta && "personalAssets" in meta) {
        personalAssets = meta.personalAssets;
      }

      activeSessionToken = randomBytes(32).toString("hex");
      activeCsrfToken = randomBytes(32).toString("hex");

      services = buildLibraryServices({
        binding: activeBinding,
        groveHome,
        scopeId,
        hooks: options.hooks,
        now: options.now,
        generateId: options.generateId,
      });
    },
    updateBuildMeta(meta) {
      buildId = meta.buildId;
      scopeId = meta.scopeId;
      if (meta.staticDir !== undefined) {
        staticDir = meta.staticDir;
      }
      activeBasePath = readStaticBasePath(staticDir);
      sseHub.broadcast({
        type: "build-ready",
        bindingId: activeBinding.bindingId,
        libraryId: activeBinding.libraryId,
        buildId,
        scopeId,
        changedArticleIds: meta.changedArticleIds ?? [],
      });
    },
    reportBuildError(code, message) {
      sseHub.broadcast({
        type: "build-error",
        bindingId: activeBinding.bindingId,
        libraryId: activeBinding.libraryId,
        code,
        message: sanitizePublicMessage(message),
      });
    },
    getActiveBinding() {
      return activeBinding;
    },
    getSessionInfo() {
      return {
        bindingId: activeBinding.bindingId,
        libraryId: activeBinding.libraryId,
        buildId,
        scopeId,
        csrfToken: activeCsrfToken,
      };
    },
  };
}
