import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  isGroveError,
  type DeviceBindingRecord,
} from "../core/index.js";
import { buildStaticSite, type BuildStaticSiteResult } from "../build/index.js";
import {
  DEFAULT_PORT,
  bindLibrary,
  createPersonalServer,
  getLibraryPreviewDir,
  resolveGroveHome,
  type PersonalServer,
} from "../personal/index.js";
import { buildPersonalReaderAssets } from "./personal-assets.js";

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface StartedGroveService {
  readonly binding: DeviceBindingRecord;
  readonly buildResult: BuildStaticSiteResult;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly allowedCidrs: readonly string[];
  readonly allowedOrigins: readonly string[];
  readonly server: PersonalServer;
  triggerRebuild(): Promise<void>;
  close(): Promise<void>;
}

export interface StartCommandOptions {
  readonly signal?: AbortSignal;
  readonly onReady?: (handle: StartedGroveService) => Promise<void> | void;
}

interface ParsedPersonalFlags {
  libraryDir: string;
  personalDir: string | undefined;
  port: number | undefined;
  host: string | undefined;
  allowedCidrs: string[];
  allowedOrigins: string[];
  groveHome: string | undefined;
  json: boolean;
  noWatch: boolean;
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Missing value for flag ${flag}`,
      { field: flag },
    );
  }
  return next;
}

function splitCommaList(raw: string): string[] {
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parsePersonalFlags(
  argv: readonly string[],
  allowStartNetworkFlags: boolean,
): ParsedPersonalFlags {
  let libraryDir = "";
  let personalDir: string | undefined;
  let port: number | undefined;
  let host: string | undefined;
  const allowedCidrs: string[] = [];
  const allowedOrigins: string[] = [];
  let groveHome: string | undefined;
  let json = false;
  let noWatch = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--library") {
      libraryDir = readFlagValue(argv, i, arg);
      i++;
    } else if (arg === "--personal") {
      personalDir = readFlagValue(argv, i, arg);
      i++;
    } else if (arg === "--port") {
      const raw = readFlagValue(argv, i, arg);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
        throw new GroveError(
          GROVE_ERROR_CODES.INVALID_BINDING,
          "Port must be an integer between 1024 and 65535",
          { field: "port" },
        );
      }
      port = parsed;
      i++;
    } else if (allowStartNetworkFlags && arg === "--host") {
      host = readFlagValue(argv, i, arg);
      i++;
    } else if (allowStartNetworkFlags && arg === "--allowed-cidr") {
      allowedCidrs.push(...splitCommaList(readFlagValue(argv, i, arg)));
      i++;
    } else if (allowStartNetworkFlags && arg === "--allowed-origin") {
      allowedOrigins.push(...splitCommaList(readFlagValue(argv, i, arg)));
      i++;
    } else if (arg === "--grove-home") {
      groveHome = readFlagValue(argv, i, arg);
      i++;
    } else if (arg === "--json") {
      json = true;
    } else if (allowStartNetworkFlags && arg === "--no-watch") {
      noWatch = true;
    } else {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_BINDING,
        `Unknown flag '${arg}'`,
      );
    }
  }

  if (!libraryDir) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "--library <dir> is required",
      { field: "libraryDir" },
    );
  }

  return {
    libraryDir,
    personalDir,
    port,
    host,
    allowedCidrs,
    allowedOrigins,
    groveHome,
    json,
    noWatch,
  };
}

function formatCliError(err: unknown, json: boolean): CliResult {
  const code = isGroveError(err)
    ? err.code
    : GROVE_ERROR_CODES.PERSISTENCE_ERROR;
  const message = isGroveError(err)
    ? err.message
    : err instanceof Error
      ? err.message
      : String(err);
  if (json) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: JSON.stringify({ error: { code, message } }) + "\n",
    };
  }
  return {
    exitCode: 1,
    stdout: "",
    stderr: `Error [${code}]: ${message}\n`,
  };
}

/**
 * Programmatic handler for the bind subcommand.
 * Validates library/personal roots read-only and persists a fresh bindingId.
 */
export async function runBindCommand(
  argv: readonly string[],
): Promise<CliResult> {
  let json = false;
  try {
    const flags = parsePersonalFlags(argv, false);
    json = flags.json;

    const binding = await bindLibrary({
      libraryDir: flags.libraryDir,
      ...(flags.personalDir !== undefined
        ? { personalDir: flags.personalDir }
        : {}),
      port: flags.port ?? DEFAULT_PORT,
      ...(flags.groveHome !== undefined ? { groveHome: flags.groveHome } : {}),
    });

    const summary = {
      bindingId: binding.bindingId,
      libraryId: binding.libraryId,
      mode: binding.mode,
      port: binding.port,
      updatedAt: binding.updatedAt,
    };

    if (json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(summary, null, 2) + "\n",
        stderr: "",
      };
    }
    return {
      exitCode: 0,
      stdout: `Bound ${binding.libraryId} (${binding.mode}, port ${binding.port}, binding ${binding.bindingId})\n`,
      stderr: "",
    };
  } catch (err) {
    return formatCliError(err, json);
  }
}

/**
 * Builds preview output into $GROVE_HOME/libraries/{libraryId}/preview/, starts
 * the loopback Fastify personal server, and optionally watches content/ with
 * debounced rebuilds pushing build-ready / build-error events over SSE.
 */
export async function startGroveService(flags: {
  readonly libraryDir: string;
  readonly personalDir?: string;
  readonly port?: number;
  readonly host?: string;
  readonly allowedCidrs?: readonly string[];
  readonly allowedOrigins?: readonly string[];
  readonly groveHome?: string;
  readonly noWatch?: boolean;
}): Promise<StartedGroveService> {
  const groveHome = resolveGroveHome(flags.groveHome);
  const binding = await bindLibrary({
    libraryDir: flags.libraryDir,
    ...(flags.personalDir !== undefined
      ? { personalDir: flags.personalDir }
      : {}),
    port: flags.port ?? DEFAULT_PORT,
    groveHome,
  });

  const previewDir = getLibraryPreviewDir(groveHome, binding.libraryId);
  const buildResult = await buildStaticSite({
    libraryDir: binding.knowledgeRoot,
    outDir: previewDir,
    mode: "full",
  });

  const personalAssets =
    binding.mode === "personal" ? await buildPersonalReaderAssets() : undefined;

  const server = createPersonalServer({
    binding,
    buildId: buildResult.buildId,
    scopeId: buildResult.scopeId,
    groveHome,
    staticDir: previewDir,
    ...(flags.host !== undefined ? { host: flags.host } : {}),
    ...(flags.allowedCidrs !== undefined && flags.allowedCidrs.length > 0
      ? { allowedCidrs: flags.allowedCidrs }
      : {}),
    ...(flags.allowedOrigins !== undefined && flags.allowedOrigins.length > 0
      ? { allowedOrigins: flags.allowedOrigins }
      : {}),
    ...(personalAssets !== undefined ? { personalAssets } : {}),
  });

  const listened = await server.listen();

  let watcher: FSWatcher | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let rebuilding = false;
  let pendingRebuild = false;
  let closed = false;

  const runRebuild = async (): Promise<void> => {
    if (closed) return;
    if (rebuilding) {
      pendingRebuild = true;
      return;
    }
    rebuilding = true;
    try {
      const nextBuild = await buildStaticSite({
        libraryDir: binding.knowledgeRoot,
        outDir: previewDir,
        mode: "full",
      });
      if (!closed) {
        server.updateBuildMeta({
          buildId: nextBuild.buildId,
          scopeId: nextBuild.scopeId,
          changedArticleIds: [],
          staticDir: previewDir,
        });
      }
    } catch (err) {
      if (!closed) {
        const code = isGroveError(err) ? err.code : "BUILD_FAILED";
        const message = isGroveError(err)
          ? err.message
          : "Incremental preview rebuild failed; previous preview preserved";
        server.reportBuildError(code, message);
      }
    } finally {
      rebuilding = false;
      if (pendingRebuild && !closed) {
        pendingRebuild = false;
        void runRebuild();
      }
    }
  };

  if (!flags.noWatch) {
    const contentDir = join(binding.knowledgeRoot, "content");
    if (existsSync(contentDir)) {
      watcher = watch(
        contentDir,
        { recursive: true },
        (_eventType, filename) => {
          if (closed) return;
          if (filename && /(^|[/\\])\./.test(filename)) return;
          if (debounceTimer !== undefined) {
            clearTimeout(debounceTimer);
          }
          debounceTimer = setTimeout(() => {
            debounceTimer = undefined;
            void runRebuild();
          }, 150);
        },
      );
    }
  }

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    watcher?.close();
    await server.close();
  };

  return {
    binding,
    buildResult,
    url: listened.url,
    host: listened.host,
    port: listened.port,
    allowedCidrs: server.networkPolicy.allowedCidrs,
    allowedOrigins: server.networkPolicy.allowedOrigins,
    server,
    triggerRebuild: runRebuild,
    close,
  };
}

/**
 * Programmatic handler for the start subcommand.
 * When options.onReady or options.signal is supplied, shuts down cleanly once
 * the callback completes or the signal aborts; otherwise stays running until
 * SIGINT or SIGTERM.
 */
export async function runStartCommand(
  argv: readonly string[],
  options?: StartCommandOptions,
): Promise<CliResult> {
  let json = false;
  try {
    const flags = parsePersonalFlags(argv, true);
    json = flags.json;

    const handle = await startGroveService({
      libraryDir: flags.libraryDir,
      ...(flags.personalDir !== undefined
        ? { personalDir: flags.personalDir }
        : {}),
      port: flags.port ?? DEFAULT_PORT,
      ...(flags.host !== undefined ? { host: flags.host } : {}),
      ...(flags.allowedCidrs.length > 0
        ? { allowedCidrs: flags.allowedCidrs }
        : {}),
      ...(flags.allowedOrigins.length > 0
        ? { allowedOrigins: flags.allowedOrigins }
        : {}),
      ...(flags.groveHome !== undefined ? { groveHome: flags.groveHome } : {}),
      noWatch: flags.noWatch,
    });

    try {
      if (options?.onReady !== undefined) {
        await options.onReady(handle);
      } else if (options?.signal !== undefined) {
        if (!options.signal.aborted) {
          await new Promise<void>((resolveWait) => {
            options.signal!.addEventListener("abort", () => resolveWait(), {
              once: true,
            });
          });
        }
      } else {
        await new Promise<void>((resolveWait) => {
          const onStop = (): void => {
            process.off("SIGINT", onStop);
            process.off("SIGTERM", onStop);
            resolveWait();
          };
          process.on("SIGINT", onStop);
          process.on("SIGTERM", onStop);
        });
      }
    } finally {
      await handle.close();
    }

    const summary = {
      bindingId: handle.binding.bindingId,
      libraryId: handle.binding.libraryId,
      mode: handle.binding.mode,
      url: handle.url,
      host: handle.host,
      port: handle.port,
      allowedCidrs: handle.allowedCidrs,
      allowedOrigins: handle.allowedOrigins,
      buildId: handle.buildResult.buildId,
      scopeId: handle.buildResult.scopeId,
      watching: !flags.noWatch,
    };

    if (json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(summary, null, 2) + "\n",
        stderr: "",
      };
    }
    return {
      exitCode: 0,
      stdout: `Serving ${summary.libraryId} (${summary.mode}) at ${summary.url} (binding ${summary.bindingId})\n`,
      stderr: "",
    };
  } catch (err) {
    return formatCliError(err, json);
  }
}
