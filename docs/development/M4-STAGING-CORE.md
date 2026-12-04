# Local pre-ID staging coordination

Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–003, V-DAT-01 and V-LIC-01. [ADR-020](../decisions/ADR-020.md) records the maintainer-approved separate staging architecture. This implements a bounded local core with injected stores; no remote staging store, branch, workflow or HTTP mutator is connected. Current catalog/envelope/consumer/final-control schemas are unchanged.

## Preparation without invented identities

`prepareStagingPlan()` captures a genuine same-runtime LocalBundle into private bounded origin-preserving copies and captures the five documents once. It validates the **unpublished** local catalog, separately approved review digest, all twelve field decisions, canonical legal bytes, current review validity and CFF policy. It opens only that local origin read-only to verify the actual source/record linkage, then rechecks eligibility after local work. No release ID or asset ID exists in the plan. Legal review is a human factual decision; schema success does not supply one.

Shared review/CFF/document and local-source helpers preserve existing candidate validation and cleanup semantics. The staging intent binds generation 1/prior published generation 0, exact source revision, original local catalog hash, raw/gzip descriptors, policy/review digest and five document hashes/sizes. Intent bytes cap at 4 KiB, current gzip/SQLite bounds remain 2/8 MiB, documents remain 64 KiB each/128 KiB total. Private copies cannot be changed through the caller's original buffers or maps. A copied/serialized plan cannot recover the runtime capability; a mutated public intent is rejected.

`sealStagingCandidate()` later binds proposed IDs to those same private inputs through existing candidate-only preparation. It does not certify those IDs as observed, sign bytes or authorize uploads. A handoff candidate must have been sealed from that exact runtime plan and remain unmodified; another candidate with similar hashes is insufficient.

## Reservation and uncertainty

`StagingJournal` accepts an independent trusted exact-parent/digest CAS backend. Records use scope pre-id-data-1-staging-control/schema 1, at most 8 KiB and 128 transitions. Each append has a new operation UUID and predecessor digest. Control revision is independent of published data generation. Current and actual immediate-parent transitions are validated; complete-history/admin rollback resistance remains outside the trust model. No existing final or M3 root is migrated or reinterpreted.

The states are idle → reserved → armed → handoff-armed → handed-off. Only reserved → idle cancellation is allowed. Reservation captures the plan, run/attempt and unique claim ID; owner authentication is the future trusted backend/workflow's responsibility. Handles are same-instance private capabilities. Arming revalidates the exact plan/current review before and after CAS and returns publicationAuthorized:false. It denotes one potentially partial staging attempt, not an HTTP permit. No TTL, automatic theft, rearm, cancellation of armed state or write retry exists.

Unknown acknowledgement keeps the actual state for inspection and returns no new handle. Review expiry during reservation/arming similarly returns no usable capability, preserving any written marker. There is no automatic reset, history deletion or receipt-based resurrection.

## Verified handoff to the final journal

`stagingOwnerMarker(claimId)` defines the future draft's exact project-generated body, winbin-mcp:staging:<claim UUID>. It is public coordination metadata under the cooperating-writer model, not a secret, cryptographic creator proof or defense against a compromised publisher. A future mutator must authenticate its owner and bind every operation to the reservation; none is implemented here. The [primary release contract](https://docs.github.com/en/rest/releases/releases#create-a-release) supports a body string; its actual round-trip behavior for this profile has not been live-tested. Future writers must disable generated release notes so the exact marker is not rewritten.

`verifyStagingHandoff()` runs the existing preflight with a trusted source whose initial and final draft reads additionally require that marker. Existing rights, pinned provenance-before-assets, exact seven bytes/IDs, policy, direct tag and final review checks remain mandatory. It produces only a private same-runtime handoff proof. Copied JSON, an older in-flight/cached proof, wrong marker, another reservation or a foreign candidate cannot satisfy handoff.

Handoff first persists handoff-armed, then calls the **existing** final journal to claim the freshly verified exact final intent. It independently confirms the final claim, persists handed-off with the exact final commit/claim/digest, re-reads final state and revalidates eligibility immediately before returning its opaque handle. The final journal still needs its own fresh arm preflight; no publication permission is returned.

The two stores are not atomic. A lost marker/claim/terminal acknowledgement, final conflict or expired review can leave staging blocked and the final claim already held. This is deliberate fail-closed behavior requiring inspection; it is not completed cross-store crash recovery. Terminal staging state never resets automatically. A future hosted mutator must also check actual prior-generation/final state before cost and address its separate GitHub write/uncertainty boundary.

## Evidence and next gate

Local fixtures exercise genuine runtime local-bundle preparation but synthetic positive rights, signatures, API responses and memory CAS stores. Coverage includes ownership/nonce races, cancellation versus arm, exact-plan sealing, native read preflight handoff, stale/copied/foreign proofs, ownership loss on final recheck, uncertain acknowledgements at both stores, final conflicts and expiry after reads/CAS. Existing tests preserve final-control and v1/v2 consumer behavior. No new native Git staging-backend or hosted durability/CAS evidence is claimed.

Independent review repaired reservation and final-return freshness checks before acceptance. A fixture mistakenly tried replacing a frozen LocalBundle field; the freeze was preserved and the bounds case now supplies an oversized document. These were pre-commit issues, not escaped defects. Final `npm run check` passed ESLint, strict typecheck/build and 440/440 tests, zero failures/skips. Platform evidence is recorded in STATE/RESEARCH after the source checkpoint.

Source b01d1c6 is on origin/main; CI [47352721231](https://github.com/rcreecy/winbin-mcp/actions/runs/47352721231) passed 440/440 on Windows, Ubuntu and Intel macOS, zero failures/skips ([counters](evidence/m4-staging-core-ci.json)). Existing expanded ARM64/action-runtime limits remain. The new stateful protocol fixtures use in-memory exact-CAS stores; prior real Git tests retain their original scope and are not relabeled as staging-backend acceptance.

Next: review a bounded staging-store/operation-observation adapter and its recovery contract before implementing any draft/upload mutator. Actual source/field rights and separately authorized real staging/signing/publication remain required. Preserve the initialized final-control root, disabled Core/MCP remote sync, private H0 inputs and the current one-observation profile. Release PATCH CAS, actual owned staging, genuine v2 signing and immutable clean-client acceptance remain unverified.
