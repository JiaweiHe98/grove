# Contributor tooling instructions

Follow the [root guide](../AGENTS.md) and [testing policy](../docs/development/testing.md). This directory verifies public repository contracts. Product behavior belongs to authorized phase work.

- Restrict discovery to named public inputs. Do not traverse personal stores, ignored reviews, generated output or arbitrary link targets. Check skill aliases against expected relative paths before following them.
- Keep checks deterministic, offline after installation and read-only against live progress. Use in-memory substitutions or isolated synthetic copies for invalid documents. Never print raw evidence or candidate payloads in diagnostics.
- Pair a valid transition with a regression that fails for the intended reason. Check that a new gate still permits legitimate work, especially provisional M1 dependencies. Keep [planning rules](../plans/AGENTS.md), [skill rules](../skills/AGENTS.md) and fixtures aligned.
- Run `pnpm verify`. For changes to supported runtimes or dependencies follow [maintenance](../docs/development/maintenance.md). Document limits of automation.
