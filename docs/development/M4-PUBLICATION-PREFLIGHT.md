# Read-only publication preflight

Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–002, V-DAT-01, V-LIC-01. Scope: one data-1 candidate, no publication mutation. Actual rights review remains incomplete. Repository immutable-release policy was initially observed disabled, then explicitly authorized and enabled on 2026-12-03; no signing or release authorization is inferred.

## Separate mutable and immutable phases

`validatePublicationReleaseCandidate` adds schema-v2 draft checks using the same seven-asset bindings as `validatePublicationRelease`. A draft must be actual `draft:true`, `immutable:false`, non-prerelease, with exact repository release URL, ID, data-1 tag and source SHA. Published acceptance still requires `draft:false`, `immutable:true` and the exact published display URL. Draft display URLs are not consumed. Neither validator authenticates an API response or grants rights/authority. Legacy v1 and published v2 checks remain supported.

The candidate preparer now records a private same-runtime origin for its seven assets. `snapshotPreparedPublication` accepts only that prepared object and verifies every bounded asset's size/digest plus unchanged candidate-only flags and signing subject, then returns private copies before network awaits. JSON deserialization, copying the outer object or supplying hashes cannot manufacture this local capability. Published schema-v1 bytes and all serialized candidate assets are unchanged.

## Preflight path

`preflightPublication` takes that local candidate, a separately approved review digest, pinned trust-root bytes and an attestation bundle. Its publisher-side source interface exposes only fixed repository/policy, draft-by-ID, data-1 tag and asset-by-ID reads. Those callbacks remain trusted read-transport seams. The separate [native publisher source](M4-PUBLICATION-SOURCE.md) now enforces authentication, fixed origin/routes, selected IDs, byte limits, deadlines and error sanitization. This module remains the rights/provenance/check-order owner; authenticating API assertions does not establish them by itself. The optional executor is an internal test seam, never a CLI/MCP argument.

The module:

1. Denies missing approval, invalid trust inputs, root-pin mismatch, fabricated origins or changed prepared bytes before source reads. One preflight per process is admitted; failures release admission.
2. Checks fixed public, enabled, nonarchived repository identity and explicit immutable-release policy enablement. Unknown/malformed policy is denied; owner enforcement alone or HTTP 200 cannot establish enablement.
3. Validates the exact mutable seven-asset draft and existing direct-commit `refs/tags/data-1` at the source SHA. Absent or annotated tags are rejected for this bounded profile.
4. Invokes the actual pinned offline verifier for the exact outer envelope and bundle before asset downloads. Its repository/workflow/source/digest/root checks remain mandatory.
5. Downloads only the seven selected IDs under exact expected byte caps and independently compares SHA-256 and bytes with the privately captured local candidate. It never opens downloaded SQLite: equality links it to the already validated same-runtime local build.
6. Reads repository/policy/draft/tag again, rejects changed asset IDs or relevant state, and freshly revalidates review eligibility before returning.

The result explicitly says preflight-only, publicationAuthorized:false, atomicPublishGuaranteed:false and requiresFreshPublishChecks:true. It contains no mutation method, store activation or signing invocation. A successful snapshot cannot be replayed as publication permission.

## Primary contracts and unresolved atomicity

GitHub recommends [draft, attach assets, then publish](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository). [Immutable publication](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) freezes assets and associated tag; a repository setting alone does not prove a particular published release immutable. The [asset response](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) supplies ID/state/type/size/digest, which are checked against independent local bytes.

