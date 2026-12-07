# M4 staging ownership decision brief

Status: architectural direction accepted by maintainer “Approved, proceed” on 2026-12-04; formalized in [ADR-020](../decisions/ADR-020.md). The [local staging core](M4-STAGING-CORE.md) implements preparation/reservation/handoff, not an HTTP mutator or live authority. Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–003, ADR-016, V-DAT-01 and V-LIC-01. Applies only to the current one-observation/12-field profile; no intelligence-plan schema expansion.

## Material boundary to resolve before a mutator

DATA-DISTRIBUTION requires serialized publication against the prior data generation. The accepted final-data-1 journal can claim only an **already staged** exact release/asset set. Its intent includes actual release ID and the seven-asset identity/size/hash set. Neither draft creation nor uploads can be owned by that claim before those IDs exist. A successful read preflight, GitHub workflow concurrency group or initialized idle root does not resolve this gap or atomically fence release PATCH.

Do not extend the accepted final-control schema/root silently, invent IDs to obtain a claim, put synthetic review approvals into production, or reuse M3 maintenance state. The approved direction is a **separate versioned staging-intent/ownership protocol** with an explicit handoff to the existing final journal. Local schema/logic are now implemented; authenticated durable storage, operation observation, recovery and mutator integration still require review/evidence. This decision does not allocate a new control branch or authorize creating one.

## Approved sequence and identity boundary

| Step | Required binding/evidence | Authority limit |
|---|---|---|
| Reserve staging intent | Exact source revision, generation1/prior published generation0, current approved review digest/policy, bounded local raw/gzip sizes/hashes, stable document/input hashes, owner run/attempt and fresh nonce. | Independently validate the real source/field review and local origin before any upload. No release/asset IDs are asserted yet. |
| Observe authorized draft/tag writes | Record actual API release ID and verify the existing direct data-1 tag at the exact source. | Explicit mutation authorization and authenticated staging ownership required. Never infer tag identity from target_commitish. |
| Observe authorized shard/document uploads | Bind actual IDs to the reserved local bytes and exact names/types/sizes/digests. | Rights and owner remain current. No unowned replacement, delete, takeover or blind upload retry. |
| Seal the existing v2 envelope | Only after actual release/shard IDs exist, use them to prepare the unchanged outer envelope and signing subject. Record the selected catalog/document IDs after their actual uploads. | Resolve any ID-dependent document bytes explicitly against reserved inputs. No signed-byte rewrite or fictional ID binding. |
| Handoff to final coordination | Exact seven verified assets, genuine authorized v2 attestation, fresh eligible review and native preflight produce the existing final intent. | Only then claim/arm the final journal. Staging ownership must not release a competing writer prematurely. |
| Final publication and reconciliation | Fresh final-mutation checks and a separately reviewed uncertainty/fencing strategy, then actual immutable API/tag/asset proof and clean-client verification. | Git CAS alone does not make release PATCH atomic. No completed V-DAT-01 or publication permission is inferred. |

The [create-release contract](https://docs.github.com/en/rest/releases/releases#create-a-release) supplies actual API identities and makes target_commitish irrelevant when the tag already exists. Do not guess draft tag-creation timing. The current catalog binds the shard asset ID; it does not need a fictional catalog-asset ID to break a self-reference. Preserve DATA-DISTRIBUTION's assets/attestation-before-verified-catalog publication order, including explicit review of the draft upload versus immutable publication boundary.

The [upload contract](https://docs.github.com/en/rest/releases/assets#upload-a-release-asset) documents that an upstream502 can leave an empty starter asset and suggests deletion. That provider advice is not proof of project ownership or authorization to delete/retry. An unknown write acknowledgement must retain the staging reservation and record uncertainty. Reconcile through bounded reads against the exact authenticated owner/operation and intended bytes; ambiguity requires inspection. Define explicit recovery evidence before permitting any retry, cancellation, cleanup or ownership transfer. No automatic expiry/takeover is proposed for a possibly completed mutation.

## Local adapter gate

The bounded staging-store/operation-observation adapter is reviewed complete at the local fixture level. `StagingGitStore` remains a separate staging-only injected store; `inspectStagingAttempt()` performs bounded read-only reconciliation only for an acknowledged release identity; and uncertain acknowledgements retain durable markers without retry, reset, takeover or mutation authority. Focused staging tests passed 36/36 and canonical `npm run check` passed 642/642 with zero failures/skips. An independent read-only review found no confirmed defect. This evidence does not establish hosted durability, provider CAS, owned staging, rights, signing or publication.

## Next genuine gate

The architecture decision and local adapter gate are accepted only at fixture scope. Any mutator or remote staging-state allocation needs a separately reviewed, explicitly authorized provider-write and acknowledgement plan. Actual source/field decisions are still unresolved; the maintainer's existing independent-work statement does not need repeating and is not a substitute. Real signing/staging/publication and any live proof need their own concrete bounded authorization. Current core/native adapter acceptance is fixture-only; H0 partial inventory is not a prerequisite or blocker for this slice.

Independent read-only review recommended the separate pre-ID intent boundary and found no conflict requiring weakening an accepted gate. Maintainer approval resolves this architecture decision only. The final initialized root, disabled Core/MCP sync and all current licensing/provenance conditions remain unchanged.
