import { globSync, readFileSync } from "node:fs";
import { sep } from "node:path";
import { expect, test } from "vitest";
import { type Documents, verifyPlan } from "./plan.js";

const roadmap = "docs/12-implementation-roadmap.md";
const dashboard = "plans/README.md";
const matrix = "plans/coverage.md";
const sources = Object.fromEntries(
  [roadmap, ...globSync("plans/*.md")].map((path) => [
    path.split(sep).join("/"),
    readFileSync(path, "utf8"),
  ]),
);
const recordPath = (id: string) => "plans/records/" + id + ".md";

// Simulate lifecycle states in memory. Never modify real tasks or evidence.
function fixture(lastDone: string, pending: string[] = [], next = "none") {
  const docs: Documents = { ...sources };
  const mapped = new Map<string, string[]>();
  for (const line of docs[matrix]!.split(/\r?\n/)) {
    if (!/^\| [VFD]\d/.test(line)) continue;
    const [, name, partial, full, release] = line
      .split("|")
      .map((s) => s.trim());
    for (const owner of new Set([...partial!.split(", "), full!, release!])) {
      if (owner === "none") continue;
      const result =
        owner === full || owner === release
          ? pending.includes(owner)
            ? "Pending"
            : "Pass"
          : "Partial";
      mapped.set(owner, [...(mapped.get(owner) ?? []), name + "=" + result]);
    }
  }
  docs[dashboard] = docs[dashboard]!.replace(
    /^\*\*Next task\*\* — .*$/m,
    "**Next task** — " + next + ".",
  );
  docs[dashboard] = docs[dashboard]!.replace(
    /^\*\*Active tasks\*\* — .*$/m,
    "**Active tasks** — " + (pending.join(", ") || "none") + ".",
  );
  for (const path of Object.keys(docs).filter((p) => p.startsWith("plans/M"))) {
    const phase = path.slice(6, 8);
    const states: string[] = [];
    docs[path] = docs[path]!.replace(
      /^\| (M\d-\d\d) \| [^|]+ \|/gm,
      (_, id: string) => {
        const waiting = pending.includes(id);
        const state = waiting
          ? "PENDING APPROVAL"
          : id <= lastDone
            ? "DONE"
            : id === next
              ? "READY"
              : "TODO";
        states.push(state);
        if (waiting || state === "DONE") {
          docs[recordPath(id)] = [
            "# " + id,
            "Scope: Synthetic example",
            "Rollback: Restore fixture",
            "Next: Review evidence",
            "Environment: test fixture",
            "Commands: synthetic check",
            "Expected: valid example",
            "Observed: valid example",
            "Implementation: Complete",
            "Tests: Pass",
            "Review: Pass",
            "Evidence: synthetic-run",
            "Approval: " + (waiting ? "Pending" : "Confirmed"),
            "Candidate: fixture-1",
            "Approval scope: Synthetic case",
            "Inspection: Pass",
            "Shared: Pass",
            ...(waiting
              ? []
              : [
                  "Approval reference: example-only",
                  "Approval date: 2026-01-01",
                ]),
            "Coverage: " + (mapped.get(id)?.join(", ") ?? "none"),
          ].join("\n");
        }
        return "| " + id + " | " + state + " |";
      },
    );
    const summary = states.every((s) => s === "DONE")
      ? "Complete"
      : states.some((s) => s === "DONE" || s === "PENDING APPROVAL")
        ? "In progress"
        : "Not started";
    docs[dashboard] = docs[dashboard]!.split("\n")
      .map((line) =>
        line.startsWith("| [" + phase + "]")
          ? line.replace(/[^|]+\|$/, " " + summary + " |")
          : line,
      )
      .join("\n");
  }
  return docs;
}

test("verified M1 candidates allow independent work and presentation", () => {
  verifyPlan(fixture("M1-01", ["M1-02"], "M1-03"));
  verifyPlan(fixture("M1-01", ["M1-02", "M1-03"], "M1-04"));
  verifyPlan(fixture("M1-01", ["M1-02", "M1-03", "M1-04"], "M1-04"));
});
test("pending approval cannot close M1 or start M2", () => {
  expect(() => verifyPlan(fixture("M1-04", ["M1-03"], "M2-01"))).toThrow(
    /requires completed/,
  );
  expect(() => verifyPlan(fixture("M1-03", ["M1-04"], "M2-01"))).toThrow(
    /requires completed/,
  );
});
test("a full synthetic plan can close all gates", () =>
  verifyPlan(fixture("M5-04")));
