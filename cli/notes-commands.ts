import { readFileSync } from "node:fs";
import {
  GROVE_ERROR_CODES,
  GroveError,
  isGroveError,
  type NoteCategory,
} from "../core/index.js";
import { checkKnowledgeLibrary } from "../content/index.js";
import {
  NotesWorkflowService,
  WorkflowError,
  getActiveBinding,
  knowledgeConfigSchema,
  noteCategorySchema,
  readJsonFile,
  resolveGroveHome,
} from "../personal/index.js";
import { join, resolve } from "node:path";

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const SUPPORTED_SUBCOMMANDS = [
  "queue",
  "read",
  "begin",
  "commit",
  "archive",
  "resume",
  "snapshot",
] as const;

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_NOTE,
      message: `Missing value for flag ${flag}`,
    });
  }
  return next;
}

function parsePositiveInt(raw: string, flag: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_NOTE,
      message: `Flag ${flag} must be a positive integer`,
    });
  }
  return num;
}

function parseNonNegativeInt(raw: string, flag: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_NOTE,
      message: `Flag ${flag} must be a non-negative integer`,
    });
  }
  return num;
}

function parseCategory(raw: string): NoteCategory {
  const parsed = noteCategorySchema.safeParse(raw);
  if (!parsed.success) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_NOTE,
      message: "Invalid note category flag value",
    });
  }
  return parsed.data;
}

function parseIsolatedFileSpec(spec: string): {
  readonly relPath: string;
  readonly content: Buffer;
} {
  const eqIdx = spec.indexOf("=");
  if (eqIdx <= 0 || eqIdx === spec.length - 1) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_PATH,
      message: "Expected --file <relPath>=<sourceFile>",
    });
  }
  const relPath = spec.slice(0, eqIdx);
  const srcPath = spec.slice(eqIdx + 1);
  let content: Buffer;
  try {
    content = readFileSync(resolve(srcPath));
  } catch {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_PATH,
      message: "Unable to read source file provided to --file",
    });
  }
  return { relPath, content };
}

function resolveWorkflowContext(opts: {
  readonly libraryDir?: string | undefined;
  readonly personalDir?: string | undefined;
  readonly libraryId?: string | undefined;
  readonly groveHomeOverride?: string | undefined;
}): {
  readonly groveHome: string;
  readonly libraryId: string;
  readonly knowledgeRoot: string;
  readonly personalRoot: string;
} {
  const groveHome = resolveGroveHome(opts.groveHomeOverride);

  if (opts.libraryId !== undefined && (!opts.libraryDir || !opts.personalDir)) {
    const binding = getActiveBinding(opts.libraryId, groveHome);
    if (binding === undefined || binding.personalRoot === undefined) {
      throw new WorkflowError({
        status: 403,
        code: GROVE_ERROR_CODES.INVALID_BINDING,
        message: "No active personal binding found for requested libraryId",
      });
    }
    return {
      groveHome,
      libraryId: binding.libraryId,
      knowledgeRoot: binding.knowledgeRoot,
      personalRoot: binding.personalRoot,
    };
  }

  if (!opts.libraryDir || !opts.personalDir) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_BINDING,
      message:
        "Specify --library <dir> --personal <dir> or a bound --library-id <id>",
    });
  }

  const knowledgeRoot = resolve(opts.libraryDir);
  const personalRoot = resolve(opts.personalDir);
  let rawCfg: unknown;
  try {
    rawCfg = readJsonFile(join(knowledgeRoot, "knowledge.config.json"));
  } catch {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_BINDING,
      message: "Malformed or missing knowledge.config.json",
    });
  }
  const parsed = knowledgeConfigSchema.safeParse(rawCfg);
  if (!parsed.success) {
    throw new WorkflowError({
      status: 400,
      code: GROVE_ERROR_CODES.INVALID_BINDING,
      message: "Unsupported or invalid knowledge.config.json format",
    });
  }
  if (
    opts.libraryId !== undefined &&
    parsed.data.libraryId !== opts.libraryId
  ) {
    throw new WorkflowError({
      status: 403,
      code: GROVE_ERROR_CODES.INVALID_BINDING,
      message: "Provided --library-id does not match library configuration",
    });
  }
  return {
    groveHome,
    libraryId: parsed.data.libraryId,
    knowledgeRoot,
    personalRoot,
  };
}

