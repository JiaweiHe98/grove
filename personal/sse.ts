import type { ServerResponse } from "node:http";
import type { SseLifecycleEvent } from "../core/index.js";

interface SseClient {
  readonly res: ServerResponse;
  readonly bindingId: string;
  readonly libraryId: string;
}

function serializeLifecycleEvent(event: SseLifecycleEvent): string {
  switch (event.type) {
    case "ready": {
      const payload = {
        type: "ready",
        bindingId: event.bindingId,
        libraryId: event.libraryId,
        buildId: event.buildId,
        scopeId: event.scopeId,
      };
      return `event: ready\ndata: ${JSON.stringify(payload)}\n\n`;
    }
    case "build-ready": {
      const payload = {
        type: "build-ready",
        bindingId: event.bindingId,
        libraryId: event.libraryId,
        buildId: event.buildId,
        scopeId: event.scopeId,
        changedArticleIds: [...event.changedArticleIds],
      };
      return `event: build-ready\ndata: ${JSON.stringify(payload)}\n\n`;
    }
    case "build-error": {
      const payload = {
        type: "build-error",
        bindingId: event.bindingId,
        libraryId: event.libraryId,
        code: event.code,
        message: event.message,
      };
      return `event: build-error\ndata: ${JSON.stringify(payload)}\n\n`;
    }
    case "binding-revoked": {
      const payload = {
        type: "binding-revoked",
        bindingId: event.bindingId,
        libraryId: event.libraryId,
        reason: event.reason,
      };
      return `event: binding-revoked\ndata: ${JSON.stringify(payload)}\n\n`;
    }
  }
}

export interface SseHubOptions {
  readonly maxClients?: number;
  readonly heartbeatIntervalMs?: number;
}

const DEFAULT_MAX_SSE_CLIENTS = 32;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;

/**
 * Manages same-origin SSE streams pushing only non-private lifecycle events.
 * Enforces a bounded client cap and periodic `: keepalive` heartbeats so
 * half-open sockets are detected and cleaned up.
 */
export class SseHub {
  private readonly clients = new Set<SseClient>();
  private readonly maxClients: number;
  private readonly heartbeatIntervalMs: number;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: SseHubOptions = {}) {
    this.maxClients = Math.max(
      1,
      options.maxClients ?? DEFAULT_MAX_SSE_CLIENTS,
    );
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get hasActiveHeartbeat(): boolean {
    return this.heartbeatTimer !== null;
  }

  private pruneClosedClients(): void {
    for (const client of [...this.clients]) {
      if (client.res.writableEnded || client.res.destroyed) {
        this.clients.delete(client);
      }
    }
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer !== null || this.heartbeatIntervalMs <= 0) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  sendHeartbeat(): void {
    for (const client of [...this.clients]) {
      if (client.res.writableEnded || client.res.destroyed) {
        this.clients.delete(client);
        continue;
      }
      try {
        client.res.write(": keepalive\n\n");
      } catch {
        this.clients.delete(client);
      }
    }
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  register(input: {
    readonly res: ServerResponse;
    readonly bindingId: string;
    readonly libraryId: string;
    readonly buildId: string;
    readonly scopeId: string;
  }): () => void {
    this.pruneClosedClients();

    while (this.clients.size >= this.maxClients) {
      const oldest = this.clients.values().next().value;
      if (!oldest) break;
      this.clients.delete(oldest);
      try {
        if (!oldest.res.writableEnded && !oldest.res.destroyed) {
          oldest.res.end();
        }
      } catch {
        // Ignore close errors on evicted client.
      }
    }

    const client: SseClient = {
      res: input.res,
      bindingId: input.bindingId,
      libraryId: input.libraryId,
    };
    this.clients.add(client);
    this.ensureHeartbeat();

    const cleanup = (): void => {
      this.clients.delete(client);
      if (this.clients.size === 0) {
        this.stopHeartbeat();
      }
    };
    input.res.once("close", cleanup);
    input.res.once("error", cleanup);

    const readyChunk = serializeLifecycleEvent({
      type: "ready",
      bindingId: input.bindingId,
      libraryId: input.libraryId,
      buildId: input.buildId,
      scopeId: input.scopeId,
    });
    if (!input.res.writableEnded && !input.res.destroyed) {
      try {
        input.res.write(readyChunk);
      } catch {
        cleanup();
      }
    }

    return cleanup;
  }

  broadcast(event: SseLifecycleEvent): void {
    const chunk = serializeLifecycleEvent(event);
    for (const client of [...this.clients]) {
      if (client.res.writableEnded || client.res.destroyed) {
        this.clients.delete(client);
        continue;
      }
      try {
        client.res.write(chunk);
      } catch {
        this.clients.delete(client);
      }
    }
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  revokeAll(bindingId: string, libraryId: string, reason = "rebound"): void {
    const chunk = serializeLifecycleEvent({
      type: "binding-revoked",
      bindingId,
      libraryId,
      reason,
    });
    const open = [...this.clients];
    this.clients.clear();
    this.stopHeartbeat();
    for (const client of open) {
      if (client.res.writableEnded || client.res.destroyed) {
        continue;
      }
      try {
        client.res.write(chunk);
        client.res.end();
      } catch {
        // Ignore broken client socket on shutdown/revocation.
      }
    }
  }

  closeAll(): void {
    const open = [...this.clients];
    this.clients.clear();
    this.stopHeartbeat();
    for (const client of open) {
      if (client.res.writableEnded || client.res.destroyed) {
        continue;
      }
      try {
        client.res.end();
      } catch {
        // Ignore close errors.
      }
    }
  }
}
