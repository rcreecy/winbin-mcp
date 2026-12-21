# Bounded hosted maintenance

Requirements: IDX-001–003, IDN-001–003, DAT-002, COV-001, SEC-001–002, VER-001. Implements the Git control-record direction in DATA-DISTRIBUTION and ADR-007/016; no architecture decision is superseded. This is internal maintenance state for the existing fixed KB5045520 slice, not an M4 catalog, public shard distribution or authenticity bootstrap.

## Authority and scope

The maintainer's 2026-12-02 `Proceed` follows the described M3 plan and authorizes its necessary source/control-state commits, remote deterministic validation, one bounded manual package run and an idempotent second-run check. Only the already public package/evidence fields are supported. No release, scheduling, settings change, additional package discovery, paid resource or historical backfill is enabled. Source licensing and data-distribution rights remain unresolved.

Only the public rcreecy/winbin-mcp repository and trusted main workflow are accepted. Standard GitHub-hosted runners are free for public repositories under the verified current GitHub contract. All jobs have five-minute limits. No Actions artifact/cache is used for persistence or metadata transfer; source CI's existing npm dependency cache remains separate.

## Durable control records

`maintenance-state` contains exactly one regular nonexecutable `checkpoint.json`, at most 16 KiB. It has a strict versioned canonical encoding, package identity, generation, predecessor SHA-256, source revision, run/attempt owner and processing state. Only successful partial processing contains the one validated observed record. Its exact fields are checked against the independently verified M1 slice, and its snapshot is reproduced in fresh in-memory SQLite. Unknown fields, paths, secrets, raw data, incompatible schemas and substitutions fail closed.

Only JSON is restored. Remote SQLite files are never opened. Completed state reconstructs a fresh local database using normal validated ingestion, checks the same snapshot, and skips package acquisition/processing. Exact restore-only reports the persisted processing attempt and success timestamps. A restore preserves both values. Its execution time does not establish a new authoritative check, acquisition or publication. Artifact custody on a fresh runner is outside this proof.

Control commits append to the observed state head using that exact single parent and `force=false`. Generation and predecessor digests must agree before any write. Concurrent forward writers produce siblings; a stale writer is rejected. A network/5xx ambiguity after the ref update is resolved only by reading back the exact created commit and checkpoint; writes are never blindly retried. A bounded two-commit read checks the predecessor digest and reruns the existing reducer against that predecessor. Finalization preserves the claimed owner, source and attempt count. Each new claim advances the attempt count exactly once. The readback checks transition structure. Claim recovery separately establishes terminal owner status. This is not protection against a trusted administrator rewriting the branch, and it is not M4 attestation verification.

## Workflow roles

1. **Claim** has contents-write and Actions-read permission. It executes source from the dispatched main SHA, validates the repository and state, persists discovery and then a processing attempt before costly work. A completed record is reused without another write. Before recovery, the exact run-attempt API must verify that the interrupted owner is terminal and that its head SHA matches the processing checkpoint source revision. Unknown or live owners and mismatched revisions fail closed.
2. **Worker** has contents-read permission and receives no write credential. It either restores the completed record into fresh local SQLite or processes the same bounded package, hashes/extracts/parses it and emits only the ingestion record. Main/reducer credentials are not passed to the parser. Worker stdout/outputs contain safe metadata and measurements, never proprietary bytes or private paths.
3. **Finalize** has contents-write permission and runs after the claim even if the worker failed. It authenticates the current run/attempt/source against the claim, checks the exact durable head and validates the outcome before appending success or a safe failure code. Failed jobs cannot promote a success assertion. Missing/malformed output becomes an explicit failure. Completed reuses skip finalization entirely.

Job outputs carry bounded JSON through environment variables; no expression is interpolated into executable shell text. All jobs check out source at `github.sha`, never the state branch. External actions remain pinned to reviewed SHAs. Token-created control pushes do not need to trigger another workflow because reduction validation occurs before persistence.

### Exact restore-only dispatch

The same manual workflow provides a `restore-only` mode for a separately authorized hosted check of an existing completed checkpoint. Supply the reviewed main commit as `expected_source`, the observed control commit as `expected_checkpoint_head` and the SHA-256 of its canonical checkpoint as `expected_checkpoint_digest`. The default `maintenance` mode still uses the claim, worker and finalize sequence.

