# Offline metadata and provenance preparation

Requirements: DAT-001–003, SYN-001–002, SEC-001–002, COV-001, VER-001; ADR-011/014. This implements offline preparation and bounded build-provenance verification. It does not complete M4 distribution or synchronization. The maintainer confirmed metadata-only scope and authorized continued bounded trust work; this does not grant third-party rights. No release publication is activated.

## Local producer and reader

The producer reads the existing checked-in M3 evidence envelope, validates its completed fixed-package checkpoint and reproduces its single `compatctrl.dll` observation in newly created SQLite. It does not acquire a package or consume proprietary payloads. Coverage remains `processed_partial` for `windows-11-24h2-x64`, with one package, one observation, unknown source freshness and a null global denominator.

The catalog has strict versioned fields and canonical JSON encoding with one trailing LF. It binds the exact compressed and uncompressed SHA-256 digests, byte sizes, snapshot, generator revision, source revision, engine versions and source completion time. That completion time is the recorded processing success time, not proof of upstream freshness. Unknown fields, unsupported scope, unsafe filenames and incompatible schema versions fail closed.

SQLite is built from validated records in a fresh directory. Gzip uses level nine, MTIME zero and OS 255; FLG zero has no optional header CRC to invalidate. Repeated builds are compared within the recorded Node, SQLite and zlib profile. This is not a claim that arbitrary engine versions produce identical database or compression bytes. Format rationale and primary sources are in [RESEARCH E-M4-01](RESEARCH.md#e-m4-01--offline-shardcatalog-and-provenance-preflight-2026-12-02).

The local reader accepts only bundle objects branded by this process's private `WeakMap` during construction. Copies, serialized objects and imported files cannot establish that origin by supplying their own hashes. Before the first asynchronous staging operation, the reader copies the buffers, checks their original bindings, validates the catalog and compares bounded decompression with the expected SQLite bytes. It then writes an owned temporary file and opens SQLite with the engine's read-only flag, extensions disabled and trusted schema off. Ingestion is rejected. Closing the reader removes its checked temporary directory.

This local capability cannot be serialized into publisher trust. Preview files cannot authorize remote SQLite import, client activation or synchronization. The producer, reader and developer provenance verifier are not connected to Core/MCP acquisition or index synchronization.

## Bounds and preview files

| Item | Limit |
|---|---|
| M3 source evidence envelope | 32,768 bytes |
| Canonical checkpoint | 16,384 bytes |
| Canonical catalog | 65,536 bytes |
| Uncompressed SQLite shard | 8,388,608 bytes |
| Gzip shard | 2,097,152 bytes |
| Declared and observed expansion ratio | At most 128 |
| Catalog generation | Integer 1–1,000,000 |
| Preview directory | At most 32 managed objects and 67,108,864 bytes, including incoming staging bytes |
| Developer attestation bundle | 1,048,576 bytes |
| Developer trusted-root input | 262,144 bytes, additionally matched to the software SHA-256 pin |
| Verifier output | 262,144 bytes; at most four accepted verification results |
| Each GitHub CLI child | Eight-second deadline |
| GitHub attestation storage | Fixed production host/repository path, public IPv4 pinned per request, no redirects or GitHub auth |
| Raw Snappy attestation | 1,048,576 compressed/expanded bytes each; ratio at most 128 |
| Local generation store | At most 32 generation records, 32 SQLite shards (8 MiB each), 64 reader leases |

The preview experiment writes the compressed shard first and the unpublished catalog last under ignored `.local/m4/preview`. Filenames derive from the exact bytes: `<sha256>.sqlite.gz` and `catalog-<sha256>.json`. The publisher snapshots input buffers, holds an exclusive lock, validates existing objects before reuse, and stages new bytes with exclusive creation and fsync before atomic no-overwrite publication. Unknown entries, links, corruption and quota violations are preserved and reported. Interrupted writes do not create a partial final object. A stale or replaced lock requires inspection; it is not deleted automatically.

Source reads use a bounded regular-file reader with BigInt device/inode checks before opening, through the open handle and after reading. Growth, truncation, replacement and multiple links are rejected. Errors omit private paths. Local report replacement is separate from immutable preview publication. No preview is uploaded or made available as a release asset.

## Experimental developer provenance policy

The optional verifier requires the installed, reviewed GitHub CLI 2.101.0 and the pinned public root documented in [trust/README](../../trust/README.md). It invokes local artifact/bundle/custom-root verification with isolated empty configuration and cache directories, no inherited authentication variables, prompts disabled and bounded child output. This configuration is an offline verification experiment; no OS network trace or valid-attestation acceptance is implied by configuration alone.

The policy fixes the certificate identity to `https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main` and OIDC issuer to `https://token.actions.githubusercontent.com`. It rejects self-hosted signers and independently checks numeric repository ID `1480954989`, repository URI, exact source ref, exact certificate identity, and case-sensitive source/signer revisions against the catalog generator revision. Versioned CLI source shows that the workflow convenience flag uses a prefix expression and digest matching can be case-insensitive; the independent checks preserve the stricter repository contract.

The verified statement must use in-toto Statement v1, SLSA provenance v1 and exactly one subject whose sole digest is the exact catalog SHA-256. A structurally `published` catalog is only an assertion supplied for policy evaluation. `requirePublishedCatalog` rejects drafts; it does not verify signatures, immutable releases or asset identity.

Synthetic executor positives test policy decisions and process arguments. They are not cryptographic acceptance evidence. Actual malformed-bundle rejection is negative evidence only. Genuine build acceptance is a separate experiment below. Offline roots also cannot reveal later revocation; rotation requires explicit review.

## Genuine unpublished build experiment

`.github/workflows/publish-data.yml` retains the exact pinned future publisher identity but currently provides only manual main-branch metadata build provenance. A contents-read build job runs the deterministic suite and builds the existing one-observation unpublished catalog without acquiring Microsoft payloads. It emits only the checked catalog SHA-256. A separate signing job executes a SHA-pinned official attestation action, with contents-read, id-token-write and attestations-write; it executes no repository scripts. No contents-write, release, artifact upload, registry push, schedule or backfill exists in this workflow. The public Sigstore attestation records the catalog digest and workflow provenance in a public transparency log.

`node dist/scripts/m4-attestation.js --live --run <run-id>` validates a successful fixed-repository manual run, rebuilds the catalog for that exact source revision and fetches its bounded genuine attestation through the fixed GitHub API. Local pinned-CLI verification checks the existing strict certificate/root policy and exact signed run invocation URI, including run ID and attempt. Digest-wide API lookup alone cannot establish run attribution. The proof also checks rejection of a canonically modified catalog and confirms the ordinary published-catalog verifier still rejects the draft. `verifyUnpublishedCatalogOffline` returns only profile `experimental-unpublished-build`; `GenerationStore` rejects that profile. A build signature cannot invent immutable release/asset identity or authorize synchronization. Actual successful execution must be recorded before claiming this proof passed.

Actual [genuine build proof](evidence/m4-genuine-build-attestation.json): run 47028664306 at source 928f976, attempt1; committed verifier 692ca76 with a clean worktree. One actual attestation passed exact root/certificate/run policy. Canonical catalog tampering, wrong expected attempt and a corrupted genuine signature were rejected; the ordinary published-catalog gate still refused the draft. This was not a synthetic executor positive. Retrieval uses the documented fixed-repository signed storage URL and bounded raw Snappy decoding; signed query tokens are excluded from evidence. No OS network isolation was measured.

## Local generation store and synchronizer (`V-SYN-01/02` core)

`src/sync.ts` (`GenerationStore`) implements local generation management and injected-source synchronization without enabling unattended remote network sync or Core/MCP import:

- Modes: `lazy` (metadata activation with on-demand `ensureShard` and 12-hour default interval / ETag conditional checks), `selective`, `full`, `pinned` (explicit generation pin preventing silent advancement and allowing pin-targeted reactivation) and `offline` (refuses network source calls with `OFFLINE` while serving the installed active generation).
- Fail-closed ingestion: drafts (`UNSUPPORTED`), incompatible catalog schemas or SQLite user versions (`INCOMPATIBLE_SCHEMA`), failed/mismatched provenance receipts (`INTEGRITY_FAILURE`), unpinned rollbacks, and corrupted/interrupted compressed or uncompressed shards are rejected before shard staging or atomic `state.json` activation, preserving the prior generation and exposing `stale: true` and `lastErrorCode`.
- Concurrent readers, rollback and GC: reader admission/release uses the same writer lock as GC, while existing readers continue querying their bound generation. New opens and closes can return busy `RESOURCE_LIMIT`; a failed close can be retried. A missing lazy shard yields an incomplete reader whose queries raise `SNAPSHOT_UNAVAILABLE`, never a mixed generation. `rollback()` revalidates present target shards before atomic state change; `gc()` retains current, last known-good, pinned and leased generations. Bounded inventories finish before deletion; failed or foreign cleanup is visible and requires inspection.
- Software compatibility checks `minimumClientVersion` and reports `softwareUpdate.policy: 'notify_only'` (`SYN-003`).

## Commands and remaining gates

```powershell
npm run experiment:m4 -- --offline
npm run experiment:m4-trust -- --offline
```

The first command exercises the unpublished local build and read-only path. The second exercises the developer trust preflight and records its actual outcome; it cannot publish or enable synchronization. Deterministic test results and experiment evidence belong in STATE and RESEARCH after execution, not in capability claims inferred from these commands.

V-DAT-01 and live published V-SYN-01/02 remain incomplete. Genuine unpublished-build provenance has been exercised separately from publication. Remaining acceptance includes actual immutable metadata release/asset verification, genuine published-catalog binding, clean-client retrieval and end-to-end activation/concurrency/rollback against that real transport. Local injected-source state-machine regressions do not establish those live gates. Source/field rights questions remain documented; the maintainer approved continued metadata-only engineering. No release, shard publication, schedule or Core/MCP remote synchronization is enabled by this preparation.
