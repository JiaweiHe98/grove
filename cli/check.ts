import { isGroveError } from "../core/index.js";
import { checkKnowledgeLibrary, type CheckScope } from "../content/index.js";

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error(`Missing value for flag ${flag}`);
  }
  return next;
}

/**
 * Runs `grove check --library <dir> --scope published|proposed|draft [--json]`.
 * Exits 0 when zero blockers are found, 1 on any blocker or invalid arguments.
 */
export function runCheckCommand(argv: readonly string[]): CliResult {
  let libraryDir = "";
  let scope: CheckScope = "published";
  let json = false;

  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--library") {
        libraryDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--scope") {
        const val = readFlagValue(argv, i, arg);
        if (val !== "published" && val !== "proposed" && val !== "draft") {
          throw new Error(
            `Invalid --scope '${val}' (expected published|proposed|draft)`,
          );
        }
        scope = val;
        i++;
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--help" || arg === "-h") {
        return {
          exitCode: 0,
          stdout:
            "Usage: grove check --library <dir> [--scope published|proposed|draft] [--json]\n",
          stderr: "",
        };
      } else {
        throw new Error(`Unknown flag '${arg}'`);
      }
    }

    if (!libraryDir) {
      throw new Error("Flag --library <dir> is required");
    }

    const result = checkKnowledgeLibrary({ libraryDir, scope });
    if (json) {
      return {
        exitCode: result.ok ? 0 : 1,
        stdout: JSON.stringify(result, null, 2) + "\n",
        stderr: "",
      };
    }

    const lines: string[] = [
      `Checked ${String(result.checkedArticles)} articles in '${scope}' scope (${String(result.blockers.length)} blockers, ${String(result.warnings.length)} warnings)`,
    ];
    for (const w of result.warnings) {
      lines.push(
        `WARNING [${w.code}] ${w.path ? `${w.path}: ` : ""}${w.message}`,
      );
    }
    for (const b of result.blockers) {
      lines.push(
        `BLOCKER [${b.code}] ${b.path ? `${b.path}: ` : ""}${b.message}`,
      );
    }
    return {
      exitCode: result.ok ? 0 : 1,
      stdout: lines.join("\n") + "\n",
      stderr: "",
    };
  } catch (err) {
    const message = isGroveError(err)
      ? `${err.code}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
    if (json) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: JSON.stringify({ error: message }) + "\n",
      };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${message}\n`,
    };
  }
}
