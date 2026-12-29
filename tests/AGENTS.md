# Synthetic tests and fixtures instructions

Follow the [root guide](../AGENTS.md), [testing policy](../docs/development/testing.md) and [acceptance criteria](../docs/13-acceptance-criteria.md). This directory holds synthetic expectations, frozen schemas, runtime environment checks and reproducible synthetic fixtures.

## Entry points and ownership

- [Frozen expectations](expectations/README.md) define independently authored expected outcomes, reading budgets, Unicode coordinates, protection verdicts, reader tool checks and negative controls.
- [Frozen v1 schemas](schemas/README.md) define Draft 2020-12 contracts and strict runtime validators for configuration, records, favorites, notes, `$GROVE_HOME` and built-in routes.
- [Reproducible synthetic libraries](fixtures/README.md) provide dual libraries (`lib-alpha`, `lib-beta`), synthetic personal stores and invalid standalone controls with SHA-256 manifests.
- Additional M0 verification suites live under `core-contracts/`, `search-feasibility/` (Pagefind 1.6.0 feasibility and `D23` landing checks), `privacy-sim/` (program-only Agent Keep Out simulation), `motion-harness/` (Chromium and WebKit frame-by-frame sampling) and `scale-probe/` (deterministic 1,000/10,000 load datasets, `D39` protocol and ADR 0003 sharding probe).
- Keep expected values independent of implementation output. Never lower an assertion, skip a failing control or copy generated output back into an expectation file.
- Keep all data strictly synthetic. Never import, copy, inspect or reference real knowledge libraries, personal repositories, device paths, real user identities or protected samples.
- Separate public contract JSONs and test scripts from intentionally invalid synthetic fixture files. Do not register intentionally broken fixtures in public document link checks.

## Verification and boundaries

- Permitted dependencies are Node built-ins, pinned test tooling and repository helpers within scope. Browser environment checks must never import Node built-ins or server frameworks.
- Prohibited behaviors include filesystem writes outside isolated temporary directories during tests, network requests, reading ignored local evidence or writing real personal data.
- Failure modes to cover for every contract include malformed inputs, boundary values, missing assets, version mismatches, stale responses, scope leakage and deliberately wrong expectations that must fail.
- Run `pnpm verify` and `pnpm peers check` after changing tests, schemas or fixtures. Run `pnpm test:browser` for browser search/motion suites and `pnpm probe:scale` for 1,000/10,000 load measurements.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md) and [code review](../skills/development/code-review/SKILL.md).
