import { existsSync, globSync, readFileSync } from "node:fs";
import { posix, sep } from "node:path";
import assert from "node:assert/strict";
import type { Documents } from "./plan.js";

export const productAreas = [
  "core",
  "content",
  "search",
  "reader",
  "personal",
  "build",
  "cli",
  "tests",
].filter((dir) => existsSync(dir + "/"));
const files = [
  ...productAreas.map((dir) => dir + "/AGENTS.md"),
  "AGENTS.md",
  "CHANGELOG.md",
  "README.md",
  "tooling/AGENTS.md",
  "skills/AGENTS.md",
  "skills/README.md",
  "skills/engine/README.md",
  "prototypes/AGENTS.md",
  "prototypes/README.md",
  "prototypes/design-review.md",
  "tests/expectations/README.md",
  ...globSync([
    "docs/**/*.md",
    "plans/**/*.md",
    "skills/{development,engine}/*/SKILL.md",
  ]).map((path) => path.split(sep).join("/")),
];
export const publicDocs: Documents = Object.fromEntries(
  files.map((file) => [file, readFileSync(file, "utf8")]),
);
const mappedFiles = new Set(
  [
    "package.json",
    ".github/workflows/verify.yml",
    "prototypes/index.html",
    ...globSync(["tooling/*.ts", "tests/expectations/*.json"]).map((path) =>
      path.split(sep).join("/"),
    ),
  ].filter((path) => existsSync(path)),
);
export function checkLinks(docs: Documents) {
  for (const [file, text] of Object.entries(docs)) {
    const prose = text.replace(/^```[^]*?^```/gm, "");
    for (const [, target] of prose.matchAll(/\]\(([^)#\s]+)/g)) {
      if (!target || target.startsWith("https://")) continue;
      const path = posix.join(posix.dirname(file), target);
      assert(
        Object.hasOwn(docs, path) || mappedFiles.has(path),
        file + " unresolved path " + path,
      );
    }
  }
}
