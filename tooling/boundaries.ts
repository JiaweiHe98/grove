import { existsSync, globSync, readFileSync } from "node:fs";
import { posix, sep } from "node:path";
import ts from "typescript";

export type ModuleName =
  "core" | "content" | "search" | "reader" | "build" | "personal" | "cli";

export type BoundaryViolationKind =
  | "cycle"
  | "forbidden-module-dependency"
  | "private-deep-import"
  | "forbidden-core-import"
  | "forbidden-runtime-import"
  | "static-to-personal-leak";

export interface BoundaryViolation {
  readonly kind: BoundaryViolationKind;
  readonly from: string;
  readonly target: string;
  readonly detail: string;
}

const MODULES = new Set<string>([
  "core",
  "content",
  "search",
  "reader",
  "build",
  "personal",
  "cli",
]);

const ALLOWED_MODULE_DEPS: Readonly<Record<ModuleName, readonly ModuleName[]>> =
  {
    core: [],
    content: ["core"],
    search: ["core"],
    reader: ["core", "search"],
    build: ["core", "content", "search", "reader"],
    personal: ["core"],
    cli: ["core", "build", "content", "personal", "reader"],
  };

const PUBLIC_ENTRY_POINTS = new Set<string>([
  "core/index",
  "content/index",
  "search/index",
  "search/browser",
  "reader/index",
  "reader/personal",
  "reader/styles/tokens.css",
  "reader/styles/shell.css",
  "build/index",
  "personal/index",
  "cli/index",
]);

const NODE_BUILTINS = new Set<string>([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "readline",
  "stream",
  "string_decoder",
  "timers",
  "tls",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);

const CORE_FORBIDDEN_PACKAGES = new Set<string>([
  "astro",
  "react",
  "react-dom",
  "fastify",
  "pagefind",
]);

const BROWSER_FORBIDDEN_PACKAGES = new Set<string>(["fastify"]);

function normalizePath(path: string): string {
  return path.split(sep).join("/").replace(/^\.\//, "");
}

function moduleOf(file: string): ModuleName | undefined {
  const first = normalizePath(file).split("/")[0];
  return first && MODULES.has(first) ? (first as ModuleName) : undefined;
}

function stripExt(path: string): string {
  return path.replace(/\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/, "");
}

function isBrowserFile(file: string): boolean {
  const norm = normalizePath(file);
  return (
    norm.startsWith("reader/") ||
    norm === "search/browser.ts" ||
    norm.startsWith("search/browser/")
  );
}

function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith("node:")) return true;
  const base = specifier.split("/")[0] ?? "";
  return NODE_BUILTINS.has(base);
}

function packageBase(specifier: string): string {
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.slice(0, 2).join("/");
  }
  return specifier.split("/")[0] ?? specifier;
}

function extractScriptSpecifiers(
  fileName: string,
  sourceText: string,
  scriptKind: ts.ScriptKind,
): string[] {
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.ES2023,
    true,
    scriptKind,
  );
  const found: string[] = [];

  function visit(node: ts.Node) {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          found.push(arg.text);
        } else if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === "require"
        ) {
          found.push(arg.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return found;
}

function extractSpecifiers(fileName: string, sourceText: string): string[] {
  if (fileName.endsWith(".astro")) {
    const found: string[] = [];
    const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(sourceText);
    const body = fm ? sourceText.slice(fm[0].length) : sourceText;
    if (fm?.[1]) {
      found.push(
        ...extractScriptSpecifiers(
          fileName + ".frontmatter.ts",
          fm[1],
          ts.ScriptKind.TS,
        ),
      );
    }
    for (const sm of body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = sm[1] ?? "";
      if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (sm[2]) {
        found.push(
          ...extractScriptSpecifiers(
            fileName + ".script.ts",
            sm[2],
            ts.ScriptKind.TS,
          ),
        );
      }
    }
    return found;
  }
  return extractScriptSpecifiers(
    fileName,
    sourceText,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function resolveRelativeTarget(
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>,
): string {
  const raw = posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  const noExt = stripExt(raw);
  for (const candidate of [
    raw,
    noExt + ".ts",
    noExt + ".tsx",
    noExt + ".js",
    noExt + ".astro",
    noExt + "/index.ts",
    noExt + "/index.tsx",
  ]) {
    if (knownFiles.has(candidate)) return candidate;
  }
  return noExt + ".ts";
}

function detectFileCycles(
  graph: ReadonlyMap<string, readonly string[]>,
): BoundaryViolation[] {
  const violations: BoundaryViolation[] = [];
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  function dfs(node: string) {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1) {
        const start = stack.indexOf(next);
        const cyclePath = [...stack.slice(start), next].join(" -> ");
        violations.push({
          kind: "cycle",
          from: node,
          target: next,
          detail: "Import cycle detected: " + cyclePath,
        });
      } else if (s === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) dfs(node);
  }
  return violations;
}

function detectStaticToPersonalLeaks(
  graph: ReadonlyMap<string, readonly string[]>,
): BoundaryViolation[] {
  const violations: BoundaryViolation[] = [];
  const staticRoots = [...graph.keys()]
    .filter((file) => file.startsWith("build/") || file === "reader/index.ts")
    .sort();

  for (const root of staticRoots) {
    const visited = new Set<string>();
    const queue: Array<{ file: string; path: string[] }> = [
      { file: root, path: [root] },
    ];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current.file)) continue;
      visited.add(current.file);
      for (const next of graph.get(current.file) ?? []) {
        if (next.startsWith("personal/") || next === "reader/personal.ts") {
          violations.push({
            kind: "static-to-personal-leak",
            from: root,
            target: next,
            detail:
              "Static path reaches personal code: " +
              [...current.path, next].join(" -> "),
          });
        } else if (!visited.has(next)) {
          queue.push({ file: next, path: [...current.path, next] });
        }
      }
    }
  }
  return violations;
}

