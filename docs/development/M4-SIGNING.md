# Reviewed v2 candidate signing path

Requirements: DAT-003, LIC-001, SEC-001–002, V-DAT-01, V-LIC-01; ADR-014/019. This implements a manual build-attestation path, not a release publisher. Actual source/field eligibility remains unresolved. No v2 workflow was dispatched or attestation produced during implementation.

## Compatibility and review binding

The existing `publish-data.yml` remains workflow_dispatch-only. Its default `v1-unpublished-build` uses the original offline build, subject script, unpublished subject name and pinned action. Existing v1 canonical bytes, signatures and verification profiles are unchanged. A new explicit `v2-reviewed-candidate` profile invokes the reviewed v2 subject script. Normal CI never invokes this manual signing workflow.

A review must identify the exact indexer source commit. Committing that review inside the same commit would create a commit-hash self-reference. The current v2 path takes exact public review JSON and a caller-supplied review-byte SHA-256 as dispatch inputs, after the source commit is known. The JSON must bind the checked-out revision; it is not reserialized or trimmed. The SHA-256 comparison proves byte integrity only: because the same workflow-dispatch caller supplies both values, it does not establish independent approval. The rights-review `reviewer` string and claimed review timestamps are also assertions in caller-supplied bytes. Proposed release and shard asset IDs are separate inputs and are not bound to an independent approval. The actual unresolved draft fails closed, but this does not close the independent-authorization gap.

## SEC-003 independent approval gate — design only

The signer must receive a canonical, bounded approval receipt only after a distinct, independently controlled reviewer approves the exact candidate. Proposed receipt fields:

| Field | Required binding |
|---|---|
| `reviewSha256` | SHA-256 of the exact UTF-8 `rights-review.json` bytes used to prepare the candidate. |
| `sourceRevision` | Exact 40-character source commit used by the build. |
| `releaseId`, `shardAssetId` | Exact proposed numeric data-1 release and shard asset identities; these remain proposals until separately checked against GitHub. |
| `authority` | Fixed protected GitHub Environment identity and approval record ID. An `approver` string supplied in workflow inputs is never authority. |
| `approverPrincipalId` | Independently verified principal recorded by the protected-environment approval, distinct from the workflow requester. |
| `approvedAt`, `expiresAt` | Platform-derived UTC timestamps; signer accepts only while `approvedAt <= now <= expiresAt`, with a short bounded validity window. |
| `signingContext` | Repository ID, workflow path/ref/SHA, `v2-reviewed-candidate` profile, fixed `catalog.json` subject, and expected attestation job identity. |
| `runId`, `runAttempt` | Exact GitHub Actions run and attempt; approval cannot be replayed in a new dispatch or rerun. |

The proposed control is a protected `v2-signing-approval` GitHub Environment with required reviewers and self-review prevention. A pre-approval build summary must display the complete binding above. The environment approval record, not a workflow input, establishes who approved. A post-approval job emits the canonical receipt from immutable inputs and verified platform evidence. The isolated signer must validate that receipt and bind its digest into the attestation provenance for the same run and attempt before producing signing output. Missing, expired, future-dated, wrong-authority, self-approved, mismatched, substituted, or replayed receipts fail closed before the signer. A new approval is required after every rerun.

Offline validation should use synthetic receipts and cover one valid approval plus absent approval, digest/source/release/asset mismatch, unauthorized or self-reviewing principal, not-yet-valid/expired interval, wrong workflow/profile/subject, changed run attempt, and replay. The receipt schema alone is not an authorization control; independent environment configuration and actual reviewer identity evidence remain mandatory.

