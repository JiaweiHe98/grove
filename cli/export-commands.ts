import { isGroveError, type PublicationScopeMode } from "../core/index.js";
import { exportStaticPackage } from "../build/index.js";

export interface ExportCliResult {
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

export async function runExportCommand(
  argv: readonly string[],
): Promise<ExportCliResult> {
  if (argv.includes("--help") || argv.includes("-h")) {
    return {
      exitCode: 0,
      stdout:
        [
          "Usage:",
          "  grove export --library <dir> --out <dir> --scope full|category|selected [--root <categoryPath>]... [--id <articleId>]... [--base <path>] [--grove-home <dir>] [--variant <articleId>=<revision>]... [--no-variants] [--approve-candidate <sha256:...>] [--json]",
        ].join("\n") + "\n",
      stderr: "",
    };
  }

  let libraryDir = "";
  let outDir = "";
  let mode: PublicationScopeMode | "" = "";
  let basePath = "/";
  let groveHome: string | undefined;
  let useVariants = true;
  let approveCandidateDigest: string | undefined;
  let json = false;
  const roots: string[] = [];
  const memberArticleIds: string[] = [];
  const variantRevisions: Record<string, string> = {};

  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--library") {
        libraryDir = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--out") {
        outDir = readFlagValue(argv, i, arg);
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
      } else if (arg === "--base") {
        basePath = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--grove-home") {
        groveHome = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--variant") {
        const pair = readFlagValue(argv, i, arg);
        const eq = pair.indexOf("=");
        if (eq <= 0 || eq === pair.length - 1) {
          throw new Error(
            `Invalid --variant '${pair}' (expected <articleId>=<revision>)`,
          );
        }
        variantRevisions[pair.slice(0, eq)] = pair.slice(eq + 1);
        i++;
      } else if (arg === "--no-variants") {
        useVariants = false;
      } else if (arg === "--approve-candidate") {
        approveCandidateDigest = readFlagValue(argv, i, arg);
        i++;
      } else if (arg === "--json") {
        json = true;
      } else {
        throw new Error(`Unknown flag '${arg}'`);
      }
    }

    if (!libraryDir || !outDir || !mode) {
      throw new Error(
        "Flags --library <dir>, --out <dir>, and --scope full|category|selected are required",
      );
    }

    const result = await exportStaticPackage({
      libraryDir,
      outDir,
      mode,
      basePath,
      useVariants,
      ...(roots.length > 0 ? { roots } : {}),
      ...(memberArticleIds.length > 0 ? { memberArticleIds } : {}),
      ...(groveHome !== undefined ? { groveHome } : {}),
      ...(Object.keys(variantRevisions).length > 0 ? { variantRevisions } : {}),
      ...(approveCandidateDigest !== undefined
        ? { approveCandidateDigest }
        : {}),
    });

    if (result.status === "delivered") {
      if (json) {
        return {
          exitCode: 0,
          stdout: JSON.stringify(result, null, 2) + "\n",
          stderr: "",
        };
      }
      return {
        exitCode: 0,
        stdout: `Exported ${result.libraryId} (${result.mode}, scope ${result.scopeId}, ${String(result.articleCount)} articles, ${String(result.deliveredFiles.length)} files) -> ${result.outDir}\n`,
        stderr: "",
      };
    }

    if (result.status === "pending-approval") {
      if (json) {
        return {
          exitCode: 3,
          stdout: JSON.stringify(result, null, 2) + "\n",
          stderr: "",
        };
      }
      const reason =
        result.approvalVerification?.detail ?? "Human approval required";
      return {
        exitCode: 3,
        stdout:
          [
            `Pending approval for ${result.libraryId} (${result.mode}, scope ${result.scopeId}).`,
            `Reason: ${reason}`,
            `Candidate digest: ${result.candidate?.candidateDigest ?? "n/a"}`,
            `Candidate files: ${String(result.deliveredFiles.length)}`,
            result.priorTarget.existed
              ? `Prior target preserved (scope: ${result.priorTarget.priorScopeId ?? "unknown"}).`
              : "Target directory not created.",
          ].join("\n") + "\n",
        stderr: "",
      };
    }

    // status === "blocked"
    if (json) {
      return {
        exitCode: 2,
        stdout: JSON.stringify(result, null, 2) + "\n",
        stderr: "",
      };
    }
    const summaryLines = result.leakFindings
      .slice(0, 10)
      .map((f) => `  - [${f.kind}] ${f.location}: ${f.detail}`);
    return {
      exitCode: 2,
      stdout: "",
      stderr:
        [
          `Export blocked for ${result.libraryId} (${result.mode}, scope ${result.scopeId}): ${String(result.leakFindings.length)} scope-leakage finding(s).`,
          ...summaryLines,
        ].join("\n") + "\n",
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
