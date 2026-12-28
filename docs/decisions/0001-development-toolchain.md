# 0001 · Development toolchain

Accepted for repository preparation, 2026-12-27. Scope covers contributor tooling only. See [02](../02-system-architecture.md) and [M0](../../plans/M0-foundation.md).

We need useful checks before a product exists. A documentation-only setup leaves broken cross-references undetected. Installing the full reader and service stack would introduce untested runtime choices. Use pinned pnpm, a frozen lockfile, strict TypeScript, ESLint, Prettier and Vitest for tooling. Reserve Playwright for M0 browser checks.

Use Node 26.13.1 as the reference runtime. Allow the Node 24.24 LTS line for local tooling. TypeScript 7.1.2 exceeded the parser's peer range. Pin 6.0.3 and check with `pnpm peers check`. A project-local ignored store avoids switching stores between isolated and regular shells at the cost of disk space.

Revisit on parser support changes or product compatibility evidence. Revert manifest, lock and configuration together and reinstall from the matching lock. No product data migration is involved.
