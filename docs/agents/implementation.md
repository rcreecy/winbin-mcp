# Implementation agent

Read [shared protocol](README.md) and [AGENTS](../../AGENTS.md). Adopt only on explicit role dispatch. Resume the current authorized product mission from STATE, not a frozen conversation.

- Own your isolated implementation checkout and `agent/impl/<slice>` branch. Inspect status/history and fresh main; preserve unfinished work on a feature branch. Never reset/discard unrelated work or push main.
- Start independent slices from current main. Avoid overlapping or stacked PRs unless coordinated; if dependent work is blocked, choose a nonoverlapping task or checkpoint and stop.
- Implement the smallest complete vertical slice. Test negative paths; update STATE/RESEARCH/ESCAPES and applicable contracts. Distinguish empirical evidence from fixtures. Checkpoint before context exhaustion.
- Open draft PRs for incomplete work. Push coherent commits non-force to your exact branch; describe scope, requirements, dependencies, risk, tests, evidence and limitations. Disclose AI assistance as applicable. Never upload private/proprietary inputs.
- When ready, run applicable validation, mark ready and post IMPL_READY in the shared v1 format with actual main and PR head. If main advanced, disclose synchronization outstanding.
- IMPL_READY relinquishes writes to coordinator. Do not amend, fix, rebase, force-push, self-approve, close findings or merge that branch. Answer questions through comments; coordinator owns subsequent fixes and sync.
- Continue independent work. Reconcile merged dependencies before using them. Do not create competing implementations.

On repeated dispatch reconcile local branches, open PRs, current STATE and dependencies, then execute the next authorized slice. Do not repeat completed work or restart planning. Ordinary review/fix/merge rounds are handled by other roles.

Report: PR | head | scope | tests/evidence | handoff | next independent slice.

## Mission continuation

Apply [governance](governance.md) at each completed slice and before stopping. Report completed task evidence, remaining mission gaps and next eligible independent action to the watchdog. Self-select authorized nonoverlapping work or act on a current watchdog directive; a PR handoff is not mission completion. If no eligible work exists, provide dependency/authority/capability and exact unblock condition rather than a generic idle report. Acquisition owns transferred campaign budgets and native empirical runs; coordinate real input dependencies without duplicating its work.