The restore-only job has contents-read permission and performs unauthenticated GETs against the public control store. It validates the workflow source, repository and observed control head, including the checkpoint's immediate predecessor. Missing, incomplete or different state fails before creating the local restore directory. The job restores the exact validated record into fresh runner-local SQLite and emits the restored snapshot, control commit and checkpoint digest. There is no fallback to package processing, claim creation or finalization. A later advance of the control ref cannot change the checkpoint already selected for restore.

Review and source CI cover this dispatch path. A successful hosted receipt on the reviewed revision requires separate authorization and the actual job run. The original successful maintenance and reuse runs keep their own evidence scope.

## Bounds and measurements

The worker retains M1's fixed 10,000,000-byte download limit, 60-second transfer deadline, 64 MiB CAB expansion bound, 32 MiB selected-file bound, file/folder/block limits, 15-second parser deadline and 96 MiB V8 old-space limit. The processing subprocess has a 110-second deadline and 32 KiB output budget. The controlled workspace is sampled every 50 ms with nonoverlapping scans: at most 32 MiB logical bytes, 16 MiB per file, 128 files, 32 directories and depth four. Symlinks and special objects are rejected; transient removals are handled explicitly. Sampling failure kills the active processing subprocess; parser children remain independently bounded.

Benchmarks report maximum **sampled logical file bytes**, sample count and per-process maximum RSS. They do not establish physical peak disk, instantaneous total process-family RSS, or OS memory/disk quotas. Underlying acquisition/parser limits remain necessary between samples.

GitHub API traffic uses only fixed HTTPS routes, validated/pinned public IPv4 addresses, no redirects, a 15-second deadline, 64 KiB streamed response limit and 32 KiB write-body limit. One IPv4 lookup supplies all answers, and the transport selects the first validated public address. An answer set without a public IPv4 fails closed with its numeric answer count, without attempting HTTPS or a second lookup. The selected 2026-03-10 API version was confirmed by an actual read-only response header. Error bodies and credentials are not logged.

## Readback with the patched runtime

The read-only collector on main revision ba87ca33214b5d6a515505522ee5d0a38092247c rechecked the original hosted processing run and its fresh-run reuse. Live state still matched the committed evidence byte for byte, including the exact durable head, generation, attempt count and snapshot. The original hosted jobs ran on Node 24.15.0. The current maintenance workflow pins Node 24.24.0.

Two fresh local restores on Node 24.24.0 reconstructed that same one-observation snapshot from the validated hosted checkpoint. Both produced the same 20,480-byte database digest. Repeating the restore preserved the database bytes, and a substituted snapshot was refused before SQLite opened. Both scratch copies were removed. The local restore exercises the same restore function as the hosted worker. A hosted run on the patched workflow, broader historical maintenance, and M4 release and clean-client acceptance remain separate. [Readback and restore receipt](evidence/m3-hosted-checkpoint-readback-2026-12-11.json)

## Recovery and deferred work

Retry by a new manual dispatch or rerun of the whole workflow, so a fresh claim is obtained. Rerunning an isolated worker/reducer with an old owner fails closed. If finalization cannot complete, the durable processing claim remains visible and recovery requires a verified terminal owner. Local user maintenance keeps its explicit stale-file-lock inspection policy.

The registry still contains one independently sourced package; upstream revision and historical denominators remain unknown. Scheduled package discovery, broader registry acquisition, multiple workers/shards and public reduction/publication are deferred. M4 still requires approved distribution rights, publication provenance, trusted bootstrap and actual clean-client verification. Neither an authored workflow nor a local simulation constitutes remote acceptance; RESEARCH/STATE record actual run evidence separately.

## DAT-004 readiness

The current workflow provides durable claim, finalization, interrupted owner recovery, and fixed-package no-change
reuse. Store replay checks the reducer transition, so an otherwise canonical record cannot change the claim owner or
source at finalization or silently rewrite the charged attempt count. Restore reports original processing time
separately from its own completion. These checks apply to the existing schema and workflow.

