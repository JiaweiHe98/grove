# Agent workflow

## Starting a task

Follow [AGENTS.md](../../AGENTS.md). Identify the authorized task, prerequisites, existing changes and relevant contracts. Reconcile the [phase plan](../../plans/README.md) with actual files and evidence. A plan does not grant permission. State scope and exclusions. Record intended tests, failure conditions and rollback before implementation.

Use TODO for planned work and READY when prerequisites are verified. Move an authorized task to IN PROGRESS, then REVIEW. Use BLOCKED with a reason and recovery step for missing dependencies or failed gates. Use PENDING APPROVAL for a technically verified candidate awaiting confirmation. Use BLOCKED for decisions that prevent technical verification. Resume only after resolution. Reopen DONE tasks when contrary evidence emerges.

## Decision rights

Choose local names, decomposition, routine compatible tools, tests and scoped behavior-preserving refactors independently. Ask before changing product behavior, replacing a core technology, breaking data compatibility, restructuring broadly or altering a settled rule. Record material tradeoffs in [decisions](../decisions/README.md). Never weaken privacy or verification unilaterally. During visual review continue only independent work.

## Definition of done

- The requested scope and every applicable task condition are met. No unapproved behavior changes, unrelated edits or placeholders remain.
- Formatting, lint, types, relevant positive, negative, integration and regression checks pass. Any required UI evidence is viewed, shared and approved where required.
- Review the actual change against its contracts, privacy boundaries, dependencies and rollback. Resolve blocking findings and rerun affected checks.
- Update affected contracts, changelog, task status, evidence and next step. No required check is missing. Pending approval remains open.

## Handoff

Record the task ID, outcome, changed areas, reproducible commands, expected versus observed results, safe evidence references, failures, unrun checks, pending decisions, debt and next authorized step. Distinguish working tree edits from commits and release. Keep machine-specific links in the conversation only. Never include private evidence in public records.

## Evidence and exceptions

Keep technical completion, tests, review and user approval separate in a [task record](../../plans/records/README.md). Follow [case assignments](../../plans/coverage.md) even when a phase row lists only representative checks. PENDING APPROVAL means all scoped technical work is verified and a specific candidate has been shared. Only [the M1 exceptions](../../plans/M1-reader.md) allow a dependent task to proceed on that basis. Any other missing decision blocks dependent work. Close a phase only after all its tasks are DONE with evidence. Reopen dependent results invalidated by a changed prerequisite. Mark affected descendants BLOCKED with a recovery step.

| Situation | Action and restart condition |
|---|---|
| Scope grows or a new feature arrives | Compare authorization, interfaces, affected cases and effort. Split independently testable steps under the current parent before continuing. Keep parent gates intact. Defer unrelated changes and seek approval for behavior changes |
| Contracts disagree or implementation diverges | Record both references, actual behavior and impact. Pause only disputed work. Apply settled decisions. Escalate unresolved product choices and record the resolution before resuming |
| Repeated failure or unsuitable technology | Preserve a minimal failing case. Change one hypothesis per attempt. Stop identical retries. Compare alternatives on the same inputs, costs, risks and reversibility. Follow the M0 search stop rule |
| Unrelated defect or deferred cleanup | Register an [issue](../../plans/issues.md) or [debt](../../plans/technical-debt.md). Keep unauthorized fixes out of scope. Blocking findings prevent acceptance |
| Missing environment or evidence | Record Not run or Blocked with the missing dependency, attempted recovery and exact rerun procedure. Never substitute mock output |
| Interruption or shrinking context | At safe checkpoints save progress, changed public paths, last passed and failed checks, pending work, approvals and next command. Respect an immediate stop. On resumption reconcile actual state before retrying writes |
| Privacy concern or data loss | Stop affected processing and delivery immediately. Isolate unsafe output without opening it. Notify the user with a safe summary. Require program-only proof of containment and recovery before resuming. Never attach the material to an issue |

Before M1–M4 work, split large parent rows into scoped checklists in their records. Include interfaces, negative controls, dependencies, verification and rollback per step. Keep the 30 parent IDs stable. The checker validates parent gates only. Review checklist completion manually.
