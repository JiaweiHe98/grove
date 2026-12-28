import assert from "node:assert/strict";

export type Documents = Record<string, string>;
const ids = (prefix: string, count: number) =>
  Array.from(
    { length: count },
    (_, i) => prefix + String(i + 1).padStart(2, "0"),
  );
const cases = [...ids("V", 8), ...ids("F", 12), ...ids("D", 39)];
const states = [
  "TODO",
  "READY",
  "IN PROGRESS",
  "BLOCKED",
  "REVIEW",
  "PENDING APPROVAL",
  "DONE",
];
const firstViews = ["M1-02", "M1-03", "M1-04"];
const visual = [
  ...firstViews,
  "M2-01",
  "M2-03",
  "M2-04",
  "M3-03",
  "M3-04",
  "M4-02",
  "M5-02",
];
const pending = "PENDING APPROVAL";
const unstarted = (state: string) => state === "TODO" || state === "READY";

function rows(text: string, start: RegExp, columns: number) {
  return text
    .split(/\r?\n/)
    .filter((line) => start.test(line))
    .map((line) => {
      const cells = line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      assert(
        cells.length === columns && cells.every(Boolean),
        "Malformed table row",
      );
      return cells;
    });
}

function validateReferences(text: string) {
  for (const [ref] of text.matchAll(/\b[VFD]\d+\b/g))
    assert(cases.includes(ref), "Unknown case " + ref);
  for (const [, a, b] of text.matchAll(/\b([VFD]\d+)\s*[–-]\s*([VFD]\d+)\b/g)) {
    assert(a && b && a[0] === b[0] && a <= b, "Invalid case range");
  }
}

function assignments(text: string, tasks: string[]) {
  const result = new Map(tasks.map((id) => [id, new Map<string, string>()]));
  const table = rows(text, /^\| [VFD]\d/, 5);
  assert.deepEqual(
    table.map((row) => row[0]),
    cases,
    "Missing or duplicate coverage",
  );
  for (const row of table) {
    const id = row[0]!,
      partial = row[1]!,
      full = row[2]!,
      release = row[3]!;
    const target =
      id === "D39" || id === "F12"
        ? "M5-03"
        : id.startsWith("V") || id === "D38"
          ? "M5-02"
          : "M5-01";
    assert.equal(release, target, "Wrong release task for " + id);
    assert(
      result.has(full) && tasks.indexOf(full) <= tasks.indexOf(release),
      "Invalid full owner " + id,
    );
    if (partial !== "none")
      for (const owner of partial.split(", ")) {
        const mapped = result.get(owner);
        assert(
          mapped &&
            !mapped.has(id) &&
            tasks.indexOf(owner) < tasks.indexOf(full),
          "Invalid partial owner " + id,
        );
        mapped.set(id, "Partial");
      }
    result.get(full)!.set(id, "Pass");
    result.get(release)!.set(id, "Pass");
  }
  return result;
}

function checkRecord(
  id: string,
  state: string,
  record: string | undefined,
  expected: Map<string, string>,
) {
  if (unstarted(state)) return;
  assert(
    record && record.split(/\r?\n/, 1)[0] === "# " + id,
    "Missing record for " + id,
  );
  const fields = new Map<string, string>();
  for (const [, key, value] of record.matchAll(
    /^([A-Z][a-z ]*):[ \t]*(.*)$/gm,
  )) {
    assert(key && !fields.has(key), id + " duplicate field " + key);
    fields.set(key, value!.trim());
  }
  function requireField(key: string) {
    const value = fields.get(key);
    assert(
      value &&
        !/^(<.*>|TBD|TODO|N\/A|none|pending|not run|unknown|-)$/i.test(value),
      id + " missing " + key,
    );
    return value;
  }
  function reference(key: string) {
    assert(
      /^[a-z0-9][a-z0-9_.-]*$/i.test(requireField(key)),
      id + " invalid " + key,
    );
  }
  for (const key of ["Scope", "Rollback", "Next"]) requireField(key);
  if (state === "BLOCKED") requireField("Blocker");
  if (state !== "DONE" && state !== pending) return;
  for (const key of ["Environment", "Commands", "Expected", "Observed"])
    requireField(key);
  reference("Evidence");
  assert.equal(
    fields.get("Implementation"),
    "Complete",
    id + " implementation",
  );
  for (const key of ["Tests", "Review"])
    assert.equal(fields.get(key), "Pass", id + " " + key);
  const actual = fields.get("Coverage");
  const wanted = Array.from(
    expected,
    ([name, status]) =>
      name +
      "=" +
      (state === pending && status === "Pass" ? "Pending" : status),
  );
  assert.deepEqual(
    actual === "none" ? [] : actual?.split(", ").sort(),
    wanted.sort(),
    id + " coverage",
  );
  const approval = fields.get("Approval");
  const mandatory =
    firstViews.includes(id) ||
    ["M2-03", "M2-04", "M3-03", "M4-01"].includes(id);
  if (state === pending) assert.equal(approval, "Pending", id + " decision");
  else if (mandatory)
    assert.equal(approval, "Confirmed", id + " confirmation required");
  else
    assert(
      approval === "Confirmed" ||
        approval === "Baseline" ||
        approval === "None",
      id + " decision",
    );
  if (approval === "None") {
    assert(!visual.includes(id), id + " needs visual evidence");
    return;
  }
  requireField("Approval scope");
  reference("Candidate");
  for (const key of ["Inspection", "Shared"])
    assert.equal(fields.get(key), "Pass", id + " " + key);
  if (approval !== "Pending") reference("Approval reference");
  if (approval === "Confirmed") {
    const date = requireField("Approval date");
    assert(
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().startsWith(date),
      id + " approval date",
    );
  }
}