Production still needs an independently reviewed standing metadata-only scope and a protected policy selector,
reservations bound to recurring claims, and separate authoritative discovery and publication timestamps. The scheduler
and control-state permissions need their own operational approval before any live recurring run. The existing
[production acceptance](AUTONOMOUS-MAINTENANCE.md#milestone-transition-and-proof) requires observed recurring operation.

### First recurring metadata scope for review

Use the existing fixed [Windows 11 release-information source](https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information).
The proposed scope is one HTTPS GET per UTC day, at most 2 MiB and 30 seconds, with zero redirects, retries, credentials,
or package requests. Keep only vendor product, branch, build, KB and release date for at most the latest 16
standard 24H2 KB-linked declarations. Unqualified release rows supply no architecture, package identity or count
denominator. This scope makes no eligibility decision for payload acquisition or public metadata distribution.

The offline projection verifies the retained source digest before parsing. Capture identity and observation time
are separate from the selected content digest. A supported response with the same projected digest advances the
authoritative check only when a protected run actually finishes. A malformed or unsupported response advances neither
the successful check nor a dataset generation. On the retained December 4 H0 capture with raw SHA-256
`8c567d2076814fd777134b971b045f25d805f403413841dadb23495ade99e78d`, the projection selected 16 rows and produced
`8a98037be1b1842f79277dfd4999b0c55cd1e2cbe24f6e14b7bc9376ae49d7c2`. This is a new scoped projection of already
retained bytes. No new request or fresh upstream check occurred.

The [ESC-072 correction](ESCAPES.md#esc-072--inventory-normalization-reordered-hosted-release-rows)
replayed those exact bytes through the hosted worker projection with an offline fixture claim.
The prior worker refused their order. The corrected projection accepted 16 rows and produced
`72928b4c60c602cf4f6ee2aadae6891f64fdef589c72a054519594b05c318ec4`.

For a deployed path, the protected selector must pin an approved policy covering this source and field scope.
Bind the UTC slot, workflow run attempt, source revision and policy digest to a durable claim against the expected
predecessor, and reserve the one request before dispatch. The read-only worker supplies a bounded receipt to the
existing claim/finalize boundary. The reducer checks live authority and exact ownership before changing the check
receipt, records failures as exceptions, and preserves the prior successful check and processing times on failure.
The offline claim, worker projection and finalizer reuse the Git checkpoint store's non-force update, predecessor
verification and ambiguous-acknowledgement readback. A separate fixed release-history ref keeps vendor declarations
out of the legacy package checkpoint. One UTC slot is spent when its claim is committed, including after a rejected
worker or interrupted owner. Recovery records interruption after confirming the prior run is terminal. It retains the
last successful check and requires a fresh predecessor before issuing a later claim. Capture time, completion time
and last semantic change remain distinct. Same-content receipts refresh the successful check and preserve the previous
change time. Invalid, substituted or stale receipts cannot advance freshness.

The release-history worker requires the exact durable claim and matching run attempt before looking up its fixed
source. It limits the credential-free GET to the lesser of 30 seconds and remaining claim time, refuses replay
within the worker instance, and rechecks active policy before capture and before emitting bounded facts. The
scheduled-only caller wires the three phases to the same workflow as the original manual jobs. The checked-in
policy is pinned and enabled from December 14 at 00:00 UTC through December 28 at 00:00 UTC (exclusive), 2026,
with a daily 06:37 UTC trigger. The deployment establishes the reviewed configuration. Scheduled-run and durable
checkpoint evidence establish operation separately. Manual restores and package maintenance keep their trigger,
ref and checkpoint encoding. [Reviewed deployment](https://github.com/rcreecy/winbin-mcp/pull/267)

### One-time activation review

1. The repository administrator configures the `m3-release-history` environment for the exact `main` branch, with
   standing approval and no per-run reviewer. Keep main's required CI and integration process. Select the
   `maintenance-release-history` state ref only for this lane. Block deletion and force push. Confirm the intended
   dedicated GitHub App can create and update that ref while ordinary identities cannot write it. Keep deletion
   and force-push protection in a separate rule with no writer bypass. Install the App on this repository only,
   with Contents write and Actions read. Store its private key only in the main-only environment as
   `M3_RELEASE_WRITER_PRIVATE_KEY`. The activation review pins the verified client ID and installation ID as
   `WINBIN_M3_RELEASE_WRITER_CLIENT_ID` and `WINBIN_M3_RELEASE_WRITER_INSTALLATION_ID`. GitHub App Contents write
   remains repository-wide. The exact-ref rule and application route checks protect this state path, while the main
   rules still apply to this App. Leave the cron absent until independent readback verifies the controls.
2. Independently review the activation diff and exact enabled policy bytes. Set the finite UTC operating window
   and pin the SHA-256 of the exact Git blob bytes in `WINBIN_M3_RELEASE_POLICY_SHA256`. Add one UTC cron at
   `37 6 * * *` only after administrative approval. Each UTC day has one reservation and only first attempts
   are eligible. The claim lasts up to 12 minutes and ends earlier at the UTC day or policy cutoff if applicable.
   The first claim job initializes the exact ref through the existing non-force store. No manual root creation,
   package or proprietary-input custody is needed for this scope.
3. All release jobs keep the default workflow token read-only. Only claim and finalize mint short-lived App
   tokens after an active-policy preflight, with Actions read only where old-owner reconciliation needs it.
   Each control phase checks the returned installation ID against its pin. The GitHub token action revokes
   its token after the job. The worker receives no App key or control token. Claim and finalize independently
   check the current protected-main selector against the pin, and recheck it before each Git write. Unreadable,
   changed, disabled or expired policy leaves the last accepted state intact. A formerly authorized request
   already in flight can finish. A Git submission already admitted can race revocation. Cancel active runs and
   reconcile the durable head before treating revocation as complete. Revoke by disabling the policy on main,
   removing the digest pin and cron, and preserving all spent-slot and accepted records.
4. Confirm the repository allows the narrow vendor declaration and bounded provenance fields on the public
   control ref. A state record can contain the 16 reviewed declarations and typed execution evidence. It never
   contains response markup, artifact identifiers, secrets or private source material. Public dataset publication
   and M4 remain separately deferred. After the first scheduled run, verify the committed head, exact owner and
   pin, reserved UTC day, response byte count, semantic digest and captured/completed/changed times. Verify a
   second scheduled cycle and the separate documented observation window before accepting V-OPS-01.

The offline checks establish fail-closed policy parsing, no-change state transitions, exact ownership and
interrupted-run recovery.

### First successful scheduled check (2026-12-17)

[Scheduled run 50066757525](https://github.com/rcreecy/winbin-mcp/actions/runs/50066757525) at
`fc24bbf88125cdb6eaa92bb753b54d7af2efc08d` completed its first attempt. Claim, worker and finalize all succeeded.
The checked checkpoint advanced to generation 6 at control head `8f61d12a52463799f7eee9f87ca74c910d35cb94`.
The source was retrieved at 13:43:43.605 UTC and the successful check was committed at 13:44:11.196 UTC.
The independently reviewed readback matched the exact policy, checkpoint and job identities. It recorded 16
vendor declarations from 141,627 response bytes with an unknown package denominator.

The [preceding failed run](https://github.com/rcreecy/winbin-mcp/actions/runs/49703028817) remains part of the
trial evidence. The [duplicate-slot run](https://github.com/rcreecy/winbin-mcp/actions/runs/49860147920) completed
with only the claim job, so it does not count as a successful source check. A later scheduled success, observed
no-change behavior and the required observation period remain pending. The result establishes one real scheduled
metadata check. V-OPS-01 remains open, including all applicable publication and operational acceptance criteria.

[Scheduled run 50303139531](https://github.com/rcreecy/winbin-mcp/actions/runs/50303139531) on December 18
failed at the worker policy preflight before the source request. Finalization recorded generation 8 and preserved
the December 17 snapshot and successful-check timestamp. The policy digest still matched main on readback. The
historical HTTP response is unknown. Non-200 policy reads now report only the bounded numeric HTTP status (or null)
with the existing fail-closed refusal; there is no new request or retry. The December 18 slot remains spent.

After a real scheduled check succeeds, the read-only evidence command
`node dist/scripts/collect-hosted-proof.js --scheduled-release <run-id> <approved-policy-sha256>`
checks the exact first-attempt scheduled job identities and current durable head on GitHub. Capture each accepted
run while it is the current head. Compare the prior and later receipts for snapshot identity, last semantic change,
and advancing successful check time. A mismatching head, manual run, wrong policy, or missing phase cannot earn
scheduled acceptance. The output excludes declaration rows and retains the unknown package denominator.
