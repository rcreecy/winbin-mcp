# Autonomous maintenance production acceptance

The December 12, 2026 maintainer directive makes routine repository and dataset freshness a production requirement. The supported control plane is deterministic and protected. It must run its authorized scope without a maintainer at the console, an active development agent, Codex, or CMDCNTR. Consumers retain the existing offline and credential-free modes. Experimental local runs remain valid evidence for their own scope.

## Authority and execution

| Decision or record | Production responsibility |
| --- | --- |
| Standing policy | A protected, versioned, independently reviewed record defines allowed sources, products, methods, fields, custody, resource ceilings, retry classes, freshness objectives, effective dates and revocation. A trusted selector identifies the current revision. The workflow and workers cannot change the selector or expand the policy. |
| Execution claim | A protected workflow may issue a fresh, bounded claim without human activation when the policy is current and applies. Bind the approved source revision, workflow/run attempt, policy and scope, durable predecessor, owner, and expiration. Require an atomic claim/fence so competing runs cannot dispatch the same work or commit a stale result. Check validity on dispatch and before guarded durable effects. |
| Resource reservation and deadline | Charge request, byte, processing and retry budgets to authoritative durable state before dispatch. A claim has its own deadline within policy validity. Revocation or expiry blocks new work and guarded commits. Stop or isolate in-flight work and reconcile it under recorded policy. Treat uncertain spent work conservatively. A policy rotation, timeout, rerun or worker replacement cannot reset spent budget. |
| Processing and publication | Validate input identity before processing and persist exact provenance and stage results before cleanup. Validate published output independently against approved sources, methods, field allowlists and immutable release identity. A discovery or processing claim carries no publication authority. Recurring metadata releases require a separately approved standing publication scope and operation-specific claims. Material changes to eligibility, signing, custody, rights or fields go through the responsible human review. |

The controller owns the journal and claims. Workers receive only the capability needed for their exact job. Untrusted PRs, upstream input, acquired bytes and worker output cannot set policy, approve fields, write authoritative state, sign or publish. Source payloads never enter Git, public artifacts or caches, workflow summaries/logs, MCP/CLI distribution, or release inputs. Hosted source custody needs its own demonstrated rights, provider, isolation, retention and resource basis. A metadata-only orchestration path can advance before hosted source custody qualifies.

## Observable freshness

Freshness measures authorized work within a declared source, product and processing scope. Keep historical completeness and unknown denominators in coverage reporting. Publish safe timestamps, lag, last successful and attempted revisions, pending counts, and typed blocked/deferred/failed outcomes. Separate time since the last successful authoritative check from time since metadata was available to publish. A successful check with zero eligible changes advances discovery freshness. It does not create a new index generation or prove historical absence.

Initial acceptance targets, pending calibration before production activation:

| Signal | Proposed threshold and measurement |
| --- | --- |
| Discovery and eligibility | Complete one approved authoritative check per covered source in each 24-hour period. Measure time since the last successful check; record source outages and scheduler delays as missed freshness rather than silently advancing it. |
| Dataset availability | Within 72 hours of first eligible discovery, publish a verified metadata-only generation or report a typed disposition for the item. Record publication lag and unresolved item age separately. A held item, approval gap or outage remains visible and cannot count as published. |
| Repository health | Run protected checks on every proposed integration. Check locked dependency freshness and documentation/citation consistency at least every seven days. Routine compatible updates use ordinary guarded review and merging; breaking, security-sensitive or license-changing updates escalate. Track pending updates and gated releases separately from dataset lag. |
| Exceptions | Within 24 hours of a missed threshold or material refusal, record an owner, affected scope, safe reason, evidence ID, and smallest next action. Preserve the last known-good generation and continue unrelated eligible scopes. Alerts and repeat events must deduplicate. |

Adopt exact intervals and escalation thresholds in independently approved standing policy after measured runs. Changed thresholds require policy review and cannot convert earlier misses into passes.

After building, run `node dist/scripts/check-dependency-freshness.js --live` for a read-only repository health observation. It binds the report to the exact `package-lock.json`, checks every supported public registry pin against npm's `latest` tag and reports direct and transitive entries separately. A different tag is a review candidate. Unavailable responses and out-of-scope entries make the observation incomplete. The explicit local check supplies evidence for schedule design. Recurring workflow authorization and observation remain separate. [npm distribution tags](https://docs.npmjs.com/cli/commands/npm-dist-tag)

## Milestone transition and proof

