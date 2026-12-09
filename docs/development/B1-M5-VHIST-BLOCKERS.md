# B1 / M5 / V-HIST-01 blocker ledger

Updated 2026-12-08 from source `fe631b5` plus the current uncommitted schema-4 work. This is an implementation ledger, not a gate override. B1, M5 and V-HIST-01 remain separate.

| ID | Gate | Status | Acceptance condition | Evidence / work | Remaining dependency |
|---|---|---|---|---|---|
| BLK-001 | B1 | **closed by this change** | Every embedded member is durably bound to an admitted package/container identity with truthful disposition and profile metadata. | `HistoricalLedger` schema 4 adds `container_closures`, `container_members`, and `container_member_profiles`; `commitContainerClosure` rejects identity, inventory, digest and profile conflicts. Focused ledger test covers persistence and profile history. | PR review and full check on the committed revision. |
| BLK-002 | B1 | **closed by this change** | Incomplete closures, profile use, and reacquisition consequences are queryable without reading private JSON. | `incompleteContainerClosures`, `containerMembersByProfile`, and `containerMembersNeedingReacquisition`; replay and profile-change tests pass. | A production caller/receipt must invoke the durable method for each retained closure; current checked-in portable evidence remains evidence-only. |
| BLK-003 | B1 | **open** | All seven retained members have either bounded semantic extraction or an accepted typed unsupported/rejected boundary. | Five CAB members are hash-bound; PSF and servicing WIM are deferred. Metadata/SSU/wsusscan are extracted as raw CAB inventory but not semantically reduced. See [container closure evidence](evidence/historical-b1-container-closure-2026-12-08.json). | Capability profiles and bounded extraction/negative tests for each remaining class. |
| BLK-004 | B1 | **partially closed by this change** | Exact prerequisite/package graph distinguishes metadata, reconstruction, and installation edges. | Schema 5 adds `historical_dependencies`; typed edges require exact source identity, preserve target identity/status/evidence, and return missing targets as blocked/unresolved rather than guessing. Focused tests cover an admitted declared target and an unadmitted reconstruction baseline. | Retained real prerequisite package nodes and source evidence are still needed before any edge can become corroborated or reconstruction-ready. |
| BLK-005 | M5 | **open** | One baseline/descendant is reconstructed from the actual update representation and matches an independently expected digest. | Current comparison proves same-name byte differences only; `relationship` remains `unresolved`. | Eligible differential/PSF input, exact baseline identity, transform identity, isolated bounded worker, expected descendant digest. |
| BLK-006 | M5 / V-REP-01 | **partial** | Portable manifest roundtrip and cross-build workflow bind exact identities and a qualified relationship. | V-REP-01 manifest binding is implemented; x64/x86 structural pairs and current-source comparisons are reproducible, but continuity is not qualified. | Source/catalog relationship and reconstruction result, or an explicit rejected-continuity record. |
| BLK-007 | V-HIST-01 | **open** | Representative package/dependency strata, two exact versions with qualified continuity, durable replay/reuse/cleanup, bounded queries, deferred/reacquisition behavior, skewed fixtures and per-group measurements. | Current evidence covers retained deployment CABs, replay/reuse, and bounded comparisons. It does not cover representative PSF/WIM/SSU/metadata semantics, dependency closure, qualified continuity or integrated cost measurements. | Integrated benchmark matrix described by `docs/development/historical-planning/RESOURCES-BENCHMARKS.md`. |
| BLK-008 | M5 / V-SYM-01 | **open** | Matching live PDB identity plus bounded symbol evidence. | PDB7 parser and wrong-identity fixtures exist; latest live validation was a GUID/age mismatch. | A matching authoritative/corroborated PDB for an observed RSDS identity. |
| BLK-009 | governance | **externally pending** | Reviewable implementation is merged through the PR process and merged revision is verified. | PR [#79](https://github.com/rcreecy/winbin-mcp/pull/79) is open, mergeable, and hosted checks pass. | Maintainer review/merge; no direct `main` push is authorized. |

## Explicit non-claims

The schema-4 closure is not semantic PSF/WIM extraction, not a reconstruction result, not upstream authenticity, not Authenticode trust, not installed-state evidence, and not V-HIST-01 acceptance. The existing five extracted CAB members remain raw/member-level evidence until their parser result and field coverage are recorded.

## Next bounded work

1. Add versioned capability records and negative-path tests for metadata CAB, SSU CAB, wsusscan CAB, PSF, and servicing WIM; do not mark raw inventory as semantic extraction.
2. Add a minimal package/dependency graph with typed edge kinds and explicit missing nodes.
3. Use the first eligible differential slice to prove or reject continuity and reconstruction.
4. Run the integrated V-HIST-01 resource/replay/cleanup matrix only after the above inputs are exact and retained.
