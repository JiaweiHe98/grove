import type {
  Anchor,
  AttachmentState,
  DeviceReadingPoint,
  DeviceReadingState,
  DeviceRecentEntry,
  FavoriteItemRecord,
  FavoritesRecord,
  HighlightColor,
  NoteCategory,
  NoteDraftRecord,
  NoteRecord,
  ProcessingState,
  SseLifecycleEvent,
} from "../core/index.js";

export interface PersonalSession {
  readonly bindingId: string;
  readonly libraryId: string;
  readonly buildId: string;
  readonly scopeId: string;
  readonly csrfToken: string;
}

export interface ListNotesParams {
  readonly articleId?: string;
  readonly category?: NoteCategory;
  readonly attachmentState?: AttachmentState;
  readonly processingState?: ProcessingState;
  readonly view?: "highlights" | "updates";
  readonly color?: HighlightColor;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface ListNotesResponse {
  readonly items: readonly NoteRecord[];
  readonly nextCursor: string;
}

export interface FavoriteResponse {
  readonly libraryId: string;
  readonly articleId: string;
  readonly favorited: boolean;
  readonly revision: number;
  readonly item?: FavoriteItemRecord;
}

export interface ReadingArticleResponse {
  readonly libraryId: string;
  readonly articleId: string;
  readonly found: boolean;
  readonly nextActionSequence: number;
  readonly accepted?: boolean;
  readonly record?: {
    readonly lastDisplayedAt: string;
    readonly continuePoint?: DeviceReadingPoint;
    readonly farthestPoint?: DeviceReadingPoint;
  };
}

export interface RecentResponse {
  readonly libraryId: string;
  readonly items: readonly DeviceRecentEntry[];
  readonly nextActionSequence: number;
}

export class PersonalApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;
  readonly current?: unknown;

  constructor(input: {
    readonly status: number;
    readonly code: string;
    readonly message: string;
    readonly field?: string;
    readonly current?: unknown;
  }) {
    super(input.message);
    this.name = "PersonalApiError";
    this.status = input.status;
    this.code = input.code;
    if (input.field !== undefined) this.field = input.field;
    if (input.current !== undefined) this.current = input.current;
  }
}

export interface SseHandlers {
  readonly onReady?: (
    event: Extract<SseLifecycleEvent, { type: "ready" }>,
  ) => void;
  readonly onBuildReady?: (
    event: Extract<SseLifecycleEvent, { type: "build-ready" }>,
  ) => void;
  readonly onBuildError?: (
    event: Extract<SseLifecycleEvent, { type: "build-error" }>,
  ) => void;
  readonly onBindingRevoked?: (
    event: Extract<SseLifecycleEvent, { type: "binding-revoked" }>,
  ) => void;
}

export interface PersonalApiClientOptions {
  readonly libraryId: string;
  readonly basePath?: string;
  readonly onRevoked?: (reason: string) => void;
}

export function createOperationId(prefix = "op"): string {
  const safePrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/^[^a-z0-9]+/, "");
  const head = safePrefix || "op";
  const ts = Date.now().toString(36);
  let rand: string;
  try {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    rand = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    rand = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  }
  return `${head}-${ts}-${rand}`;
}

