# Mission lifecycle and finding reconciliation

Consolidates the watchdog/context and mission-gap proposals in drafts #18 and #23 with the actual five-role workflow. Applies prospectively upon ordinary reviewed acceptance. No new product requirements, operational grants, role identities, privileged workflow, scheduler, external harness or database. Existing WINBIN-AGENT v1, exact-pair review, three-platform CI, merge guards, rights and security requirements remain authoritative. DCO trailers are optional under current CONTRIBUTING; factual rights obligations remain. Never fabricate certification or use a PR/comment to enlarge authority.

## Standing maintainer risk decision

The December 12, 2026 Final Maintainer Steering Directive adopts the [Research Charter](../../RESEARCH-CHARTER.md) and accepts residual uncertainty in the metadata-only operating model. Use a documented good-faith basis and existing standing operational scope for materially equivalent activities. Reopen the decision only for a material change, a confirmed restriction, a missing necessary permission, or an unsupported basis. A scoped gap stops the affected operation. Continue independent eligible work. A passing check, registration digest or internal risk acceptance supplies no external permission and closes no verification gate.

Track the affected operation and acceptance condition, gap category, available evidence and standing decision, owner, exact unblock condition, and independent work in the existing [historical blocker ledger](../development/B1-M5-VHIST-BLOCKERS.md) and private mission register. Preserve private sources and supporting agreements outside the repository.

### Requirements discipline

Classify findings as mandatory requirements or confirmed violations, concrete unresolved dependencies, recommended mitigations, advisory observations, or accepted residual uncertainty. Before proposing a new mandatory control, cite the applicable authority, demonstrated material risk, or explicit maintainer approval. Record the affected operation, observed evidence, and the least restrictive control that satisfies the requirement. Route changes to reviewed campaign conditions through independent review. A precaution or an inability to rule out hypothetical exposure does not establish a violation. Escalate material new evidence within the existing standing risk decision.

For source custody, qualify the actual storage and processing scope under the [historical acquisition policy](../development/HISTORICAL-ACQUISITION-POLICY.md). Known copying to unauthorized custody or retention beyond the approved scope is a concrete dependency for the affected input. The presence of backup or synchronization software alone is advisory. Prefer reusable environment qualification and deterministic checks for standing maintenance. Product-specific inspection, system-wide changes or repeated operator attestations require an applicable basis.

## 1. Mission is not a task

Maintain one private watchdog-owned mission-gap registry derived from accepted ROADMAP, VERIFICATION, ADRs, STATE, actual evidence, open findings and the maintainer's current bounded authorization. Seed from the current historical M3/M5 and V-HIST-01 mission; M4 remains deferred. Do not copy stale task limits into a new grant or infer authorization from the roadmap.

Record mission ID, objective, authority reference and expiration/budgets, gap ID, requirement/gate, owner, established/missing evidence, dependencies, status, next eligible action, completion predicate, unblock trigger and PR/evidence references. Use OPEN, ACTIVE, WAITING, BLOCKED, SATISFIED or DEFERRED. Separate private task state from authoritative product acceptance. Reconcile on meaningful events, not every tool call.

A PR merge, completed experiment, fulfilled directive or idle role is not mission completion. A pass can finish while a mission remains active. On any meaningful handoff, verified main CI, experiment result, finding disposition, changed dependency or authority, context recovery, or proposed idle, recompute affected gaps. Prioritize system integrity, convergence, critical-path empirical inputs, required verification, material baseline defects and nonoverlapping roadmap work. Select concrete bounded tasks with explicit evidence acceptance and authority; no speculative expansion solely to keep agents busy.

## 2. Mandatory continuation and all-idle gate

At task boundary each role must either (a) execute the next eligible independent task, (b) hand off actionable dependency/next task to the appropriate peer and watchdog, or (c) record a genuine blocker and exact unblock condition. Ordinary peer coordination remains direct; watchdog is not a routine approval gate. The role may end a bounded pass after durable state and actual handoff, but must not label the mission complete.

Before reporting all agents idle or no eligible work, watchdog must reconcile:
- current main, applicable post-merge CI, open PRs/drafts, ownership and outstanding review/fix handoffs;
- all remaining authorized mission gaps, evidence dependencies, explicit campaign budget balances, supported capabilities and alternative independent tasks;
- open review findings, verified-but-open findings, unresolved governance drafts and pending directives/deliveries.

If any actionable item exists, dispatch the highest-value eligible task to the registered responsible role, record delivery result, and continue independent dispatches where ownership/capacity permit. Do not stop at listing recommendations. A pending or failed delivery is not a completed handoff; retry only on supported activation and changed eligibility, reconcile unknown actions before repetition. Recipients execute valid directives at safe boundaries, checkpoint and emit the material outcome event, including inability to execute. No polling, self-wakeup loops or unnecessary acknowledgments.