Repository readback on 2026-12-06 found zero configured GitHub Environments and only the personal-account owner `rcreecy` as a collaborator. No distinct eligible reviewer exists, and the current branch protections are absent. GitHub documents required environment reviewers and self-review prevention for public repositories, but configuring the environment and adding an independent principal require separate maintainer authority. The current workflow must not be dispatched with v2 inputs as a substitute. The build/attestation workflow, environment settings, permissions, and signer remain unchanged in this design-only slice. See [protected environment review](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) and the [deployment environment API](https://docs.github.com/en/rest/deployments/environments).

Inputs are five top-level fields: profile, proposed release ID, proposed shard asset ID, approved review digest and exact review JSON. Proposed IDs remain target assertions, not evidence of an actual draft/reservation or immutable release. A build signature on the candidate cannot replace actual release/API/tag/asset checks. No release is created, asset uploaded or repository setting changed by this path.

## Primary external contracts and bounded handling

The current [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onworkflow_dispatchinputs) permits 25 top-level inputs and 65,535 aggregate input characters. This profile conservatively limits review UTF-8 to 32 KiB and the four encoded v2 data inputs to 48 KiB, leaving room for profile/envelope overhead. Exact Unicode/transport behavior was not independently exercised against live dispatch; any byte transformation causes approval-digest rejection. Larger valid review formats require another reviewed input mechanism, not a relaxed limit.

GitHub recommends [intermediate environment variables](https://docs.github.com/en/actions/reference/security/secure-use#use-an-intermediate-environment-variable) for untrusted values. Review JSON enters fixed Node code through a step environment value, never interpolated into shell source or evaluated. The script does not print it. Workflow inputs and runner environment displays are public surfaces, not confidential storage: supply only nonconfidential review decisions/references, never private contracts, secrets or signed URLs. GitHub may display input/environment values; no secrecy claim is made.

[Job permissions and outputs](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) support the existing isolation: read-only build; separate signer with contents:read, id-token:write and attestations:write. No contents:write, registry or artifact-metadata permission is added. The signer has no checkout or repository scripts. Fixed Bash guards require a lowercase 64-hex digest and one of the two fixed subject names; absent/invalid output fails before attestation. Inputs are passed through environment values, not shell code.

Pinned [action.yml](https://raw.githubusercontent.com/actions/attest/1e69f48acb82d1966a394da916b4c1698aa569d6/action.yml) and [subject implementation](https://raw.githubusercontent.com/actions/attest/1e69f48acb82d1966a394da916b4c1698aa569d6/src/subject.ts) establish explicit subject-name/algorithm:digest behavior. V2 passes the `catalog.json` outer-envelope digest, not its nested dataset digest. Digest mode does not independently read candidate bytes. The build must establish those bytes before emitting its output; file discovery/checksum inputs are not used.

The pinned [attestation implementation](https://raw.githubusercontent.com/actions/attest/1e69f48acb82d1966a394da916b4c1698aa569d6/src/attest.ts) still creates and persists a public attestation when invoked, despite `push-to-registry:false` and `create-storage-record:false`. Those settings avoid registry push/storage-record creation, not signing or GitHub attestation API writes. Dispatch is an external signing operation requiring separate authorization; pushing this source checkpoint does not perform it.

## Build path and limits

`m4-v2-subject.js --github-actions` requires the fixed public repository, manual event, main ref, exact workflow path, matching Git/workflow/event source revision, clean checkout and explicit v2 profile. These environment guards supplement the workflow's repository/ref restriction; they do not authenticate a local process that deliberately simulates environment values. Only actual hosted identity/certificate verification can establish genuine workflow provenance.

The script validates exact review bytes/hash/revision before generating the fixed local metadata bundle from committed M3 evidence. It loads only canonical bounded legal/citation/notice files and uses `preparePublication` for reviewed local-origin v2 preparation. It writes a hash-named local catalog preview under ignored `.local/m4/v2-reviewed-preflight`, then rechecks eligibility after preview I/O before emitting the SHA-256 and fixed subject name. No acquired Microsoft content is downloaded or executed. No candidate assets are uploaded or durably retained outside the ephemeral runner by this script; a later publisher must reproduce/revalidate the exact assets.

Eligibility is checked at build-output time. The isolated signer validates only digest/name, not the full review or expiry after a queue delay. Its attestation is historical candidate build evidence, not current legal clearance or release authority. Future publication must freshly revalidate rights, exact assets and actual API state; clients retain their independent current-eligibility and immutable-release checks. No automatic Core/MCP synchronization is enabled.

## Verification and remaining gates

Seven new tests cover exact bytes including Unicode/shell-like text, malformed/missing/additional inputs, UTF-8/encoded bounds, single-capture behavior, workflow context rejection, actual unresolved draft rejection and executable opt-in/local-context refusal without output. Parser fixtures do not establish a real approval. Independent read-only review found no confirmed actionable defects. PyYAML BaseLoader parsed the workflow; local structural checks confirmed manual-only/default-v1 behavior, permission isolation, environment-only inputs and unchanged no-upload/registry settings. `actionlint` was unavailable; no GitHub workflow-dispatch/parser or actual runner/signing acceptance is claimed.

Full local `npm run check` passed lint/typecheck/build and 304/304 tests, zero failures/skips. Source 3099cc7 is on origin/main; CI [47206859151](https://github.com/rcreecy/winbin-mcp/actions/runs/47206859151) passed 304/304 on Windows, Ubuntu and Intel macOS, zero failures/skips ([portable counters](evidence/m4-v2-signing-ci.json)). Existing action-runtime warnings and lack of expanded ARM64 acceptance remain.

A clean-checkout [local subject-builder simulation](evidence/m4-v2-signing-local-simulation.json) used real committed M3 metadata with explicitly synthetic rights assertions, simulated workflow environment and synthetic proposed IDs. The script emitted the exact preview digest, while changed review bytes and the unresolved review failed without output. It invoked neither the signer job nor attestation action. The exact YAML Bash guard separately accepted both fixed valid subject names and rejected six invalid cases in local nonprivileged execution ([guard evidence](evidence/m4-v2-signer-guard.json)). These proofs do not establish hosted environment authenticity, genuine OIDC/certificates or rights approval. Read-only run inventory still showed the earlier genuine v1 run as the latest signing workflow execution; no new workflow was dispatched.

Genuine v2 signing still needs a completed review and explicit bounded dispatch authorization. Actual draft identity, immutable release publication, fresh publication eligibility and genuine clean-client retrieval remain separate gates. Do not substitute a simulated workflow environment or synthetic rights fixture for those proofs.
