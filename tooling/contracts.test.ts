import { verifyPlan } from "./plan.js";
import { readFileSync, globSync } from "node:fs";
import { posix, sep } from "node:path";
import { test, expect } from "vitest";
const { join, dirname } = posix;
const files = [
  "README.md",
  "AGENTS.md",
  "CHANGELOG.md",
  ...globSync(["docs/**/*.md", "plans/**/*.md"]).map((file) =>
    file.split(sep).join("/"),
  ),
  ...["development", "code-review", "ui-verification"].map((name) =>
    join("skills", name, "SKILL.md"),
  ),
];
const read = (file: string) => readFileSync(file, "utf8");
test("local Markdown links resolve inside the public documentation set", () => {
  for (const file of files) {
    const prose = read(file).replace(/^```[^]*?^```/gm, "");
    for (const [, target] of prose.matchAll(/\]\(([^)#\s]+)/g)) {
      if (target && !target.startsWith("https://"))
        expect(files, file + " -> " + target).toContain(
          join(dirname(file), target),
        );
    }
  }
});
test("all acceptance IDs occur exactly once and in order", () => {
  const actual = Array.from(
    read("docs/13-acceptance-criteria.md").matchAll(/^\| ([VFD]\d\d) \|/gm),
    (m) => m[1],
  );
  const ids = (prefix: string, n: number) =>
    Array.from(
      { length: n },
      (_, i) => prefix + String(i + 1).padStart(2, "0"),
    );
  expect(actual).toEqual([...ids("V", 8), ...ids("F", 12), ...ids("D", 39)]);
});
test("public roadmap, records, coverage and dashboard agree", () => {
  verifyPlan(
    Object.fromEntries(
      files
        .filter(
          (file) => file.startsWith("plans/") || file.startsWith("docs/12-"),
        )
        .map((file) => [file, read(file)]),
    ),
  );
});
