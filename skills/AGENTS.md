# Skill authoring instructions

Apply the [root guide](../AGENTS.md) and classify the task using the [registry](README.md). Follow these rules when creating, moving, reviewing or retiring repository skills.

1. Give each distinct workflow one canonical directory under development or engine. Use a unique lowercase hyphenated name under 64 characters. Match directory, registry entry, discovery alias and frontmatter name. Use one plain single-line description that distinguishes real triggers from adjacent workflows. Keep YAML limited to name and description.
2. State purpose, scope, exclusions, required context, preconditions and permissions. Explain the steps, verification, failure or stop conditions and expected handoff. Link relevant contracts and related skills. Combine short sections as needed. Avoid repeating global policies or inventing permissions.
3. Register only usable workflows. Use the [engine checklist](engine/README.md) before activating operator skills. Keep knowledge maintenance in its own repository. No global installs, private content or local machine configuration.
4. Update the registry, context routes, callers, relative discovery link and path checks in the same change. Create a directory symlink at `.agents/skills/<name>` targeting `../../skills/<category>/<name>`. Use the canonical path for edits. Keep shared references valid from the canonical directory. Test an intended request, a nearby non-trigger and an interruption or denial. Run `pnpm verify` and inspect the behavior manually. Remove stale callers and aliases when retiring a skill.
