# Grove personal service instructions

Follow the [root guide](../AGENTS.md), [module boundaries](../docs/development/architecture.md), [annotation system](../docs/05-annotation-system.md), and [data contracts](../docs/10-data-and-storage.md).

## Public entry point and boundaries

- Export the local personal service, binding validation, lock manager, and domain services through [personal/index.ts](index.ts).
- Allowed imports: `../core/index.js`, Node built-ins, `fastify`, and `zod`.
- Forbidden imports: `content/`, `build/`, `search/`, `reader/`, and `cli/`.
- Default to loopback `127.0.0.1` at a fixed configurable port (`1024..65535`). Fail with `PORT_IN_USE` on conflict rather than drifting ports. Non-loopback bindings (`--host`) are explicit opt-in for LAN, Tailscale/VPN, or local Docker use and enforce TCP peer CIDR allowlists (`--allowed-cidr`, defaulting to loopback + private/VPN ranges without allowing public internet peers) plus allowed origins (`--allowed-origin`).
- Enforce TCP peer CIDR, Host, Origin, `Sec-Fetch-Site`, `HttpOnly; SameSite=Strict` session cookie, `X-Grove-CSRF`, `X-Grove-Binding`, and `:libraryId` checks on every protected request. Revoke prior session credentials on every rebind, including A-to-B-to-A switches.
- Keep all writes durable via same-directory temporary file, `fsync`, atomic rename, and cross-process lockfiles under `$GROVE_HOME/locks/`.

## Failure modes and privacy

- Never read or expose note drafts, parked copies, or private note text in logs, errors, SSE events, or session payloads.
- Disable Fastify request logging and sanitize all HTTP error responses so raw request bodies, cookies, CSRF tokens, and absolute filesystem paths never leak.
- Reject unknown schema versions, mismatched `libraryId`, duplicate partition files, stale revisions, and reused `operationId` with mismatched payloads without modifying or resetting existing data.
- Never auto-commit to Git via web endpoints, execute arbitrary filesystem operations, or expose article-write endpoints. Restricted CLI `notes` operations (`queue`, `read`, `begin`, `commit`, `archive`, `resume`, `snapshot`) live in `notes-workflow.ts` and `git-isolated.ts`, using temporary `GIT_INDEX_FILE` commits so unrelated user staging stays intact, never running `git push`, and enforcing fail-closed `Agent Keep Out` checks across `noteLock -> knowledgeCommitLock -> operationLock -> grantsLock`.

## Verification

- Run `pnpm verify` after edits and after coordinator registration in `tsconfig.node.json` and `package.json`.
- Exercise isolated temporary copies of synthetic fixtures and isolated `GROVE_HOME` directories in `tests/m3-01-binding-and-service.test.ts`, `tests/m3-02-notes-and-state.test.ts`, `tests/m3-02-lock-worker.ts`, and `tests/m3-04-notes-workflow.test.ts`.
- Never read or reference real knowledge libraries or personal repositories during tests or development.
- Related workflows: [development](../skills/development/development/SKILL.md), [debugging](../skills/development/debugging/SKILL.md), and [code review](../skills/development/code-review/SKILL.md).