function formatSafeError(err: unknown, json: boolean): CliResult {
  let status = 500;
  let code: GroveError["code"] = GROVE_ERROR_CODES.PERSISTENCE_ERROR;
  let message = "Restricted notes operation failed";
  let disposition: "parked-for-user-only" | undefined;
  let stage: string | undefined;

  if (err instanceof WorkflowError) {
    status = err.status;
    code = err.code;
    message = err.message;
    disposition = err.disposition;
    stage = err.stage;
  } else if (isGroveError(err)) {
    status =
      err.code === GROVE_ERROR_CODES.FORBIDDEN ||
      err.code === GROVE_ERROR_CODES.INVALID_BINDING
        ? 403
        : err.code === GROVE_ERROR_CODES.GRANT_INVALIDATED ||
            err.code === GROVE_ERROR_CODES.OPERATION_CONFLICT ||
            err.code === GROVE_ERROR_CODES.OPERATION_PARKED ||
            err.code === GROVE_ERROR_CODES.UNCERTAIN_STATE
          ? 409
          : err.code === GROVE_ERROR_CODES.PERSISTENCE_ERROR
            ? 500
            : 400;
    code = err.code;
    message = err.message;
  }

  if (json) {
    return {
      exitCode: 1,
      stdout: "",
      stderr:
        JSON.stringify({
          error: {
            status,
            code,
            message,
            ...(disposition !== undefined ? { disposition } : {}),
            ...(stage !== undefined ? { stage } : {}),
          },
        }) + "\n",
    };
  }
  return {
    exitCode: 1,
    stdout: "",
    stderr: `Error [${code}]: ${message}\n`,
  };
}

/**
 * Restricted CLI handler for `grove notes <queue|read|begin|commit|archive|resume|snapshot>`.
 * Never prints note bodies on failure, never prints absolute filesystem paths,
 * and validates isolated knowledge edits with `checkKnowledgeLibrary` before commit.
 */