test("DONE requires evidence even on the first task", () => {
  const docs = fixture("M0-01", [], "M0-02");
  verifyPlan(docs);
  delete docs[recordPath("M0-01")];
  expect(() => verifyPlan(docs)).toThrow(/Missing record/);
});
test.each([
  [roadmap, "F04, D01–D03, D26–D27", "F99", "Unknown case"],
  ["plans/M5-release.md", "| M5-04 |", "| omitted |", "Task inventory"],
  [
    dashboard,
    "**Active tasks** — none.",
    "**Active tasks** — M0-01.",
    "Active task summary",
  ],
  [dashboard, "| Complete |", "| Not started |", "Dashboard"],
  [
    dashboard,
    "**Next task** — none.",
    "**Next task** — M0-01.",
    "Stale next task",
  ],
  [matrix, "| D39 |", "| omitted |", "coverage"],
  [
    matrix,
    "| M4-02 | M5-01 | Reconcile",
    "| M9-99 | M5-01 | Reconcile",
    "full owner",
  ],
  [
    recordPath("M0-01"),
    "Evidence: synthetic-run",
    "Evidence: TBD",
    "missing Evidence",
  ],
  [recordPath("M0-01"), "Tests: Pass", "Tests: Not run", "Tests"],
  [recordPath("M0-05"), "F03=Partial", "F03=Pass", "coverage"],
  [
    recordPath("M1-04"),
    "Approval: Confirmed",
    "Approval: Baseline",
    "confirmation required",
  ],
  [
    recordPath("M4-01"),
    "Approval reference: example-only",
    "Approval reference: -",
    "missing Approval reference",
  ],
  [recordPath("M5-02"), "Shared: Pass", "Shared: Fail", "Shared"],
  ["plans/M4-export.md", "M4-01, M3-03", "M4-01", "must include"],
  [
    "plans/M0-foundation.md",
    "M0-06, M0-07, M0-08, M0-09",
    "M0-06, M0-07, M0-08",
    "must depend",
  ],
  ["plans/M0-foundation.md", "M0-01 | DONE", "M0-01 | BLOCKED", "Blocker"],
])("rejects invalid %s change to %s -> %s", (path, from, to, error) => {
  const docs = fixture("M5-04");
  expect(docs[path]).toContain(from);
  docs[path] = docs[path]!.replace(from, to);
  expect(() => verifyPlan(docs)).toThrow(error);
});

test("reviewing a partial export cannot claim approval-dependent passes", () => {
  const docs = fixture("M3-04", ["M4-01"], "M4-01");
  verifyPlan(docs);
  const path = recordPath("M4-01");
  docs[path] = docs[path]!.replace("D02=Pending", "D02=Pass");
  expect(() => verifyPlan(docs)).toThrow(/coverage/);
});
test("a reopened prerequisite blocks previously completed dependents", () => {
  const docs = fixture("M0-02", [], "M0-03");
  docs["plans/M0-foundation.md"] = docs["plans/M0-foundation.md"]!.replace(
    "M0-01 | DONE",
    "M0-01 | BLOCKED",
  );
  docs[recordPath("M0-01")] += "\nBlocker: Recheck the inputs";
  expect(() => verifyPlan(docs)).toThrow(/M0-02 requires completed M0-01/);
});
test("the personal branch cannot bypass the M1 gate", () => {
  const docs = fixture("M5-04");
  docs["plans/M3-personal.md"] = docs["plans/M3-personal.md"]!.replace(
    "M1-04",
    "M1-03",
  );
  expect(() => verifyPlan(docs)).toThrow(/M3-01 must follow M1-04/);
});

test("an interrupted task stays visible and can resume from its record", () => {
  const docs = fixture("M0-01", [], "M0-02");
  docs["plans/M0-foundation.md"] = docs["plans/M0-foundation.md"]!.replace(
    "M0-02 | READY",
    "M0-02 | BLOCKED",
  );
  docs[dashboard] = docs[dashboard]!.replace(
    "**Active tasks** — none.",
    "**Active tasks** — M0-02.",
  );
  docs[recordPath("M0-02")] =
    "# M0-02\nScope: Synthetic check\nRollback: Restore prior inputs\nNext: Repeat install\nBlocker: Missing fixture";
  verifyPlan(docs);
  docs["plans/M0-foundation.md"] = docs["plans/M0-foundation.md"]!.replace(
    "M0-02 | BLOCKED",
    "M0-02 | IN PROGRESS",
  );
  docs[recordPath("M0-02")] =
    docs[recordPath("M0-02")]!.split("\nBlocker:")[0]!;
  verifyPlan(docs);
});
