# Verified engineering lessons

Keep entries short. Record the observed condition, corrective action, verification source and when to recheck. Link decisions rather than copying them. Record unresolved failures in the [issue register](../../plans/issues.md).

## Parser compatibility

The initial TypeScript 7.1.2 selection exceeded the ESLint parser's supported peer range. See [ADR 0001](../decisions/0001-development-toolchain.md) for the compatible pin. On the next compiler or parser change run `pnpm peers check` and `pnpm verify` before accepting it.

## A valid task number cannot prove completion

The original structural checks accepted a missing final task, an unknown case and a DONE row without evidence. [Plan regressions](../../tooling/plan.test.ts) exercise these failures in memory. Preserve both rejection tests and a valid path to completion when changing the task schema. Check the reported evidence separately during review.