export async function runNotesCommand(
  argv: readonly string[],
): Promise<CliResult> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    return {
      exitCode: 0,
      stdout:
        [
          "Usage:",
          "  grove notes queue --library <dir> --personal <dir> [--batch <id>] [--category <cat>] [--article <id>] [--explicit-note <id>] [--grove-home <dir>] [--json]",
          "  grove notes read --library <dir> --personal <dir> --note <id> --revision <n> --grant <id> [--grove-home <dir>] [--json]",
          "  grove notes begin --library <dir> --personal <dir> --operation <id> --note <id> --revision <n> --grant <id> --batch <id> [--mode edit|reply] [--file <rel>=<src>]... [--stage-edit] [--grove-home <dir>] [--json]",
          "  grove notes commit --library <dir> --personal <dir> --operation <id> --note <id> --batch <id> [--grove-home <dir>] [--json]",
          "  grove notes archive --library <dir> --personal <dir> --operation <id> --note <id> --summary <text> [--grove-home <dir>] [--json]",
          "  grove notes resume --library <dir> --personal <dir> --operation <id> --note <id> [--summary <text>] [--grove-home <dir>] [--json]",
          "  grove notes snapshot --library <dir> --personal <dir> [--cutoff-ms <epochMs>] [--grove-home <dir>] [--json]",
        ].join("\n") + "\n",
      stderr: "",
    };
  }

  let json = false;
  try {
    if (
      !SUPPORTED_SUBCOMMANDS.includes(
        sub as (typeof SUPPORTED_SUBCOMMANDS)[number],
      )
    ) {
      return {
        exitCode: 2,
        stdout: "",
        stderr: `Unsupported notes subcommand '${sub}'. Supported: ${SUPPORTED_SUBCOMMANDS.join(", ")}.\n`,
      };
    }

    let libraryDir: string | undefined;
    let personalDir: string | undefined;
    let libraryId: string | undefined;
    let groveHomeOverride: string | undefined;
    let batchId: string | undefined;
    let category: NoteCategory | undefined;
    let articleId: string | undefined;
    let explicitNoteId: string | undefined;
    let noteId: string | undefined;
    let expectedRevision: number | undefined;
    let grantId: string | undefined;
    let operationId: string | undefined;
    let mode: "edit" | "reply" | undefined;
    let summary: string | undefined;
    let cutoffMs: number | undefined;
    let stageEditOnly = false;
    const fileSpecs: string[] = [];

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--library") {
        libraryDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--personal") {
        personalDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--library-id") {
        libraryId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--grove-home") {
        groveHomeOverride = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--batch") {
        batchId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--category") {
        category = parseCategory(readFlagValue(argv, i, arg));
        i++;
      } else if (arg === "--article") {
        articleId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--explicit-note") {
        explicitNoteId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--note") {
        noteId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--revision") {
        expectedRevision = parsePositiveInt(readFlagValue(argv, i, arg), arg);
        i++;
      } else if (arg === "--grant") {
        grantId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--operation") {
        operationId = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--mode") {
        const val = readFlagValue(argv, i, arg);
        if (val !== "edit" && val !== "reply") {
          throw new WorkflowError({
            status: 400,
            code: GROVE_ERROR_CODES.INVALID_NOTE,
            message: "Flag --mode must be edit or reply",
          });
        }
        mode = val;
        i++;
      } else if (arg === "--summary") {
        summary = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--cutoff-ms") {
        cutoffMs = parseNonNegativeInt(readFlagValue(argv, i, arg), arg);
        i++;
      } else if (arg === "--file") {
        fileSpecs.push(readFlagValue(argv, i, arg));
        i++;
      } else if (arg === "--stage-edit") {
        stageEditOnly = true;
      } else if (arg === "--json") {
        json = true;
      } else {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: `Unknown flag '${arg}'`,
        });
      }
    }

    const ctx = resolveWorkflowContext({
      libraryDir,
      personalDir,
      libraryId,
      groveHomeOverride,
    });
    const svc = new NotesWorkflowService({
      groveHome: ctx.groveHome,
      libraryId: ctx.libraryId,
      knowledgeRoot: ctx.knowledgeRoot,
      personalRoot: ctx.personalRoot,
    });

    if (sub === "queue") {
      const result = await svc.queue({
        ...(batchId !== undefined ? { batchId } : {}),
        ...(category !== undefined ? { category } : {}),
        ...(articleId !== undefined ? { articleId } : {}),
        ...(explicitNoteId !== undefined ? { explicitNoteId } : {}),
      });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `Queued ${String(result.items.length)} eligible note(s) for batch ${result.batchId}\n`,
        stderr: "",
      };
    }

    if (sub === "read") {
      if (!noteId || expectedRevision === undefined || !grantId) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: "--note, --revision, and --grant are required",
        });
      }
      const result = await svc.read({ noteId, expectedRevision, grantId });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `${result.note.noteId} rev ${String(result.note.revision)} (${result.note.category})\n`,
        stderr: "",
      };
    }

    if (sub === "begin") {
      if (!operationId || !noteId) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: "--operation and --note are required",
        });
      }
      const isolatedFiles: Record<string, Buffer> = {};
      for (const spec of fileSpecs) {
        const parsed = parseIsolatedFileSpec(spec);
        isolatedFiles[parsed.relPath] = parsed.content;
      }
      if (stageEditOnly) {
        const result = await svc.stageIsolatedEdit({
          operationId,
          noteId,
          isolatedFiles,
        });
        return {
          exitCode: 0,
          stdout: json
            ? JSON.stringify(result, null, 2) + "\n"
            : `Staged isolated edit for ${result.operationId} (${result.stage})\n`,
          stderr: "",
        };
      }
      if (expectedRevision === undefined || !grantId || !batchId) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message:
            "--operation, --note, --revision, --grant, and --batch are required",
        });
      }
      const result = await svc.begin({
        operationId,
        noteId,
        expectedRevision,
        grantId,
        batchId,
        ...(mode !== undefined ? { mode } : {}),
        ...(fileSpecs.length > 0 ? { isolatedFiles } : {}),
      });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `Operation ${result.operationId} stage=${result.stage}\n`,
        stderr: "",
      };
    }

    if (sub === "commit") {
      if (!operationId || !noteId || !batchId) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: "--operation, --note, and --batch are required",
        });
      }
      const result = await svc.commit({
        operationId,
        noteId,
        batchId,
        validateIsolatedKnowledge: (isolatedRoot) => {
          const check = checkKnowledgeLibrary({
            libraryDir: isolatedRoot,
            scope: "published",
          });
          if (!check.ok) {
            throw new WorkflowError({
              status: 400,
              code: GROVE_ERROR_CODES.INVALID_NOTE,
              message: `Isolated knowledge validation failed with ${String(check.blockers.length)} blocker(s)`,
            });
          }
        },
      });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `Committed batch ${result.batchId} (${result.commitRef})\n`,
        stderr: "",
      };
    }

    if (sub === "archive") {
      if (!operationId || !noteId || !summary) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: "--operation, --note, and --summary are required",
        });
      }
      const result = await svc.archive({
        operationId,
        noteId,
        resultSummary: summary,
      });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `Archived ${result.noteId} (operation ${result.operationId})\n`,
        stderr: "",
      };
    }

    if (sub === "resume") {
      if (!operationId || !noteId) {
        throw new WorkflowError({
          status: 400,
          code: GROVE_ERROR_CODES.INVALID_NOTE,
          message: "--operation and --note are required",
        });
      }
      const result = await svc.resume({
        operationId,
        noteId,
        ...(summary !== undefined ? { resultSummary: summary } : {}),
      });
      return {
        exitCode: 0,
        stdout: json
          ? JSON.stringify(result, null, 2) + "\n"
          : `Resumed ${result.operationId} stage=${result.stage}\n`,
        stderr: "",
      };
    }

    // sub === "snapshot"
    const receipt = await svc.snapshot(
      cutoffMs !== undefined ? { cutoffMs } : undefined,
    );
    return {
      exitCode: 0,
      stdout: json
        ? JSON.stringify(receipt, null, 2) + "\n"
        : `Snapshot added=${String(receipt.added)} updated=${String(receipt.updated)} archived=${String(receipt.archived)} commitId=${receipt.commitId}\n`,
      stderr: "",
    };
  } catch (err) {
    return formatSafeError(err, json);
  }
}