[Release target_commitish](https://docs.github.com/en/rest/releases/releases#update-a-release) is ignored when its tag already exists. Therefore its echoed SHA is not tag identity evidence. The reviewed docs did not establish universal tag creation timing for drafts; this profile requires an existing checked direct ref rather than guessing. Creating such a ref remains a future separately authorized mutation.

[Unsafe conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests) are unsupported unless an endpoint documents them; release PATCH documents no atomic publish precondition/CAS. Initial/final reads do not atomically fence a subsequent publisher against another actor. DATA-DISTRIBUTION's serialization/CAS-against-prior-generation requirement is **not waived**. An active publisher needs a reviewed control-state claim/serialization solution or explicit normative reconciliation, plus fresh pre-mutation eligibility/API checks and post-publication immutable/tag/asset verification. No unconditional publish fallback is implemented. M3 maintenance control state is not an M4 publication authority.

## Repository policy evidence

The [policy endpoint](https://docs.github.com/en/rest/repos/repos#check-if-immutable-releases-are-enabled-for-a-repository) documents disabled status as HTTP 404. Bounded authenticated GET of this repository instead returned HTTP 200 with `enabled:false,enforced_by_owner:false`, response date 2026-12-03T21:57:46Z, API version 2022-11-28. The disagreement is retained in RESEARCH E-M4-11; do not infer enablement from success status. No setting was changed.

After build, `node dist/scripts/m4-publication-readiness.js --live` makes only two fixed read-only GitHub API queries using the developer's existing `gh` access. This is optional publisher/developer tooling, not a mandatory runtime credential or credential-free transport. It records source/dirty status and response metadata, emits only boolean policy values, and reports repository-policy readiness without publication authorization. CLI/HTTP errors fail the probe; there are no retries, state changes, draft creation or signing. Without `--live` it exits 2 before queries. A future enabled result would not establish rights, attestation or draft readiness.

## Verification

The existing 23 preparation/release-policy tests passed before edits. The 33-test focused suite passed afterward and in an independent read-only rerun. Ten new tests cover draft/published phase separation, exact seven-asset verification and attestation ordering, local origin/approval/root/trust caps, disabled/unknown repository policy, actual tag binding, bad signatures, corrupted/oversized bytes, final draft/policy/tag changes, private candidate capture, safe errors/admission release, bounded concurrent admission and expiry during source work. Successful API/signature/rights fixtures are synthetic, not genuine v2 publication evidence.

An initial test fixture held both initial and final repository reads, causing its own deadlock; the fixture now holds only initial admission and has a timeout. Another negative test initially expected UNSUPPORTED for a verifier rejection; inspection/execution of the existing provenance contract established INTEGRITY_FAILURE, and the test now models verification failure after a successful version check. Neither was a confirmed production defect or milestone escape.

Final local `npm run check` passed lint/typecheck/build and 314/314 tests, zero failures/skips. Source 02f8325 is on origin/main; CI [47216365990](https://github.com/rcreecy/winbin-mcp/actions/runs/47216365990) passed 314/314 on Windows, Ubuntu and Intel macOS, zero failures/skips ([portable counters](evidence/m4-publication-preflight-ci.json)). Existing action-runtime warnings and expanded ARM64 limitations remain.

Without `--live`, the readiness script exited 2 before queries. The [clean readiness observation](evidence/m4-publication-readiness.json) used API2026-03-10, received HTTP200 for both fixed GETs, observed enabled=false/enforcedByOwner=false, and correctly reported not-ready/UNSUPPORTED with zero mutations. This is repository-policy evidence only, not real draft/tag/asset or signing acceptance. Settings enablement requires separate explicit authorization under AGENTS.md; a question was raised, not acted on.

The maintainer subsequently explicitly authorized policy enablement. One enable request was sent; the immediate readback was false, then a later readback and independent check confirmed enabled=true/enforced_by_owner=false. No retry was sent and the original acknowledgement was not retained; cache/propagation remains an unproven explanation. The [clean enabled-policy readiness proof](evidence/m4-publication-readiness-enabled.json) reports policy-ready, not publication authorization. The [action record](evidence/m4-immutable-release-enablement.json) preserves the authorization and limits. This supersedes the pending question only for this repository setting.

Actual source-rights review, genuine v2 attestation, real draft/tag/asset acceptance, publication fencing and live clean-client release verification remain open. Repository enablement does not establish a particular release immutable. No proprietary payload or public data release was created.
