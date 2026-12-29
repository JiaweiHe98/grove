import assert from "node:assert/strict";
import { posix } from "node:path";
import { readlinkSync, readdirSync, readFileSync } from "node:fs";
import { test, expect } from "vitest";
import type { Documents } from "./plan.js";
import { checkLinks, publicDocs, productAreas } from "./public-docs.js";

const registry = "skills/README.md";
const map = "docs/agent/project-map.md";
const routes = "docs/agent/context-routing.md";
const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
const scopes = ["docs", "plans", "skills", "tooling", "prototypes"];
const required = [
  "development",
  "debugging",
  "handoff",
  "code-review",
  "ui-verification",
];
const aliases = Object.fromEntries(
  readdirSync(".agents/skills")
    .filter((name) => name !== ".DS_Store")
    .map((name) => [
      name,
      readlinkSync(".agents/skills/" + name).replaceAll("\\", "/"),
    ]),
);

function checkAgents(
  docs: Documents,
  links: Record<string, string>,
  areas: string[],
) {
  const root = docs["AGENTS.md"]!;
  for (const dir of areas) {
    const path = dir + "/AGENTS.md";
    assert(
      docs[path]?.includes("](../AGENTS.md)"),
      "Missing scoped instructions " + dir,
    );
    assert(
      root.includes("](" + path + ")") &&
        docs[map]!.includes(
          "](" + posix.relative(posix.dirname(map), path) + ")",
        ),
      "Unmapped instructions " + dir,
    );
  }
  const registered = Array.from(
    docs[registry]!.matchAll(/^\| \[([\w-]+)\]\(([^)]+\/SKILL.md)\)/gm),
  );
  const names = new Set<string>();
  const paths = Object.keys(docs).filter((path) => path.endsWith("/SKILL.md"));
  for (const path of paths) {
    const text = docs[path]!.replaceAll("\r\n", "\n");
    const header = text.match(
      /^---\nname: ([a-z0-9]+(?:-[a-z0-9]+)*)\ndescription: ([^\n]+)\n---\n/,
    );
    assert(
      header &&
        header[1]!.length < 64 &&
        header[2]!.trim() &&
        !/:\s|\s#/.test(header[2]!) &&
        text.slice(header[0].length).trim(),
      "Invalid skill metadata or empty instructions " + path,
    );
    const name = header[1]!;
    assert(!names.has(name), "Duplicate skill " + name);
    names.add(name);
    const category = path.split("/")[1];
    assert(
      path === "skills/" + category + "/" + name + "/SKILL.md",
      "Skill directory mismatch",
    );
    assert(
      registered.some(
        ([, label, target]) => label === name && "skills/" + target === path,
      ),
      "Unregistered skill " + name,
    );
    assert.equal(
      links[name],
      "../../skills/" + category + "/" + name,
      "Stale discovery alias " + name,
    );
    assert(
      docs[routes]!.includes("/" + path + ")"),
      "Missing context route " + name,
    );
  }
  for (const name of required)
    assert(names.has(name), "Missing workflow " + name);
  assert.equal(registered.length, names.size, "Registry mismatch");
  assert.equal(Object.keys(links).length, names.size, "Orphan discovery link");
  for (const [file, body] of Object.entries(docs)) {
    if (
      !file.endsWith("AGENTS.md") &&
      !file.endsWith("SKILL.md") &&
      !file.startsWith("docs/agent/") &&
      file !== registry
    )
      continue;
    for (const [, cli, command] of body.matchAll(
      /(?:`|^\s*)(pnpm|grove)[ \t]+([^`\r\n]+)/gm,
    )) {
      assert(
        cli === "pnpm" &&
          (command === "peers check" ||
            Object.hasOwn(scripts, command!.split(" ")[0]!)),
        "Unavailable command in " + file,
      );
    }
  }
}
test("current directory rules, registry and discovery aliases agree", () => {
  checkAgents(publicDocs, aliases, [...scopes, ...productAreas]);
});
test("new modules require scoped instructions", () => {
  expect(() =>
    checkAgents(publicDocs, aliases, [...scopes, "synthetic-module"]),
  ).toThrow("Missing scoped instructions");
});
test("stale discovery aliases fail without following the target", () => {
  expect(() =>
    checkAgents(publicDocs, { ...aliases, debugging: "../obsolete" }, scopes),
  ).toThrow("Stale discovery alias");
});
test.each([
  [registry, "[handoff]", "[transfer]", "Unregistered skill"],
  [
    "skills/development/handoff/SKILL.md",
    "description:",
    "purpose:",
    "Invalid skill metadata",
  ],
  [
    routes,
    "/debugging/SKILL.md",
    "/obsolete/SKILL.md",
    "Missing context route",
  ],
  [
    "tooling/AGENTS.md",
    "pnpm verify",
    "pnpm missing-check",
    "Unavailable command",
  ],
  [map, "pnpm verify", "grove start", "Unavailable command"],
])("rejects broken routing in %s", (file, from, to, error) => {
  expect(publicDocs[file]).toContain(from);
  expect(() =>
    checkAgents(
      { ...publicDocs, [file]: publicDocs[file]!.replace(from, to) },
      aliases,
      scopes,
    ),
  ).toThrow(error);
});
test("duplicate skill names across categories are rejected", () => {
  const path = "skills/development/handoff/SKILL.md";
  expect(() =>
    checkAgents(
      { ...publicDocs, "skills/engine/handoff/SKILL.md": publicDocs[path]! },
      aliases,
      scopes,
    ),
  ).toThrow("Duplicate skill");
});
test.each([
  [map, "tooling/plan.ts"],
  ["docs/agent/lessons.md", "0001-development-toolchain.md"],
])("rejects a stale file or decision in %s", (file, target) => {
  expect(publicDocs[file]).toContain(target);
  expect(() =>
    checkLinks({
      ...publicDocs,
      [file]: publicDocs[file]!.replace(target, "missing.md"),
    }),
  ).toThrow("unresolved path");
});
