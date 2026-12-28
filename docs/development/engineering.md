# Engineering standards

Use the [setup guide](../../README.md) and the locked toolchain. TypeScript runs in strict mode with checked indexed access and exact optional properties. Keep production and test dependencies separate. Extend lint, type and test coverage to each new source tree in its first change.

- Use English names that express domain intent. Prefer small cohesive functions, explicit public types and direct control flow. Explain invariants, tradeoffs and unusual failure paths in comments. Avoid arbitrary line limits, speculative frameworks and unrelated cleanup.
- Accept unknown external values at boundaries. Validate structure, identity, authorization and versions before use. Use Zod for planned runtime schemas. Avoid explicit any, unchecked casts and suppressions. Document any unavoidable exception beside its narrowest use with a removal condition and test.
- Make invalid states distinguishable. Return actionable, safe errors. Retain user input on failure. Never swallow exceptions, claim a failed write succeeded or log private payloads. Inject clocks and randomness for repeatable tests.
- Keep presentation separate from rules and persistence. Prefer static HTML and CSS Modules with shared variables. Use React only for interactive islands. Respect language, keyboard, loading, empty and error states.
- Reuse existing capabilities before adding a dependency. Record purpose, maintenance, license, bundle and offline impact, compatible versions and alternatives. Pin direct versions and review lock changes together. Check peers. Escalate core replacements through an [ADR](../decisions/README.md).
- Remove debug output and placeholders before completion. Register remaining debt against a task with impact, owner, next action and a retest condition. Blocking defects keep the task open.

Follow the [maintenance policy](maintenance.md) for dependency changes and release preparation. Apply the [M0 setup checklist](../../plans/M0-foundation.md) before introducing product modules.
