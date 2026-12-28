import { verifyPlan } from "./plan.js";
import { test, expect } from "vitest";
import { publicDocs, checkLinks } from "./public-docs.js";
const files = Object.keys(publicDocs);
const read = (file: string) => publicDocs[file]!;
test("local Markdown links resolve inside the public documentation set", () =>
  checkLinks(publicDocs));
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
