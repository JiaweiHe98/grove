# Grove CLI instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md) and [system architecture](../docs/02-system-architecture.md).

## Public entry point and boundaries

- Export the programmatic CLI runner through [cli/index.ts](index.ts) and execute directly via `cli/bin.ts` on Node 24/26.
- Allowed internal imports: `core/index.ts`, `content/index.ts`, `build/index.ts`, `personal/index.ts` (M3), and `reader/personal.ts` (M3).
- Static `build`, `export`, and `check` paths (`cli/export-commands.ts`, `cli/check.ts`) must never import `personal/` modules or read personal repositories. `migrate` (`cli/migrate-commands.ts`), `bind`/`start` (`cli/personal-commands.ts`), and restricted `notes` subcommands (`queue`, `read`, `begin`, `commit`, `archive`, `resume`, `snapshot` in `cli/notes-commands.ts`) are dynamically imported.
- Emit safe error codes and actionable messages without raw bodies, private notes, or unintended path leakage.

## Verification

- Run `pnpm verify` after edits. Exercise CLI exit codes, JSON output, and failure preservation via isolated temporary directories.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
