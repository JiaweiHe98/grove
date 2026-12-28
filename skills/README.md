# Grove skill registry

Start with [scope and authoring](AGENTS.md). Use the canonical links below even when a client does not expose repository skills. The relative directory links under `.agents/skills/` point back to these sources for local discovery. Open a canonical file directly if the client cannot follow symlinks. Do not install global copies.

## Development

| Skill | Use for | Boundary |
|---|---|---|
| [development](development/development/SKILL.md) | Implement an authorized engine task | Planning alone cannot start M0 |
| [code-review](development/code-review/SKILL.md) | Review changes and evidence | Review alone grants no repair permission |
| [ui-verification](development/ui-verification/SKILL.md) | Inspect rendered UI and interaction stability | Report missing builds as untested |
| [debugging](development/debugging/SKILL.md) | Reproduce failures and verify authorized fixes | No private samples or unrelated fixes |
| [handoff](development/handoff/SKILL.md) | Resume, checkpoint or transfer ongoing work | A record never renews authorization |

## Engine operations

[Engine readiness](engine/README.md) tracks the boundary for future operator skills. None are active. Knowledge authoring, ingestion, review, relationships, annotation handling, library audits and original archival use the target knowledge repository's seven skills. Do not copy or discover them here.
