import { expect, test } from "vitest";
import { checkModuleBoundaries, scanWorkspaceModules } from "./boundaries.js";

test("live workspace modules satisfy import boundaries", () => {
  expect(checkModuleBoundaries(scanWorkspaceModules("."))).toEqual([]);
});

test("valid 7-module synthetic architecture graph passes cleanly", () => {
  const graph = {
    "core/index.ts": "export const id = 'kb-1';\n",
    "content/index.ts":
      'import { id } from "../core/index.js";\nexport const doc = id;\n',
    "search/index.ts":
      'import { id } from "../core/index.js";\nexport const idx = id;\n',
    "search/browser.ts":
      'import { id } from "../core/index.js";\nexport const q = id;\n',
    "reader/index.ts":
      'import { id } from "../core/index.js";\nimport { q } from "../search/browser.js";\nexport const view = id + q;\n',
    "reader/personal.ts":
      'import { id } from "../core/index.js";\nexport const notes = id;\n',
    "build/index.ts":
      'import { doc } from "../content/index.js";\nimport { idx } from "../search/index.js";\nimport { view } from "../reader/index.js";\nexport const out = doc + idx + view;\n',
    "personal/index.ts":
      'import { id } from "../core/index.js";\nexport const svc = id;\n',
    "cli/index.ts":
      'import { out } from "../build/index.js";\nimport { svc } from "../personal/index.js";\nimport { notes } from "../reader/personal.js";\nexport const run = out + svc + notes;\n',
  };
  expect(checkModuleBoundaries(graph)).toEqual([]);
});

test("rejects direct and multi-hop import cycles", () => {
  const violations = checkModuleBoundaries({
    "core/a.ts": 'import { b } from "./b.js";\nexport const a = b;\n',
    "core/b.ts": 'import { a } from "./a.js";\nexport const b = a;\n',
  });
  expect(violations.some((v) => v.kind === "cycle")).toBe(true);
});

test("rejects private deep cross-module imports", () => {
  const violations = checkModuleBoundaries({
    "core/internal.ts": "export const secret = 1;\n",
    "content/index.ts":
      'import { secret } from "../core/internal.js";\nexport const x = secret;\n',
  });
  expect(violations.some((v) => v.kind === "private-deep-import")).toBe(true);
});

test("rejects forbidden module dependency directions", () => {
  const violations = checkModuleBoundaries({
    "core/index.ts":
      'import { doc } from "../content/index.js";\nexport const x = doc;\n',
    "content/index.ts": "export const doc = 1;\n",
  });
  expect(violations.some((v) => v.kind === "forbidden-module-dependency")).toBe(
    true,
  );
});

test("rejects Node built-ins and frameworks inside core", () => {
  for (const spec of [
    "node:fs",
    "fs",
    "astro",
    "react",
    "fastify",
    "pagefind",
  ]) {
    const violations = checkModuleBoundaries({
      "core/index.ts": `import x from "${spec}";\nexport default x;\n`,
    });
    expect(
      violations.some((v) => v.kind === "forbidden-core-import"),
      spec,
    ).toBe(true);
  }
});

test("rejects Node built-ins, fastify and Node search entry in browser code", () => {
  expect(
    checkModuleBoundaries({
      "reader/index.ts":
        'import { readFileSync } from "node:fs";\nexport const f = readFileSync;\n',
    }).some((v) => v.kind === "forbidden-runtime-import"),
  ).toBe(true);
  expect(
    checkModuleBoundaries({
      "search/browser.ts":
        'import Fastify from "fastify";\nexport const s = Fastify;\n',
    }).some((v) => v.kind === "forbidden-runtime-import"),
  ).toBe(true);
  expect(
    checkModuleBoundaries({
      "search/index.ts": "export const buildIdx = 1;\n",
      "reader/index.ts":
        'import { buildIdx } from "../search/index.js";\nexport const v = buildIdx;\n',
    }).some((v) => v.kind === "forbidden-runtime-import"),
  ).toBe(true);
});

test("rejects direct and transitive static paths into personal code", () => {
  const direct = checkModuleBoundaries({
    "personal/index.ts": "export const svc = 1;\n",
    "build/index.ts":
      'import { svc } from "../personal/index.js";\nexport const b = svc;\n',
  });
  expect(direct.some((v) => v.kind === "static-to-personal-leak")).toBe(true);

  const readerPersonal = checkModuleBoundaries({
    "reader/personal.ts": "export const notes = 1;\n",
    "build/index.ts":
      'import { notes } from "../reader/personal.js";\nexport const b = notes;\n',
  });
  expect(readerPersonal.some((v) => v.kind === "static-to-personal-leak")).toBe(
    true,
  );

  const transitive = checkModuleBoundaries({
    "personal/index.ts": "export const svc = 1;\n",
    "reader/index.ts":
      'import { svc } from "../personal/index.js";\nexport const v = svc;\n',
    "build/index.ts":
      'import { v } from "../reader/index.js";\nexport const b = v;\n',
  });
  expect(
    transitive.some(
      (v) =>
        v.kind === "static-to-personal-leak" && v.from === "build/index.ts",
    ),
  ).toBe(true);
});

test("scans .astro frontmatter and non-JSON <script> blocks for leaks", () => {
  const cleanAstro = checkModuleBoundaries({
    "reader/index.ts": "export const boot = 1;\n",
    "reader/styles/tokens.css": "",
    "reader/styles/shell.css": "",
    "build/astro/src/layouts/Shell.astro": [
      "---",
      'import "../../../../reader/styles/tokens.css";',
      'import "../../../../reader/styles/shell.css";',
      "---",
      '<script type="application/json">{"note":"../personal/index.js"}</script>',
      "<script>",
      'import { boot } from "../../../../reader/index.js";',
      "boot();",
      "</script>",
    ].join("\n"),
  });
  expect(cleanAstro).toEqual([]);

  const fmLeak = checkModuleBoundaries({
    "personal/index.ts": "export const svc = 1;\n",
    "build/astro/src/pages/bad.astro": [
      "---",
      'import { svc } from "../../../../personal/index.js";',
      "---",
      "<div>{svc}</div>",
    ].join("\n"),
  });
  expect(fmLeak.some((v) => v.kind === "static-to-personal-leak")).toBe(true);

  const scriptLeak = checkModuleBoundaries({
    "reader/personal.ts": "export const init = 1;\n",
    "build/astro/src/pages/bad-script.astro": [
      "<div>hi</div>",
      "<script>",
      'import { init } from "../../../../reader/personal.js";',
      "init();",
      "</script>",
    ].join("\n"),
  });
  expect(scriptLeak.some((v) => v.kind === "static-to-personal-leak")).toBe(
    true,
  );
});