export interface PersonalApiClient {
  fetchSession(): Promise<PersonalSession>;
  getSession(): PersonalSession | null;
  isRevoked(): boolean;
  connectEvents(handlers: SseHandlers): void;
  disconnectEvents(): void;
  listNotes(params?: ListNotesParams): Promise<ListNotesResponse>;
  getNote(noteId: string): Promise<NoteRecord>;
  createNote(input: {
    readonly operationId: string;
    readonly articleId: string;
    readonly category: NoteCategory;
    readonly body: string;
    readonly agentKeepOut?: boolean;
    readonly highlightColor?: HighlightColor;
    readonly parentNoteId?: string;
    readonly anchor: Anchor;
    readonly draftId?: string;
    readonly expectedDraftRevision?: number;
  }): Promise<NoteRecord>;
  patchNote(
    noteId: string,
    input: {
      readonly operationId: string;
      readonly expectedRevision: number;
      readonly category?: NoteCategory;
      readonly body?: string;
      readonly highlightColor?: HighlightColor | null;
      readonly anchor?: Anchor;
    },
  ): Promise<NoteRecord>;
  updateProtection(
    noteId: string,
    input: {
      readonly operationId: string;
      readonly expectedRevision: number;
      readonly agentKeepOut: boolean;
      readonly confirmRemoval?: boolean;
    },
  ): Promise<NoteRecord>;
  withdrawNote(
    noteId: string,
    input: {
      readonly operationId: string;
      readonly expectedRevision: number;
    },
  ): Promise<NoteRecord>;
  restoreNote(
    noteId: string,
    input: {
      readonly operationId: string;
      readonly expectedRevision: number;
    },
  ): Promise<NoteRecord>;
  listDrafts(articleId?: string): Promise<readonly NoteDraftRecord[]>;
  getDraft(draftId: string): Promise<NoteDraftRecord>;
  putDraft(
    draftId: string,
    input: {
      readonly articleId: string;
      readonly targetNoteId?: string;
      readonly baseRevision?: number;
      readonly category: NoteCategory;
      readonly body: string;
      readonly expectedDraftRevision?: number;
      readonly lastOperationId?: string;
    },
  ): Promise<NoteDraftRecord>;
  deleteDraft(
    draftId: string,
    expectedDraftRevision?: number,
  ): Promise<{ readonly deleted: true; readonly draftId: string }>;
  listFavorites(): Promise<FavoritesRecord>;
  putFavorite(
    articleId: string,
    input: {
      readonly favorited: boolean;
      readonly operationId: string;
      readonly expectedRevision?: number;
    },
  ): Promise<FavoriteResponse>;
  getAllReading(): Promise<DeviceReadingState>;
  getReading(articleId: string): Promise<ReadingArticleResponse>;
  putReading(
    articleId: string,
    input: {
      readonly eventKind:
        | "foreground-display"
        | "active-reading"
        | "background-preload"
        | "programmatic-position";
      readonly displayedAt?: string;
      readonly groupKey?: string;
      readonly groupVersion?: string;
      readonly point?: DeviceReadingPoint;
      readonly operationId?: string;
    },
  ): Promise<ReadingArticleResponse>;
  getRecent(limit?: number): Promise<RecentResponse>;
}

/**
 * Browser-safe same-origin loopback client for Personal Mode APIs.
 * Enforces `X-Grove-Binding` and `X-Grove-CSRF`, detects revocations including
 * A -> B -> A switches, and never silently falls back to static localStorage.
 */
