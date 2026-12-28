# Documentation instructions

Apply the [root guide](../AGENTS.md) first. Use the [context routes](agent/context-routing.md) to select contracts. Keep documentation in English and retain exact multilingual test literals.

- Documents 01–13 own product behavior. Preserve public paths, IDs, field names, numerical boundaries, negative cases and decision provenance. For behavior changes obtain authorization, then update related contracts, scenarios, [coverage](../plans/coverage.md) and task expectations together.
- Keep implementation conventions in [development](development/engineering.md). Record durable engineering choices in [decisions](decisions/README.md). Link superseded decisions in both directions. Never silently promote a proposal to a product requirement.
- Update the [project map](agent/project-map.md) when entry points change. Apply [memory policy](agent/memory-policy.md) when retaining a lesson. Prefer links over copies. Mark future capabilities explicitly.
- Run `pnpm verify`. Review meaning against the original requirement, including failures and scope boundaries. Link checks cannot detect a changed promise.
