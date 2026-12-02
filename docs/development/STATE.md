# Execution state

Status: M0–M2 plus bounded M3 hosted maintenance validated for the declared one-package subset. Source checkpoints: 35adfba (M1), b2b528c (M2), 14a8abc (hosted M3). Repository is public, default main. Two authorized manual hosted maintenance runs passed; no releases or metadata shards published.

Current milestone: bounded M3 hosted persistence/reduction/restoration proof passed; broader discovery/scheduling remain deferred. Source d17bb8f repairs ESC-002 and passes all three platforms at 90/90, zero skips (run 46959980148). Expanded source 14a8abc passes local full lint/typecheck/build and 129/129, plus remote Windows/Ubuntu; macOS run 46965065325 remains queued. First hosted run 46965064300 and fresh-run reuse 46965628477 both pass. Source license and data-distribution rights remain pending.

| Gate | State | Evidence |
|---|---|---|
| M0 | Passed | Reproducible commands in AGENTS.md; main/public remote verified; deterministic Windows/Linux/macOS CI passed at d17bb8f. Expanded macOS validation remains queued. |
| M1 | Passed for declared subset | V-IDX-01: KB5045520 x64 package digest matched Catalog, 57-file bounded CAB inventory, partial format classification, stable repeated candidate. V-ACQ-01: exact package-origin compatctrl.dll committed and revalidated on reuse. See evidence/m1-package-first.json, evidence/m1-package-repeat.json and RESEARCH E-M1-01. Direct symbol bytes failed expected raw digest; not substituted. |
| M2 | Passed for declared subset | V-IDN-01, V-ACQ-02, V-API-01, V-COV-01: identity/conflict/provisional tests, failure/cache bounds, official SDK handshake + CLI parity, scoped unknown coverage. Real MCP call returned verified local artifact with repeat reuse. See evidence/m2-artifact-first.json and evidence/m2-artifact-repeat.json (committed generator b2b528c). |
| M3 | Passed bounded hosted subset; broader stage partial | Fixed registry, durable Git ledger, claim-before-cost, read-only worker, validated non-force reduction and fresh SQLite restoration proven in two actual runs. Attempt stays 1, generation stays 2 on reuse, same snapshot/head/success time, no second package download. Measurements and actual job outcomes in evidence/m3-hosted-maintenance.json. Scheduling/broader discovery/M4 publication remain deferred. |
| M4–M6 | Not started | No publication, sync, symbols or release acceptance claimed. |

Open risks: historical package availability; raw hash semantics; differential reconstruction; runner disk/time; catalog automation; metadata redistribution rights; trusted attestation verification. See RESEARCH.

M1 limits: one Setup Dynamic Update package, not a cumulative servicing or installed OS inventory. One selected PE, two unparsed manifest files, unresolved 9,800-byte trailer; signing not checked. Local benchmark records elapsed time, per-process maximum RSS and a computed one-package/one-artifact payload size, not total workspace usage, measured peak disk or hosted-runner viability. Fixed package adapter reuses a digest-verified local download. Fresh acquisition receipt cache uses `.local/m1/package-cache-v1`; older experimental caches without receipts intentionally fail closed. No acquired content executed. Package bytes and cache stay ignored under `.local/`.

Checkpoint: hosted source 14a8abc pushed to main. Operational branch maintenance-state holds only checkpoint.json at bc0fb6e77f89d663a3d9f2da21d3771bdf05f958, generation 2, processed_partial, attempts=1. It is internal control state, not an M4 trusted catalog. Collector/evidence/documentation checkpoint follows. Canonical commands in AGENTS.md; no tracked Microsoft payloads.

Next: expanded ARM64 macOS run 46965065325 was cancelled with no runner/steps due to documented capacity constraints; Windows/Ubuntu passed. Validate the changed free standard `macos-15-intel` pool, keeping expanded ARM64 acceptance unclaimed. Then M4 offline design/verification can proceed, while actual catalog/shard publication remains gated on distribution rights, trusted bootstrap, attestations and explicit publication authorization. Source licensing and broader scheduled discovery still need maintainer decisions. Keep maintenance dispatch-only; no further acquisition experiment without a changed hypothesis or explicit need. The completed two-run M3 authorization does not authorize schedules, releases/shards, policy changes, paid services or large backfills.

Maintainer decisions pending: source license (Apache-2.0 proposed), metadata publication rights for data distribution, private reporting channel, live-maintenance/release/backfill authorization. Source push to main and existing repository structure were explicitly authorized on 2026-12-02. No paid services authorized.

Checkpoint format: milestone / requirement IDs / commit / commands and outcomes / evidence paths / defects / blockers / next action. Keep only current actionable state here; durable history in Git and evidence register. Do not invent results.
