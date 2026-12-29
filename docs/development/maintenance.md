# Toolchain maintenance and release policy

## Dependency lifecycle

Use Node 26.13.1 as the reference from .node-version and Node 24.24.0 as the second tooling check. CI exercises both versions with pnpm 11.25.0. These are tooling checks only. Keep package engines, packageManager, lockfile, CI and [setup instructions](../../README.md) aligned. Check patch floors when a supported runtime changes. Because `@types/node` tracks the Node 26 reference line, confirm Node 24 API compatibility by running checks on Node 24 rather than relying on `tsc` alone.

At each phase start and before release review outstanding advisories, support windows, license changes, peer ranges and upgrade needs. Triage known problems when reported. Record impact, affected paths, mitigation and a retest in the [issue register](../../plans/issues.md). No unattended upgrade or publication.

- Agents may apply compatible scoped fixes within authorized maintenance. Pin direct versions, inspect transitive changes and install scripts, check offline and bundle impact and run peer checks. Do not silently relax the release-age policy.
- For major changes compare alternatives, document migrations and rollback, and record an [ADR](../decisions/README.md). Obtain approval before replacing core tools, dropping compatibility or changing behavior.
- Verify a clean checkout without global product packages or private repositories. On both reference runtimes run a frozen install, peer checks and verification. Repeat offline with a primed store. Exercise affected builds, contracts, browsers and migrations when available. Record exact versions, platform and failures.
- If an upgrade fails, restore the compatible manifest, lockfile and configuration as one reviewed change. Reinstall and rerun the failing case. Preserve user changes and persistent data.

## Versioning and release

Use Semantic Versioning for the engine. Development snapshots identify their source revision. Use prerelease identifiers such as 0.1.0-rc.1 for candidates and an unqualified version only for approved releases. After 1.0 use patch for compatible fixes, minor for compatible features and major for incompatible public changes. During 0.x flag breaking changes explicitly and advance the minor version. Do not assign a product version during tooling preparation.

Version knowledge and personal schemas independently of engine versions and of each other. Before a candidate document supported read and write versions, compatibility changes and upgrade paths. Preserve supported prior data or obtain explicit approval for a migration. Unknown formats stay read-only. Test authorized upgrades on copies, including interruption, verified backup restore and old-engine compatibility with restored data. Source rollback alone cannot recover data.

At M5-04 reconcile all 59 release results, outstanding defects, debt, visual confirmations, performance retests and independent restores against the exact candidate. Move the reviewed Unreleased notes under the approved version and date, list limitations and migration and rollback instructions. Keep the last usable artifact. A changed candidate requires affected checks and approvals again. A completed review never authorizes a tag, push, deployment or publication. Obtain explicit instructions for each action. On failure stop delivery, restore the last verified artifact and follow [recovery rules](../03-repository-structure.md).
