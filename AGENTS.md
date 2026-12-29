# Grove engine agent guide

Keep repository prose, plans, comments, diagnostics, commit messages and UI in English. Preserve multilingual input literals where behavior depends on them. Conversation language follows the user.

## Start here

1. Read [requirements](docs/01-product-requirements.md), [architecture](docs/02-system-architecture.md) and [boundaries](docs/03-repository-structure.md), in order.
2. Check [progress](plans/README.md), [roadmap](docs/12-implementation-roadmap.md), [acceptance](docs/13-acceptance-criteria.md) and the [workflow](docs/development/workflow.md). Verify prior evidence, [case ownership](plans/coverage.md), [task records](plans/records/README.md) and the authorized scope. Tooling exists. Product implementation requires explicit authorization. Begin with M0. Freeze synthetic inputs, expected outcomes, failures and evidence before planning pages.
3. Follow the [development skill](skills/development/development/SKILL.md), [engineering rules](docs/development/engineering.md), [module boundaries](docs/development/architecture.md), [testing policy](docs/development/testing.md) and [Git rules](docs/development/git.md). Use [code review](skills/development/code-review/SKILL.md) before completion. See the [document map](README.md) for contracts 04–11.
4. For UI work use [UI verification](skills/development/ui-verification/SKILL.md). Run E2E and measure movement throughout interactions. Open and share actual screenshots. Obtain user approval for first baselines and intentional layout changes. Compare other iterations to approved baselines yourself. Prototypes establish style only.
5. Apply the [exception rules](docs/development/workflow.md) on interruptions or conflicts. Update the task and handoff, record changes in [CHANGELOG](CHANGELOG.md) and report real evidence. Never claim an unverified pass. Never push automatically.

## Local instructions and continuity

Before editing, follow [context routing](docs/agent/context-routing.md) and explicitly read applicable AGENTS.md files from root to target. Check every affected area, including [core](core/AGENTS.md), [content](content/AGENTS.md), [search](search/AGENTS.md), [reader](reader/AGENTS.md), [build](build/AGENTS.md), [personal](personal/AGENTS.md), [cli](cli/AGENTS.md), [docs](docs/AGENTS.md), [plans](plans/AGENTS.md), [skills](skills/AGENTS.md), [tooling](tooling/AGENTS.md), [prototypes](prototypes/AGENTS.md) and [tests](tests/AGENTS.md). A canonical skill and its discovery alias share the same rules. Local instructions add detail within scope and cannot relax global privacy, evidence or authorization requirements. Stop disputed work if instructions conflict.

Use the [agent index](docs/agent/README.md), [project map](docs/agent/project-map.md) and [registry](skills/README.md) to find authoritative sources. Use [debugging](skills/development/debugging/SKILL.md) for failures and [handoff](skills/development/handoff/SKILL.md) to checkpoint or resume. Apply the [memory policy](docs/agent/memory-policy.md). For documentation or tooling outside product phases, leave product tasks unchanged. Read-only requests require no record edits.

## Authority and privacy

- D01–D18 are user decisions. D19–D39 are delegated decisions. Do not reopen settled choices. Ask before changing product behavior, core technology, compatibility, major structure or acceptance rules. Resolve routine implementation details independently.
- Use synthetic inputs only. Keep real knowledge, annotations, identities, machine paths and private reviews outside this public repository. Never search personal data to locate instructions. Knowledge work starts in the target library's AGENTS.md and seven skills, using its local reference to these docs. Engine work needs no private repository.
- Agent Keep Out overrides every task and category, including searches, Git diffs, history, logs and screenshots. Use only filtered interfaces and programmatic snapshots without text. Stop affected work if unavailable. Never read note drafts or parked copies. Check protected simulations by program only, with no sample in evidence. Authorized note-derived changes stay isolated. Park if withdrawal or protection wins. Preserve prior commits.
- Default library name is Library. The English reader is read-only. Static packages have no application backend or private data. For partial exports enumerate dependencies, prepare separate variants as needed and obtain review of the exact candidate. Exclude all identifiable unselected material. Recheck changes under 02 and 10.
- Never edit or delete originals. Leave unsafe packages in place, tracked externally without duplicate ingestion. Confirm retirement of published knowledge, merges, major corrections and large refactors first. Record every subsequent change to committed material.