| Milestone | Existing bounded evidence and production change | Required production proof |
| --- | --- | --- |
| M3 Maintenance | The manual hosted claim/worker/finalize workflow and restore-only mode prove a bounded checkpoint. The private historical planner, reservation and KB5041585 transfer are research paths with manual selection and a workstation custodian. Extend the proven claim/reducer boundary to a protected scheduler and current-policy check, persistent reservation and authenticated resumable state. Start with eligible metadata-only operations. | A live authorized scheduled discovery and processing path advances durable state on fresh runners. Exact replay or interruption resumes from committed work with at most one committed result, without a new human selector, CMDCNTR or development agent. Demonstrate isolated failure, denied stale/expired/revoked or out-of-scope claims, replay safety, reservation accounting, and a safe no-change run. |
| M4 Distribution | The bounded staging and read-only trust work is deferred at its current checkpoint. When the existing deferral is lifted, extend it to deterministic metadata generation and independently validated immutable publication under separate approved standing authority. | Existing V-DAT-01, V-SYN-01/02 and licensing, source/field, signing and release gates still apply. Trace an actual approved recurring generation through provenance, published immutable artifact and authenticated clean-client retrieval. Refuse stale build, unauthorized field or payload, ambiguous publication state, and missing/revoked publication authority. Preserve the prior verified client generation on failure. |
| M6 Release and operation | Teach and audit maintenance as part of supported operation. Keep initial software release approval and existing platform/security/licensing gates. Routine repository care runs deterministically within protected policy, with human review for exceptions. | Independently verify the approved production scope across a continuous observation period of at least seven days and two separate scheduled cycles, with freshness and health objectives met, safe exception reporting, and no operator intervention for eligible operations. Record actual code/policy/run/receipt identities, durations, typed failures and scope. Supported platform clean installs, security/dependency/rights review, CFF validation and applicable release approval remain required. |

## Bounded local custody

The local `maintain-historical-custody` entry point supports three separate operations. `--initialize <policy.json> <policy-sha256>`
accepts a new or empty private root. The existing historical staging path commits a verified digest-named file there.
`--register <policy.json> <policy-sha256> <artifact-sha256> <bytes>` verifies that file and records its original retention deadline.
`--run <policy.json> <policy-sha256>` reconciles registered entries and processes at most the policy limit. The
protected task definition pins the policy digest as a launch argument. Policy validity, effective
OS SID or UID, canonical root, denied digests and active holds limit the operation. Replacement or removal of the
protected policy file prevents further disposition. Existing registrations retain their original deadlines.

Use this mechanism on a dedicated root whose ACL permits only the authorized maintenance and processing identities.
All processing in that root must hold its existing workspace lock until it is finished. Active or unreconciled locks
and partial staging stop the run. Entries outside the managed registry remain untouched. Each eligible leaf is
stream-verified against its registration. A flushed exclusive attempt record precedes removal, and an immutable
receipt records verified absence after this run's removal. A missing file without an attempt is reported as externally
missing. Any attempt without a valid completion remains an exception. It does not earn cleanup credit or get an
automatic removal retry. Exit status 0 means no unresolved exception was reported, 1 means the run refused its
preconditions, and 2 means individual exceptions require attention. An independent eligible object can still advance.
The scope covers logical absence and ordinary process interruption. It does not attest to physical erasure or
recovery from workstation or storage loss.

The first proposed standing scope is one new local custody root, one approved execution SID, the temporary research
input class, no more than one removal per scheduled run, a retention period approved for that class, and no access
to existing campaign roots. An operator-controlled installation needs to pin the tested Node/entry-point revision,
policy bytes, directories, account ACLs, interval, time limits, and private receipt location in one reviewed
decision. For a native schedule, use that installation's Node executable with arguments
`dist/scripts/maintain-historical-custody.js --run <protected-policy.json> <policy-sha256>`. Capture exit status and protected
output, including per-object exceptions. This is ready for a disposable local scheduler trial after that scope is
approved. The tests exercise fresh processes on disposable roots. An in-memory Windows task definition accepted
the quoted action and limited principal and remained disabled. No task was registered or started, so this establishes
definition compatibility only. KB5041585 is expressly excluded and still requires its existing custodian disposition.

Each completed local check replaces the private `.custody-last-run.json` under the same workspace lock. It identifies
the invocation and policy, reports the typed unresolved exceptions and preserves the last successful check across an
exception run. Individual disposition receipts keep their original times. A stopped preflight or a killed task may
leave the previous report in place. If the report was fully written but its final rename was interrupted, a subsequent
authorized run can reconcile that exact pending report under the existing workspace lock. It must match the current
policy and scope, follow the prior report and preserve its successful-check history. Malformed, stale or conflicting
reports still refuse; active or unreconciled locks and individual disposition attempts retain their existing behavior.
Compare the report to the scheduler's latest result before treating it as current.
The initial remote administration handoff needs only authorized read access to this bounded record and the native task
result, plus one-time authority to install under an approved noninteractive SID. The record provides no remote access
by itself. The earlier prepared fixture uses an interactive principal and cannot prove operation without a login.
An in-memory disabled S4U definition also preserved the exact action and limited SID. S4U is noninteractive and
uses local, unencrypted resources. The selected host account still needs its existing batch-logon permission
verified by an authorized administrator before a disposable run. An authorized evidence reader can be separate
from that account. [Windows task logon types](https://learn.microsoft.com/windows/win32/api/taskschd/ne-taskschd-task_logon_type) ·
[Task security contexts](https://learn.microsoft.com/en-us/windows/win32/TaskSchd/security-contexts-for-running-tasks)

Run negative and recovery tests with authored inputs, then independently review the exact operational scope and use real eligible sources for production proof. An authored test, manual rehearsal, one-shot grant, or green CI alone cannot pass V-OPS-01. Separate any scope that cannot yet be operated (such as hosted custody or publication) and keep its proof open. Do not begin historical backfill before V-HIST-01. Continue the independently reviewed KB5041585 representative experiment under its existing operator procedure and accounting. The new production target activates no schedule, privileged workflow, acquisition, signing, publication or settings change.
