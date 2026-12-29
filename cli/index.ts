import { isGroveError, type PublicationScopeMode } from "../core/index.js";
import { buildStaticSite } from "../build/index.js";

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
 * Minimal static `grove build` CLI handler (M1-02).
 * Supports: `--library`, `--out`, `--base`, `--scope`, `--root`, `--id`, `--json`.
 */
export async function runGroveCli(argv: readonly string[]): Promise<CliResult> {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    return {
      exitCode: 0,
      stdout:
        "Usage: grove build --library <dir> --out <dir> [--base <path>] [--scope full|category|selected] [--root <categoryPath>]... [--id <articleId>]... [--json]\n",
      stderr: "",
    };
  }
  if (cmd !== "build") {
    return {
      exitCode: 2,
      stdout: "",
      stderr: `Unsupported command '${cmd}'. M1 implements static 'build' only.\n`,
    };
  }

  let libraryDir = "";
  let outDir = "";
  let basePath = "/";
  let mode: PublicationScopeMode = "full";
  const roots: string[] = [];
  const memberArticleIds: string[] = [];
  let json = false;

  try {
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--library") {
        libraryDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--out") {
        outDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--base") {
        basePath = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--scope") {
        const val = readFlagValue(argv, i, arg);
        if (val !== "full" && val !== "category" && val !== "selected") {
          throw new Error(
            `Invalid --scope '${val}' (expected full|category|selected)`,
          );
        }
        mode = val;
        i++;
      } else if (arg === "--root") {
        roots.push(readFlagValue(argv, i, arg));
        i++;
      } else if (arg === "--id") {
        memberArticleIds.push(readFlagValue(argv, i, arg));
        i++;
      } else if (arg === "--json") {
        json = true;
      } else {
        throw new Error(`Unknown flag '${arg}'`);
      }
    }

    if (!libraryDir || !outDir) {
      throw new Error("Both --library <dir> and --out <dir> are required");
    }

    const result = await buildStaticSite({
      libraryDir,
      outDir,
      basePath,
      mode,
      ...(roots.length > 0 ? { roots } : {}),
      ...(memberArticleIds.length > 0 ? { memberArticleIds } : {}),
    });

    if (json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(result, null, 2) + "\n",
        stderr: "",
      };
    }
    return {
      exitCode: 0,
      stdout: `Built ${result.libraryId} (${result.mode}, ${result.articleCount} articles, ${result.categoryCount} categories) -> ${result.outDir}\n`,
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
