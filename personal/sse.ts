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

/**
 * Manages same-origin SSE streams pushing only non-private lifecycle events.
 */
export class SseHub {
  private readonly clients = new Set<SseClient>();

  get clientCount(): number {
    return this.clients.size;
  }

  register(input: {
    readonly res: ServerResponse;
    readonly bindingId: string;
    readonly libraryId: string;
    readonly buildId: string;
    readonly scopeId: string;
  }): () => void {
    const client: SseClient = {
      res: input.res,
      bindingId: input.bindingId,
      libraryId: input.libraryId,
    };
    this.clients.add(client);

    const cleanup = (): void => {
      this.clients.delete(client);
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
      input.res.write(readyChunk);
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