export function checkModuleBoundaries(
  files: Readonly<Record<string, string>>,
): BoundaryViolation[] {
  const normalized = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    normalized.set(normalizePath(k), v);
  }
  const knownFiles = new Set(normalized.keys());
  const graph = new Map<string, string[]>();
  const violations: BoundaryViolation[] = [];

  for (const [file, source] of normalized) {
    const fromMod = moduleOf(file);
    if (!fromMod) continue;
    const edges: string[] = [];
    const specs = extractSpecifiers(file, source);

    for (const spec of specs) {
      if (spec.startsWith(".")) {
        const target = resolveRelativeTarget(file, spec, knownFiles);
        const targetMod = moduleOf(target);
        edges.push(target);

        if (targetMod && targetMod !== fromMod) {
          const allowed = ALLOWED_MODULE_DEPS[fromMod];
          if (!allowed.includes(targetMod)) {
            violations.push({
              kind: "forbidden-module-dependency",
              from: file,
              target,
              detail: fromMod + " may not depend on " + targetMod,
            });
          }
          const entryKey = stripExt(target);
          if (!PUBLIC_ENTRY_POINTS.has(entryKey)) {
            violations.push({
              kind: "private-deep-import",
              from: file,
              target,
              detail: "Cross-module import must target an approved entry point",
            });
          }
          if (fromMod === "reader" && targetMod === "search") {
            if (entryKey !== "search/browser") {
              violations.push({
                kind: "forbidden-runtime-import",
                from: file,
                target,
                detail: "reader may only import search/browser",
              });
            }
          }
          if (fromMod === "build" && entryKey === "reader/personal") {
            violations.push({
              kind: "static-to-personal-leak",
              from: file,
              target,
              detail: "build must never import reader/personal",
            });
          }
        }
      } else {
        const pkg = packageBase(spec);
        if (fromMod === "core") {
          if (isNodeBuiltin(spec) || CORE_FORBIDDEN_PACKAGES.has(pkg)) {
            violations.push({
              kind: "forbidden-core-import",
              from: file,
              target: spec,
              detail:
                "core must remain independent of Node built-ins and frameworks",
            });
          }
        }
        if (isBrowserFile(file)) {
          if (isNodeBuiltin(spec) || BROWSER_FORBIDDEN_PACKAGES.has(pkg)) {
            violations.push({
              kind: "forbidden-runtime-import",
              from: file,
              target: spec,
              detail: "Browser modules cannot import Node built-ins or fastify",
            });
          }
        }
      }
    }
    graph.set(file, edges);
  }

  violations.push(...detectFileCycles(graph));
  violations.push(...detectStaticToPersonalLeaks(graph));
  return violations;
}

export function scanWorkspaceModules(rootDir = "."): Record<string, string> {
  const files: Record<string, string> = {};
  for (const mod of MODULES) {
    const dir = rootDir === "." ? mod : posix.join(rootDir, mod);
    if (!existsSync(dir)) continue;
    const matches = globSync(mod + "/**/*.{ts,tsx,js,mjs,astro}", {
      cwd: rootDir,
      exclude: ["**/.astro/**"],
    });
    for (const rel of matches) {
      const full = rootDir === "." ? rel : posix.join(rootDir, rel);
      files[normalizePath(rel)] = readFileSync(full, "utf8");
    }
  }
  return files;
}
