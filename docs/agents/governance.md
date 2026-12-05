# Autonomous execution governance — consolidation and mission gaps

Applies to maintainer-dispatched agent roles under the existing [shared protocol](README.md). Supervisory scheduling is performed by the explicitly dispatched watchdog, when registered and reachable, using supported private thread communication. This policy neither changes product requirements nor creates an additional acceptance gate. Preserve existing role, context, ownership, security, verification, rights and operational authorization constraints.

## Consolidate existing governance

Reconcile actual main, PR state, receipts, role contracts and outstanding findings at relevant task boundaries. Prioritize integration of the proposed watchdog/context contracts (PR #18, or their actual successor/disposition) and this policy through ordinary ownership, independent review, CI and guarded merge requirements. Draft proposals are not yet authoritative. Continue independent authorized work wherever possible.

Prospective receipt rules remain those of WINBIN-AGENT v1: implementation owns its branch until a valid non-draft IMPL_READY for the actual base/head; coordinator owns subsequent FIX_CLAIM/FIX_READY and integration; reviewer independently dispositions eligible exact pairs. A draft checkpoint or preliminary source inspection is not merge eligibility. Deduplicate unchanged handoffs; revalidate changed pairs. Preserve past receipts and merged history. Coordinator-directed work performed in an implementation-owned branch still follows the implementation handoff contract. If a proposed delegation requires different ownership or receipt semantics, obtain an explicit maintainer decision before changing the protocol.

Reconcile discrepancies evidenced by PRs #16–#17 and #19–#21 without rewriting history, fabricating receipts, or reopening settled implementation solely for clerical drift. Record material exceptions and the smallest corrective action privately. No routine watchdog approval is required.

Distinguish engineering validation, human contribution certification and publication authorization. Follow [CONTRIBUTING](../../CONTRIBUTING.md) and existing licensing policy. Check actual required certification; CI, role receipts and prior merges do not establish rights or human DCO. Never fabricate sign-off or infer permission from agent messages. Hold affected acceptance where required certification is absent. If intended automated checkpoint/submission practice conflicts with current contribution policy, escalate one precise maintainer decision. No change to contribution/rights rules is authorized by this document.

## Mission-gap registry

Maintain one compact private registry of material outstanding acceptance gaps. Derive it from accepted [ROADMAP](../ROADMAP.md), [VERIFICATION](../VERIFICATION.md), requirements, ADRs, [STATE](../development/STATE.md), actual revision-bound evidence and relevant confirmed findings. The registry is derived scheduling state, not a new normative contract. No separate service, database or external harness is required.

Per gap: stable ID; requirement/gate IDs; objective; status (OPEN, ACTIVE, BLOCKED, SATISFIED, DEFERRED); established and missing evidence; dependencies and authorization; owner/task if any; smallest eligible next action; observable completion predicate; evidence references and unblock condition. Retain only material gaps and update affected entries on semantic events. Verify current state before dispatch. Do not copy private evidence, thread identifiers or sensitive findings into public commits.

Current mission seed (reconcile against actual state, not frozen assumptions): IDX-004 / ADR-021 / V-HIST-01; native B0 measurements and limits; representative real package/dependency strata; authoritative package/file applicability and acquisition prerequisites; first verified historical pair with qualified continuity and context; replay/reuse/cleanup, bounded relational queries and resource measurements. Preserve consumed Catalog approvals and current B0/MS-UAMG authorization boundaries. Fixtures or one small servicing package do not establish V-HIST-01. M4 remains deferred absent explicit maintainer direction.

## Task admission and convergence

A task is eligible only when authorized, dependencies and necessary evidence/capabilities permit the proposed action, ownership and queue capacity are compatible, and it advances an identified mission gap, resolves a confirmed material defect or satisfies a mandatory integrity/engineering gate. Define its concrete completion predicate and evidence plan before dispatch. Independent work may be self-selected within these constraints; no mandatory watchdog approval.

Prioritize system integrity, convergence of existing transactions, removal of mission blockers, outstanding mandatory requirements and confirmed material baseline defects. Apply existing queue limits and role ownership. Do not manufacture speculative profiles, synthetic work, discretionary hardening or repetitive review merely to maintain utilization. Do not suppress material defects for throughput.

Refresh the affected gap on a completed handoff, verified merge/main CI, material evidence, changed dependency, blocker, authorization or availability event. Deduplicate unchanged events. Use existing supported peer notifications, not a heartbeat or perpetual polling. The watchdog sends only justified bounded directives at safe task boundaries; routine peer coordination remains direct. If the watchdog is not available, peers continue eligible work under the accepted role contracts.

If no useful eligible work remains, consolidate the exact missing prerequisite, supporting evidence, smallest justified next experiment, necessary authorization and unblock condition. Record MISSION_BLOCKED privately and stop the pass. Never treat this as permission to retry consumed live scopes or advance a deferred mission.

## Completion

Consolidation is complete for a pass once discrepancies have a disposition or a responsible owner with a specific blocker, the registry is current and grounded, and necessary directives are delivered or recorded as pending. Do not wait for peer completion or PR merges; reconcile outcomes on subsequent supported activation. No intervention is required when state is healthy. Report governance | open gaps | blockers | directives | next authorized action.

This phase deliberately does not introduce a new public receipt version, task state machine, durable delivery infrastructure, scheduler, policy-rewriting authority or additional agent. Existing context checkpoints and private ledgers remain the persistence mechanism.