If no eligible work exists, record one of MISSION_SATISFIED (all acceptance predicates evidenced), MISSION_BLOCKED (specific missing prerequisite, owner, smallest next experiment/action, authority needed if any, trigger), or MISSION_PAUSED (explicit maintainer instruction or runtime/capability/usage unavailability). WAITING_FOR_PEER/CI is not terminal and must retain owner, evidence and expected event; do not manufacture work during waits. Report undelivered directives and unavailable peers explicitly. On next supported activation, recover and reconcile before action. If every thread becomes unavailable and no supported trigger exists, autonomous wakeup is not guaranteed; escalate one compact recovery instruction rather than claim continuous execution.

## 3. Findings must converge

One finding identity across reviewer ledger, ESCAPES, GitHub issue, remediation PR and closure. Every confirmed material finding has severity/confidence, original revision/reproduction, invariant, owner, state, last meaningful action, next action/trigger and evidence. Reuse IDs, deduplicate, preserve history. Lifecycle: CONFIRMED → ASSIGNED → FIX_READY → VERIFIED → CLOSED, or evidence-backed REJECTED/SUPERSEDED; BLOCKED with reason and trigger may occur at any nonterminal stage. Existing private ledger states may map to these without migration. Do not fabricate missing transitions.

Reviewer owns independent verification, including original failure and regression on exact current revision or earlier proof with verified ancestry and unchanged relevant behavior. Coordinator owns administrative closure after verified acceptance on main or evidence-backed rejection/supersession. A passing CI run, agent's self-reported fix, age or merged PR alone does not close a finding. Post source, review and PR/merge references (or pre-PR repair revision), close issue, verify actual closed state, update private ledgers and notify watchdog. If code still fails, assign narrow remediation; if evidence unavailable, record explicit blocker. Do not reopen fixed work solely for clerical closure.

Every reviewer/coordinator pass reconciles outstanding actionable findings even when no PR is ready. Watchdog reconciles finding handoffs on material events and before idle. A verified-but-open item is eligible closure work; an unowned confirmed issue is eligible triage. At next supported activation flag any actionable finding unchanged across two relevant reconciliation events or older than 24 hours without recorded action/trigger; assign or escalate a specific blocker. Age is a triage signal, not evidence of defect or permission to close; no timer/polling dependency. Do not starve normal critical-path work; batch bounded reconciliation. Record repeated defect families and coordinate targeted regression sweeps when justified.

## 4. Governance integration and draft hygiene

Drafts are proposals, not authority. Consolidate overlapping governance changes from #18/#23 in this successor; preserve useful context, watchdog and mission-gap contracts, current five-role ownership and optional-DCO policy. Existing branches remain untouched until current owners reconcile. Before successor merge, independently verify coverage against both drafts and record any intentionally superseded clauses and rationale. After successor is accepted on main and its post-merge CI passes, coordinator verifies no unique outstanding work, obtains safe ownership disposition and closes superseded drafts with successor/merge references. If a unique requirement remains, assign a specific successor task rather than abandoning it. Never auto-merge stale drafts or rewrite old receipts.

The current open issue #2 / WBR-BASE-002 is the initial closure reconciliation case. Its existing independent verification comment at 845bf66d499b88f02f8b16ed6d6547b45087c860 reports valid completed-reuse cases in both modes and six negative checks. Reviewer must establish applicability to current main (ancestry and relevant path changes, or rerun targeted repro), then coordinator closes with evidence or assigns concrete repair. No new product change is assumed necessary. Inventory all other open findings and drafts at cutover.

## 5. Cutover acceptance and regression scenarios

Use the existing private ledgers, receipts and supported Codex communication; no new task-management subsystem. Independently review this policy and validate the following scenarios through bounded reasoning/tabletop or actual existing events, labeling which:
1. A merge completes while another authorized independent roadmap task exists: eligible task gets an owner/directive, not mission complete.
2. Acquisition waits on an evidence gap but implementation has useful authorized work: dispatch that work; don't duplicate acquisition or expand budgets.
3. All tasks are genuinely blocked: preserve one consolidated exact unblock request and stop without fabricated work.
4. A verified repair has an open issue and no PR: reviewer verifies applicability and coordinator dispositions closure, with evidence.
5. A draft is superseded by a reviewed merged successor: unique scope/ownership reconciled, stale draft closed with link; no draft merged as-is.
6. Directive delivery fails or context compacts: recover exact state and pending handoff; do not claim wakeup, repeat uncertain mutations or reset budget.
7. Main/head advances: old approval invalidated; normal review/CI/merge rules remain unchanged.

Record actual scenario coverage and limitations. After activation, watchdog reports initial gap/issue/draft reconciliation, next eligible delegation or precise blocker. Do not wait for full mission completion to accept documentation. Measure idle-with-eligible-work events, verified-but-open findings, unresolved handoffs, stale draft count, and maintainer interventions per mission as lightweight private counters where available; no invented metrics. A systemic fix is demonstrated only by subsequent actual handoffs and closure, not the existence of this policy.
