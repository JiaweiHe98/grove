import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

function compileBrowserFiles(virtualFiles: Record<string, string>) {
  const configPath = resolve("tsconfig.browser.json");
  const configText = readFileSync(configPath, "utf8");
  const parsed = ts.parseConfigFileTextToJson(configPath, configText);
  const basePath = resolve("tsconfig.base.json");
  const baseText = readFileSync(basePath, "utf8");
  const baseParsed = ts.parseConfigFileTextToJson(basePath, baseText);
  const merged = {
    compilerOptions: {
      ...(baseParsed.config?.compilerOptions ?? {}),
      ...(parsed.config?.compilerOptions ?? {}),
    },
  };
  const options = ts.convertCompilerOptionsFromJson(
    merged.compilerOptions,
    resolve("."),
  );
  expect(options.errors).toEqual([]);

  const defaultHost = ts.createCompilerHost(options.options, true);
  const fileNames = Object.keys(virtualFiles).map((p) => resolve(p));
  const virtualMap = new Map(
    Object.entries(virtualFiles).map(([p, content]) => [resolve(p), content]),
  );

  const host: ts.CompilerHost = {
    ...defaultHost,
    fileExists: (fileName) =>
      virtualMap.has(resolve(fileName)) || defaultHost.fileExists(fileName),
    readFile: (fileName) =>
      virtualMap.get(resolve(fileName)) ?? defaultHost.readFile(fileName),
    getSourceFile: (fileName, languageVersion) => {
      const text = virtualMap.get(resolve(fileName));
      if (text !== undefined) {
        return ts.createSourceFile(fileName, text, languageVersion, true);
      }
      return defaultHost.getSourceFile(fileName, languageVersion);
    },
  };

  const program = ts.createProgram(fileNames, options.options, host);
  return ts.getPreEmitDiagnostics(program);
}

test("browser type environment compiles DOM code cleanly without Node types", () => {
  const source = readFileSync("tests/browser-env/browser-globals.ts", "utf8");
  const diagnostics = compileBrowserFiles({
    "tests/browser-env/browser-globals.ts": source,
  });
  expect(diagnostics.map((d) => d.code)).toEqual([]);
});

test("browser type environment rejects node:fs imports", () => {
  const diagnostics = compileBrowserFiles({
    "tests/browser-env/forbidden-node.ts":
      'import { readFileSync } from "node:fs";\nexport const x = readFileSync("a", "utf8");\n',
  });
  const codes = diagnostics.map((d) => d.code);
  const messages = diagnostics.map((d) =>
    ts.flattenDiagnosticMessageText(d.messageText, "\n"),
  );
  expect(codes.length).toBeGreaterThan(0);
  expect(codes.some((c) => c === 2307 || c === 2591)).toBe(true);
  expect(
    messages.some((m) => /node:fs|type definitions for node/i.test(m)),
  ).toBe(true);
});
