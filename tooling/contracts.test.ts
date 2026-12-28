import { readFileSync, globSync } from "node:fs";
import { posix, sep } from "node:path";
import { test, expect } from "vitest";
const { join, dirname } = posix;
const files = [
  "README.md",
  "AGENTS.md",
  "CHANGELOG.md",
  ...globSync(["docs/**/*.md", "plans/*.md"]).map((file) =>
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
test("phase tasks have unique sequential IDs and earlier prerequisites", () => {
  const seen = new Map<string, string>();
  for (let i = 0; i <= 5; i++) {
    const phase = files.filter((file) => file.startsWith("plans/M" + i + "-"));
    expect(phase).toHaveLength(1);
    const tasks = Array.from(
      read(phase[0]!).matchAll(/^\| (M\d-\d\d) \| ([^|]+) \| ([^|]+) \|/gm),
    );
    expect(tasks.length).toBeGreaterThan(0);
    for (const [index, match] of tasks.entries()) {
      const [, id, state, deps] = match;
      expect(id).toBe("M" + i + "-" + String(index + 1).padStart(2, "0"));
      expect([
        "TODO",
        "READY",
        "IN PROGRESS",
        "BLOCKED",
        "REVIEW",
        "PENDING APPROVAL",
        "DONE",
      ]).toContain(state);
      if (deps !== "none") {
        for (const dep of deps!.split(", ")) {
          expect(seen.has(dep), id + " requires " + dep).toBe(true);
          if (state !== "TODO" && state !== "BLOCKED") {
            expect(seen.get(dep), id + " needs completed " + dep).toBe("DONE");
          }
        }
      }
      seen.set(id!, state!);
    }
  }
});

test("the roadmap keeps all 28 review findings mapped to acceptance cases", () => {
  const rows = read("docs/12-implementation-roadmap.md")
    .split("\n")
    .filter((row) => /^\| [PNIRKUT]\d{2} /.test(row));
  const expected = Object.entries({
    P: 3,
    N: 5,
    I: 4,
    R: 4,
    K: 5,
    U: 3,
    T: 4,
  }).flatMap(([prefix, n]) =>
    Array.from({ length: n }, (_, i) => prefix + "0" + (i + 1)),
  );
  expect(rows.map((row) => row.slice(2, 5))).toEqual(expected);
  for (const row of rows) expect(row.split("|")[3]).toMatch(/[FVD]\d{2}/);
});