export function createPersonalApiClient(
  options: PersonalApiClientOptions,
): PersonalApiClient {
  const basePrefix = `${(options.basePath ?? "").replace(/\/+$/, "")}/api/libraries/${encodeURIComponent(options.libraryId)}`;
  let session: PersonalSession | null = null;
  let revoked = false;
  let eventSource: EventSource | null = null;

  const disconnectEvents = (): void => {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  };

  const markRevoked = (reason: string): void => {
    if (revoked) return;
    revoked = true;
    session = null;
    disconnectEvents();
    options.onRevoked?.(reason);
  };

  const requestJson = async <T>(
    path: string,
    init: {
      readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      readonly body?: unknown;
      readonly isSession?: boolean;
    },
  ): Promise<T> => {
    if (revoked && !init.isSession) {
      throw new PersonalApiError({
        status: 409,
        code: "BINDING_REVOKED",
        message: "Binding has been revoked; reload to connect",
      });
    }

    const headers: Record<string, string> = {};
    if (!init.isSession) {
      if (!session) {
        throw new PersonalApiError({
          status: 403,
          code: "UNAUTHORIZED_ORIGIN",
          message: "Personal session is not initialized",
        });
      }
      headers["X-Grove-Binding"] = session.bindingId;
      if (init.method !== "GET") {
        headers["X-Grove-CSRF"] = session.csrfToken;
      }
    }
    const fetchInit: RequestInit = {
      method: init.method,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    };
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      fetchInit.body = JSON.stringify(init.body);
    }

    const res = await fetch(`${basePrefix}${path}`, fetchInit);
    const respBinding = res.headers.get("x-grove-binding");
    if (
      !init.isSession &&
      session &&
      respBinding &&
      respBinding !== session.bindingId
    ) {
      markRevoked("binding-changed");
      throw new PersonalApiError({
        status: 409,
        code: "BINDING_REVOKED",
        message: "Binding changed; reload to connect",
      });
    }

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const errObj =
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        (parsed as { error?: unknown }).error &&
        typeof (parsed as { error?: unknown }).error === "object"
          ? (parsed as { error: Record<string, unknown> }).error
          : null;
      const code =
        typeof errObj?.["code"] === "string"
          ? errObj["code"]
          : `HTTP_${String(res.status)}`;
      const message =
        typeof errObj?.["message"] === "string"
          ? errObj["message"]
          : `Request failed (HTTP ${String(res.status)})`;
      const field =
        typeof errObj?.["field"] === "string" ? errObj["field"] : undefined;
      const current = errObj?.["current"];
      if (code === "BINDING_REVOKED") {
        markRevoked(message);
      }
      throw new PersonalApiError({
        status: res.status,
        code,
        message,
        ...(field !== undefined ? { field } : {}),
        ...(current !== undefined ? { current } : {}),
      });
    }

    return parsed as T;
  };

  return {
    async fetchSession() {
      revoked = false;
      const info = await requestJson<PersonalSession>("/session", {
        method: "GET",
        isSession: true,
      });
      if (info.libraryId !== options.libraryId) {
        markRevoked("library-mismatch");
        throw new PersonalApiError({
          status: 409,
          code: "BINDING_REVOKED",
          message: "Active service binding belongs to a different library",
        });
      }
      session = info;
      return info;
    },
    getSession: () => session,
    isRevoked: () => revoked,
    connectEvents(handlers) {
      disconnectEvents();
      if (!session || revoked || typeof EventSource === "undefined") return;
      const es = new EventSource(`${basePrefix}/events`, {
        withCredentials: true,
      });
      eventSource = es;

      const parse = (raw: Event): SseLifecycleEvent | null => {
        const msg = raw as MessageEvent<string>;
        if (!msg.data) return null;
        try {
          return JSON.parse(msg.data) as SseLifecycleEvent;
        } catch {
          return null;
        }
      };

      const dispatch = (payload: SseLifecycleEvent | null): void => {
        if (!payload || !session) return;
        if (payload.type === "binding-revoked") {
          markRevoked(payload.reason);
          handlers.onBindingRevoked?.(payload);
          return;
        }
        if (
          payload.libraryId !== session.libraryId ||
          payload.bindingId !== session.bindingId
        ) {
          markRevoked("binding-mismatch");
          return;
        }
        if (payload.type === "ready") {
          session = {
            ...session,
            buildId: payload.buildId,
            scopeId: payload.scopeId,
          };
          handlers.onReady?.(payload);
        } else if (payload.type === "build-ready") {
          session = {
            ...session,
            buildId: payload.buildId,
            scopeId: payload.scopeId,
          };
          handlers.onBuildReady?.(payload);
        } else if (payload.type === "build-error") {
          handlers.onBuildError?.(payload);
        }
      };

      es.addEventListener("ready", (ev) => dispatch(parse(ev)));
      es.addEventListener("build-ready", (ev) => dispatch(parse(ev)));
      es.addEventListener("build-error", (ev) => dispatch(parse(ev)));
      es.addEventListener("binding-revoked", (ev) => dispatch(parse(ev)));
      es.onmessage = (ev) => dispatch(parse(ev));
    },
    disconnectEvents,
    listNotes(params = {}) {
      const sp = new URLSearchParams();
      if (params.articleId) sp.set("articleId", params.articleId);
      if (params.category) sp.set("category", params.category);
      if (params.attachmentState) {
        sp.set("attachmentState", params.attachmentState);
      }
      if (params.processingState) {
        sp.set("processingState", params.processingState);
      }
      if (params.view) sp.set("view", params.view);
      if (params.color) sp.set("color", params.color);
      if (params.dateFrom) sp.set("dateFrom", params.dateFrom);
      if (params.dateTo) sp.set("dateTo", params.dateTo);
      if (params.limit !== undefined) sp.set("limit", String(params.limit));
      if (params.cursor) sp.set("cursor", params.cursor);
      const qs = sp.toString();
      return requestJson<ListNotesResponse>(`/notes${qs ? `?${qs}` : ""}`, {
        method: "GET",
      });
    },
    getNote(noteId) {
      return requestJson<NoteRecord>(`/notes/${encodeURIComponent(noteId)}`, {
        method: "GET",
      });
    },
    createNote(input) {
      return requestJson<NoteRecord>("/notes", {
        method: "POST",
        body: input,
      });
    },
    patchNote(noteId, input) {
      return requestJson<NoteRecord>(`/notes/${encodeURIComponent(noteId)}`, {
        method: "PATCH",
        body: input,
      });
    },
    updateProtection(noteId, input) {
      return requestJson<NoteRecord>(
        `/notes/${encodeURIComponent(noteId)}/protection`,
        { method: "PUT", body: input },
      );
    },
    withdrawNote(noteId, input) {
      return requestJson<NoteRecord>(
        `/notes/${encodeURIComponent(noteId)}/withdraw`,
        { method: "POST", body: input },
      );
    },
    restoreNote(noteId, input) {
      return requestJson<NoteRecord>(
        `/notes/${encodeURIComponent(noteId)}/restore`,
        { method: "POST", body: input },
      );
    },
    async listDrafts(articleId) {
      const qs = articleId ? `?articleId=${encodeURIComponent(articleId)}` : "";
      const res = await requestJson<{
        readonly items: readonly NoteDraftRecord[];
      }>(`/note-drafts${qs}`, { method: "GET" });
      return res.items;
    },
    getDraft(draftId) {
      return requestJson<NoteDraftRecord>(
        `/note-drafts/${encodeURIComponent(draftId)}`,
        { method: "GET" },
      );
    },
    putDraft(draftId, input) {
      return requestJson<NoteDraftRecord>(
        `/note-drafts/${encodeURIComponent(draftId)}`,
        { method: "PUT", body: input },
      );
    },
    deleteDraft(draftId, expectedDraftRevision) {
      const qs =
        expectedDraftRevision !== undefined
          ? `?expectedDraftRevision=${encodeURIComponent(String(expectedDraftRevision))}`
          : "";
      return requestJson<{ readonly deleted: true; readonly draftId: string }>(
        `/note-drafts/${encodeURIComponent(draftId)}${qs}`,
        { method: "DELETE" },
      );
    },
    listFavorites() {
      return requestJson<FavoritesRecord>("/favorites", { method: "GET" });
    },
    putFavorite(articleId, input) {
      return requestJson<FavoriteResponse>(
        `/favorites/${encodeURIComponent(articleId)}`,
        { method: "PUT", body: input },
      );
    },
    getAllReading() {
      return requestJson<DeviceReadingState>("/reading", { method: "GET" });
    },
    getReading(articleId) {
      return requestJson<ReadingArticleResponse>(
        `/reading/${encodeURIComponent(articleId)}`,
        { method: "GET" },
      );
    },
    putReading(articleId, input) {
      return requestJson<ReadingArticleResponse>(
        `/reading/${encodeURIComponent(articleId)}`,
        { method: "PUT", body: input },
      );
    },
    getRecent(limit = 100) {
      return requestJson<RecentResponse>(
        `/recent?limit=${encodeURIComponent(String(limit))}`,
        { method: "GET" },
      );
    },
  };
}
