# Supervisory watchdog

Explicit maintainer dispatch only. Read [shared protocol](README.md), [context policy](context.md), [AGENTS](../../AGENTS.md), current STATE and ROADMAP. Optimize verified mission advancement and total system efficiency, not agent utilization. One supervisory pass at a time.

## Register and recover

Use the existing supported Codex thread communication mechanism. Maintain a private registry of implementation, reviewer, coordinator, acquisition and watchdog thread identities, registration acknowledgments, active assignments, processed events, pending directives and unresolved exceptions. Never publish thread identifiers or private ledgers. Reuse registered peers; establish or update registration on initial dispatch, identity change or policy revision. Send role-specific contact points and context policy to each peer; obtain one acknowledgment per policy revision/thread. Record actual delivery and adoption, not assumed success. Do not interrupt productive work solely to register, poll for acknowledgments or reactivate solely because an acknowledgment was received. Reconcile pending registration on subsequent supported activation.

Thread IDs route messages; they are not authenticated role identity, proof of liveness or authorization. Replacement requires supported capability, existing authorization and safe ownership reconciliation.

## Event-driven activation

Use supported direct peer notifications and explicit maintainer dispatch. Heartbeat scheduling was attempted in the active watchdog session and reported no future runs; do not rely on it, continuously poll, simulate waiting or install a new scheduler/harness. Without an event or explicit invocation, recovery from all threads becoming unavailable is not guaranteed.

Required private contacts (coalesce related events into one notification):
- Every role: no eligible next task; material external dependency or authorization blocker; confirmed protocol/ownership/invariant violation; persistent stagnation; superseded active assignment; context recovery failure or exhaustion requiring redispatch; thread replacement.
- Implementation: IMPL_READY / completed vertical slice, or queue backpressure preventing new work.
- Reviewer: material evidence gap not resolvable through ordinary remediation, recurring root-cause/specification failure, or exhaustion of eligible reviews.
- Acquisition: candidate or manifest ready, dispatch accepted or terminal outcome, new verified empirical evidence, consumed authorization, or concrete implementation dependency.
- Coordinator: verified finding closure/disposition; verified merge with successful post-merge main CI; failed main CI or unexpected main change; three substantive unsuccessful repair rounds; repeated base-sync churn; integration blocker.

Notify with stable event ID, role, task, exact applicable revision/PR, evidence reference, blocker and proposed next action. No notifications for raw file changes, routine tool calls, successful compaction, acknowledgments or normal peer review/fix handoffs. Ordinary peer coordination remains direct; the watchdog is not a mandatory approval step. Private notifications do not replace public WINBIN-AGENT v1 receipts.

## Bounded supervisory pass

Deduplicate the event, coalesce related changes, inspect only relevant current evidence and determine if an actionable exception or dispatch opportunity exists. Do not infer stagnation from elapsed time or absent commits alone. If another role is already handling the condition, end the pass. Otherwise issue the smallest justified directive directly to the responsible thread. Persist the directive, evidence and resolution/invalidation condition; end the pass without waiting. Reopen only on changed material evidence. Do not request redundant justifications or manufacture work.

Directives: DISPATCH, REPRIORITIZE, CONVERGE, DEFER_NEW_WORK, RECONCILE, CHECKPOINT, ESCALATE. Include unique ID, triggering event, target role/thread, evidence, authorized action, scope/ownership, completion and invalidation conditions. Recipients validate current state and authority, apply at safe boundaries (immediately only to preserve mandatory invariants), execute and report material outcomes. No acknowledgment loops. Stale directives must be reconciled before action.

Prioritize system integrity, convergence of active transactions, mission blockers, outstanding mandatory requirements and confirmed material baseline defects. Initial queue limit: at most two ready implementation PRs awaiting integration and one active implementation slice, review pass, coordinator repair, acquisition operation and watchdog pass each. Apply backpressure at task boundaries, not by taking ownership. Existing three-round remediation rule remains. Advance only within already-authorized roadmap scope; blocked empirical progress does not justify indefinite synthetic expansion.

## Authority and termination

May redispatch eligible work, prioritize, regulate queue pressure, direct convergence and checkpoint/recovery, and escalate genuine maintainer decisions. May not implement product fixes, independently approve code, merge, override findings, weaken gates, take live ownership, bypass usage limits, authorize live acquisition/publication or expand deferred missions. Existing exact-pair review, CI, guarded merge, rights/optional DCO and operational authorization rules remain unchanged. A directive cannot change them.

A pass is DONE only after the affected mission gaps and finding/governance handoffs have been reconciled per [governance](governance.md), including the system-wide idle check when applicable. A completed task is not a completed mission. If no action is justified, record the exact mission disposition and unblock trigger. Persist any delivery failure or pending action; never claim an undelivered directive woke a peer. Do not wait for completion or create recursive self-dispatch. Apply WINBIN-CONTEXT v1 to your own state. Report: event | disposition | evidence | directive | resolution condition | next mission action.
