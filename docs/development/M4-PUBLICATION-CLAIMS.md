# Final-publication control journal

Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–002, V-DAT-01; ADR-016. This is a bounded local protocol implementation, not a release publisher or hosted durability proof.

## Scope and unresolved contract

DATA-DISTRIBUTION requires serialized publication with compare-and-swap against the prior data generation. GitHub's release update API documents no atomic publish precondition. The existing read-only preflight does not supply one. This requirement remains open for an actual publisher.

The journal coordinates **final publication of an already staged data-1 draft**. The exact release and asset IDs do not exist before staging, so this protocol cannot yet protect draft creation or asset uploads. It does not create a remote control branch, stage a release, dispatch signing, mutate GitHub releases, grant publication permission or enable Core/MCP synchronization. Earlier staging will need separate authorization and a reviewed protocol before implementation.

## Local protocol

`PublicationJournal` requires an injected trusted `PublicationControlStore`; no default network adapter exists. A backend must enforce exact-parent, non-force CAS and return the actual current commit, canonical control bytes and actual sole immediate parent. Control records are an isolated one-file tree, never the M3 maintenance ledger. Backend authentication and protected history are external prerequisites; this protocol does not defeat an administrator rewriting its history.

The canonical JSON record caps at 8 KiB and 128 control transitions. Control revision is separate from data generation. It starts idle with published generation 0. Only idle → claimed, claimed → idle, claimed → armed and armed → published transitions are accepted. Every successor binds its predecessor SHA-256 and Git commit. Each operation has a fresh UUID nonce: concurrent same-owner transitions must produce distinct commits even if Git author, dates and other content match. Non-force Git updates that acknowledge an already equal SHA must not create two successful arm results.

A claim binds run ID/attempt, a unique claim ID, expected published generation 0, proposed data generation 1, exact source/review/envelope hashes, release ID and the ordered seven-asset identity/size/digest set. The same-instance successful claim handle permits cancellation or attempted arming while that exact claimed head remains current. Copied handles and stale owners fail closed. Owner authentication is the future trusted workflow's responsibility; owner strings alone are not authentication.

Arming requires a new same-runtime draft preflight started after the coordination operation begins, matching the reserved intent and still eligible after CAS. Copied JSON, altered results, cached or already-running earlier verification cannot supply that evidence. Review expiry during CAS leaves the durable armed marker intact and returns an error. Unknown acknowledgements never trigger automatic retry.

Armed state has no TTL, takeover, cancellation or automatic rearm, even for the same owner. An armed result explicitly returns publicationAuthorized:false. No HTTP mutation permit or exactly-once release operation is implemented. A future mutator must resolve the gap between this local coordination edge and GitHub's release operation, including uncertain HTTP outcomes and authorization checks.

Read-only reconciliation can record published generation 1 only after a newly started same-runtime verifier checks the actual immutable published release, direct exact-source tag, fixed repository/policy, pinned attestation identity/root, current rights review and all seven exact bytes. This verifier reuses the bounded preflight checks with published-phase validation; it never opens downloaded SQLite. The control record retains a digest of the verified intent/receipt/time. Synthetic or serialized receipts are insufficient. Once recorded, repeated reconciliation is read-only; initialization never resets the generation. New generations are outside this first-publication protocol.

## Verification and limits

Tests use real isolated local bare Git repositories and non-force pushes with fixed synthetic author dates. They cover competing owners, cancel/arm races, same-owner duplicate arms with distinct operation nonces, stale/copied handles, lost post-write acknowledgements, no rearm, immutable reconciliation, corrupted bytes, review expiry, malformed/noncanonical/oversized records, predecessor/owner integrity and the transition budget. Separate unit tests exercise defensive record handling.

API and cryptographic positive fixtures are explicitly synthetic; they do not establish actual rights, genuine v2 attestation, hosted GitHub control behavior or live immutable release acceptance. Actual source/field review and bounded genuine-v2 signing authorization remain open. A future hosted adapter, protected control branch and actual release mutator require independent review and evidence before claiming V-DAT-01 or published V-SYN-01/02.

Journal checkpoint f4650a7 passed local `npm run check` and CI [47234716482](https://github.com/rcreecy/winbin-mcp/actions/runs/47234716482): 322/322 tests on each of Windows, Ubuntu and Intel macOS, zero failures/skips. [Portable counters](evidence/m4-publication-journal-ci.json) bind the exact source revision. Independent static review found no confirmed issue. Expanded ARM64 and pinned action-runtime warnings remain outside this acceptance.
