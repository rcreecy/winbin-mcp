# Native publisher preflight source

Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–003, V-DAT-01, V-SYN-01/02, V-LIC-01 and V-SEC-01. Scope is the existing one-observation,12-field data-1 candidate. Historical H0 declarations and future intelligence schemas are excluded.

`createPublicationPreflightSource(candidate, credential?)` implements the trusted `PublicationPreflightSource` read interface. Configuration is publisher/operator-only, with an explicitly supplied existing credential or GH_TOKEN; it is not a product CLI/MCP argument. The factory validates a bounded visible-ASCII credential and privately captures a same-runtime branded candidate, canonical manifest, fixed release ID and seven file sizes before awaits. Copied/deserialized/mutated origins fail. It supplies no mutation, signing, activation or publication receipt.

## Binding and transport

The only metadata GETs are the fixed rcreecy/winbin-mcp repository, immutable-release policy, selected release ID and direct refs/tags/data-1. JSON reads reuse the existing native fixed-host GitHub primitive with explicit credentials,15-second DNS/request deadline, public IPv4 connection pinning, no redirects and64KiB declared/streamed JSON cap. Git-control route allowlists are unchanged. Non-200 statuses fail; a policy response must still pass the orchestrator's explicit enabled=true check. A404 is not guessed to mean disabled or authorized.

`readDraft()` clears prior selection, rejects other release IDs before network, then applies the existing v2 draft validator to the actual API response. Only its exact seven unique asset IDs, names, content types, hashes and local byte sizes can establish the private selection map. Invalid/rechecked drafts cannot retain an older asset capability. `readAsset()` accepts only a selected ID and its exact local size; callers cannot increase a byte bound or supply a URL. One active call per source prevents selection races; all source instances share a four-read admission cap. Every completed/failed operation releases admission, and read failures clear selection.

Binary reads share the existing bounded release GET loop through the explicitly publisher-only `publisherAssetRead()`. Credentials are sent only to the initial api.github.com asset-ID endpoint. A200 binary response or one302 to the existing strict repository1480954989 signed asset host is supported. Each hop resolves/pins public IPv4; the redirect receives no Authorization, Cookie or API-version header. The two hops share one15-second deadline. Declared/streamed length, encoding, interruption and exact local byte caps remain enforced; the absolute compressed-shard cap stays2MiB. No downloaded SQLite is opened or persisted by this source.

The public consumer `releaseRead()` signature, route list, conditional behavior and credential-free headers remain unchanged, including when GH_TOKEN is set. The private GET-loop extraction was checkpointed separately after the same17 tests passed before/after. No new dependency, workflow, credential provisioning or product entry point is introduced.

## Authority remains in preflight

The source authenticates/bounds reads, not rights or provenance. `preflightPublication()` still validates current separately approved review/digest, pinned root/attestation identity and source before asset reads, compares each byte/hash with the captured local candidate, then rechecks actual repository/policy/draft/tag and current review eligibility. Successful fixture assertions are synthetic. A leaf read or completed preflight never grants publication authority or atomic GitHub publication CAS.

## Verification and current gate

Baseline consumer release HTTP tests passed17/17 before and after extraction. Focused release/preparation/preflight/native-source tests passed62/62, zero failures/skips. Full `npm run check` passed ESLint, strict typecheck/build and406/406 tests, zero failures/skips. Eighteen new tests/subtests cover authenticated fixed reads and verifier ordering, selected IDs/exact bounds, invalid origins/configuration, invalidated selections, wrong policy/tag/draft IDs, altered/oversized bytes, review expiry, metadata redirects/limits/sanitization, source admission, redirect credential stripping, unchanged consumer credentials and stalled redirected transfer deadline. Independent read-only source/test review found no confirmed defect; no escaped defect was identified in this slice.

All HTTP and positive signature/rights fixtures in this slice are local/project-authored or synthetic; no live adapter proof, H0 request, control initialization/claim, tag/draft/upload, signing, release or settings change was performed. The next reviewed design gate is [pre-ID staging ownership and final-publication coordination](M4-STAGING-DECISION.md). Actual field/source approval, real eligible staged IDs, genuine v2 signing and published clean-client acceptance remain unresolved. The existing control root and consumer behavior are preserved.

The staging architecture was subsequently approved and the [local core](M4-STAGING-CORE.md) implemented under ADR-020. Its wrapped preflight checks the exact staging claim marker on initial/final draft reads without changing this source's transport or consumer behavior. Durable staging storage, operation reconciliation and any live proof/write remain separate gates.

Source checkpoint3d2f3dc is on origin/main. CI [47347707251](https://github.com/rcreecy/winbin-mcp/actions/runs/47347707251) passed406/406 on Windows, Ubuntu and Intel macOS, zero failures/skips ([source-bound counters](evidence/m4-publication-source-ci.json)). Expanded ARM64 and pinned action-runtime warnings remain outside this acceptance. The evidence does not claim a live authenticated draft/SAS observation.