export function verifyPlan(docs: Documents) {
  const roadmap = docs["docs/12-implementation-roadmap.md"]!;
  const findings = rows(roadmap, /^\| [PNIRKUT]\d/, 3);
  const expected = Object.entries({
    P: 3,
    N: 5,
    I: 4,
    R: 4,
    K: 5,
    U: 3,
    T: 4,
  }).flatMap(([prefix, n]) => ids(prefix, n));
  assert.deepEqual(
    findings.map((row) => row[0]!.split(" ")[0]),
    expected,
    "Review findings",
  );
  for (const row of findings)
    assert(/\b[FVD]\d{2}\b/.test(row[2]!), "Missing acceptance reference");
  for (const text of Object.values(docs)) validateReferences(text);
  const dashboard = docs["plans/README.md"]!;
  const summary = rows(dashboard, /^\| \[M\d/, 3);
  assert.equal(summary.length, 6, "Phase summary");
  const phases = [10, 4, 4, 4, 4, 4].map((count, i) =>
    ids("M" + i + "-", count),
  );
  const tasks = phases.flat();
  const mapped = assignments(docs["plans/coverage.md"]!, tasks);
  const seen = new Map<string, string>();
  const ancestors = new Map<string, Set<string>>();
  for (const [index, expectedIds] of phases.entries()) {
    const files = Object.keys(docs).filter((path) =>
      path.startsWith("plans/M" + index + "-"),
    );
    assert.equal(files.length, 1, "Phase file M" + index);
    const file = files[0]!;
    const table = rows(docs[file]!, /^\| M\d-/, 5);
    assert.deepEqual(
      table.map((row) => row[0]),
      expectedIds,
      "Task inventory M" + index,
    );
    for (const row of table) {
      const id = row[0]!,
        state = row[1]!,
        deps = row[2]!;
      assert(states.includes(state), id + " invalid state");
      assert.equal(
        deps === "none",
        id === "M0-01",
        id + " missing prerequisites",
      );
      const upstream = new Set<string>();
      const direct = deps.split(", ");
      assert.equal(
        new Set(direct).size,
        direct.length,
        id + " duplicate prerequisite",
      );
      ancestors.set(id, upstream);
      if (deps !== "none")
        for (const dep of direct) {
          const prior = seen.get(dep);
          assert(prior, id + " requires earlier " + dep);

          upstream.add(dep);
          for (const ancestor of ancestors.get(dep)!) upstream.add(ancestor);
          if (state === "TODO" || state === "BLOCKED") continue;
          const provisional =
            ((id === "M1-03" && dep === "M1-02") ||
              (id === "M1-04" && ["M1-02", "M1-03"].includes(dep))) &&
            state !== "DONE";
          assert(
            prior === "DONE" || (provisional && prior === pending),
            id + " requires completed " + dep,
          );
        }
      checkRecord(
        id,
        state,
        docs["plans/records/" + id + ".md"],
        mapped.get(id)!,
      );
      seen.set(id, state);
    }
    const exit = expectedIds.at(-1)!;
    assert(
      expectedIds.slice(0, -1).every((task) => ancestors.get(exit)!.has(task)),
      exit + " must depend on every phase task",
    );
    const phaseStates = expectedIds.map((id) => seen.get(id)!);
    const status = phaseStates.every(unstarted)
      ? "Not started"
      : phaseStates.every((s) => s === "DONE")
        ? "Complete"
        : "In progress";
    assert.equal(
      summary[index]![0],
      "[M" + index + "](" + file.slice(6) + ")",
      "Phase link",
    );
    assert.equal(summary[index]![2], status, "Dashboard M" + index);
    const last = phaseStates.at(-1);
    assert(
      last !== "DONE" || status === "Complete",
      "Incomplete phase M" + index,
    );
  }
  for (const [id, gate] of Object.entries({
    "M1-01": "M0-10",
    "M2-01": "M1-04",
    "M3-01": "M1-04",
    "M4-01": "M2-04",
    "M5-01": "M4-04",
  })) {
    assert(ancestors.get(id)!.has(gate), id + " must follow " + gate);
  }
  for (const [owner, coverage] of mapped) {
    for (const [id, level] of coverage) {
      if (level !== "Partial") continue;
      const full = tasks.find((task) => mapped.get(task)!.get(id) === "Pass")!;
      assert(
        ancestors.get(full)!.has(owner),
        full + " must include " + owner + " for " + id,
      );
    }
  }
  assert(
    tasks.slice(0, -1).every((task) => ancestors.get("M5-04")!.has(task)),
    "Release must depend on every task",
  );
  const active = [...seen]
    .filter(([, state]) => !unstarted(state) && state !== "DONE")
    .map(([id]) => id);
  const listed = dashboard
    .split(/\r?\n/)
    .filter((line) => line.startsWith("**Active tasks**"));
  assert.deepEqual(
    listed,
    ["**Active tasks** — " + (active.join(", ") || "none") + "."],
    "Active task summary",
  );
  const next = dashboard.match(/^\*\*Next task\*\* — (M\d-\d\d|none)\./m)?.[1];
  const complete = tasks.every((id) => seen.get(id) === "DONE");
  assert(
    next &&
      (complete
        ? next === "none"
        : seen.has(next) && !["TODO", "DONE"].includes(seen.get(next)!)),
    "Stale next task",
  );
}
