# Final-publication control journal

Requirements: DAT-001–003, LIC-001, SEC-001–002, SYN-001–002, V-DAT-01; ADR-016. This is a bounded local protocol implementation, not a release publisher or hosted durability proof.

## Scope and unresolved contract

DATA-DISTRIBUTION requires serialized publication with compare-and-swap against the prior data generation. GitHub's release update API documents no atomic publish precondition. The existing read-only preflight does not supply one. This requirement remains open for an actual publisher.

The journal coordinates **final publication of an already staged data-1 draft**. The exact release and asset IDs do not exist before staging, so this protocol cannot yet protect draft creation or asset uploads. A separately authorized developer experiment initialized one empty remote control root; no claim, release staging, signing, release mutation or Core/MCP synchronization was enabled. Earlier staging will need separate authorization and a reviewed protocol before implementation.

Maintainer-approved [ADR-020](../decisions/ADR-020.md) now supplies a separate [local pre-ID staging core](M4-STAGING-CORE.md). It does not change this final-control schema/root, connect a remote staging backend or authorize an HTTP writer. The local handoff uses fresh owned candidate preflight and retains markers/claims on cross-store uncertainty; actual hosted coordination and mutation recovery remain unverified.

## Local protocol

`PublicationJournal` requires an injected trusted `PublicationControlStore`; no default network adapter exists. A backend must enforce exact-parent, non-force CAS and return the actual current commit, canonical control bytes and actual sole immediate parent. Control records are an isolated one-file tree, never the M3 maintenance ledger. Backend authentication and protected history are external prerequisites; this protocol does not defeat an administrator rewriting its history.

The canonical JSON record caps at 8 KiB and 128 control transitions. Control revision is separate from data generation. It starts idle with published generation 0. Only idle → claimed, claimed → idle, claimed → armed and armed → published transitions are accepted. Every successor binds its predecessor SHA-256 and Git commit. Each operation has a fresh UUID nonce: concurrent same-owner transitions must produce distinct commits even if Git author, dates and other content match. Non-force Git updates that acknowledge an already equal SHA must not create two successful arm results.

A claim binds run ID/attempt, a unique claim ID, expected published generation 0, proposed data generation 1, exact source/review/envelope hashes, release ID and the ordered seven-asset identity/size/digest set. The same-instance successful claim handle permits cancellation or attempted arming while that exact claimed head remains current. Copied handles and stale owners fail closed. Owner authentication is the future trusted workflow's responsibility; owner strings alone are not authentication.

Arming requires a new same-runtime draft preflight started after the coordination operation begins, matching the reserved intent and still eligible after CAS. Copied JSON, altered results, cached or already-running earlier verification cannot supply that evidence. Review expiry during CAS leaves the durable armed marker intact and returns an error. Unknown acknowledgements never trigger automatic retry.

Armed state has no TTL, takeover, cancellation or automatic rearm, even for the same owner. An armed result explicitly returns publicationAuthorized:false. No HTTP mutation permit or exactly-once release operation is implemented. A future mutator must resolve the gap between this local coordination edge and GitHub's release operation, including uncertain HTTP outcomes and authorization checks.

Read-only reconciliation can record published generation 1 only after a newly started same-runtime verifier checks the actual immutable published release, direct exact-source tag, fixed repository/policy, pinned attestation identity/root, current rights review and all seven exact bytes. This verifier reuses the bounded preflight checks with published-phase validation; it never opens downloaded SQLite. The control record retains a digest of the verified intent/receipt/time. Synthetic or serialized receipts are insufficient. Once recorded, repeated reconciliation is read-only; initialization never resets the generation. New generations are outside this first-publication protocol.

## Verification and limits

### Injected GitHub control-store adapter

`PublicationGitStore` implements the backend logic using a required trusted request callback. Its constructor has no default authenticated transport and is not wired to a workflow, product CLI or MCP. The [native developer transport](M4-PUBLICATION-CONTROL.md) supplies an explicit GET-only default and bounded read proof. Its fixed routes address only this repository's publication-state ref and Git objects; M3 maintenance routes and release APIs are excluded. One explicitly authorized empty-root initialization completed; further control writes remain separately gated. No publication claim or release mutation occurred.

The adapter validates fixed public repository ID1480954989/main before interpreting a missing ref. It caps requests at 32 KiB and JSON responses at 64 KiB; the injected transport must independently cap wire bytes/time before decoding, authenticate the fixed API2026-03-10 endpoint and prohibit redirects. Trees contain exactly one 100644 publication.json blob. Canonical control bytes cap at 8 KiB, with independently computed Git blob/tree SHA1 identities. Every fetched commit, including the immediate predecessor, must have physical root/nonroot shape matching its control revision. These Git IDs are internal control identities, not catalog authenticity evidence.

Append snapshots caller inputs before awaits, validates exact expected head/digest and legal successor before object writes, creates an exact-parent child and rereads its tree/bytes/parent before one force:false ref mutation. No retry is issued. A lost acknowledgement or 5xx succeeds only after reading back the exact own commit/bytes/parent, never a rival successor. Default server author/time prevent claiming locally reconstructed commit hashes. History authentication and protection remain the trusted backend/workflow's responsibility.

Independent review found and repaired a malformed-predecessor gap before this adapter checkpoint: physical root shape was checked only for the current record, while a fetched predecessor could incorrectly carry or omit its own parent. Both cases now have regressions that assert zero object/ref writes. This was an uncommitted defect, not an escape through an earlier gate. Ten focused adapter tests passed, including actual local Git blob/tree identity comparisons; their API commit IDs and responses remain synthetic. No hosted control branch or remote durability proof was created.

Tests use real isolated local bare Git repositories and non-force pushes with fixed synthetic author dates. They cover competing owners, cancel/arm races, same-owner duplicate arms with distinct operation nonces, stale/copied handles, lost post-write acknowledgements, no rearm, immutable reconciliation, corrupted bytes, review expiry, malformed/noncanonical/oversized records, predecessor/owner integrity and the transition budget. Separate unit tests exercise defensive record handling.

API and cryptographic positive fixtures are explicitly synthetic; they do not establish actual rights, genuine v2 attestation, hosted GitHub control-write behavior or live immutable release acceptance. Actual source/field review and bounded genuine-v2 signing authorization remain open. Authorized hosted control writes, protected history and an actual release mutator require independent review and evidence before claiming V-DAT-01 or published V-SYN-01/02.

Journal checkpoint f4650a7 passed local `npm run check` and CI [47234716482](https://github.com/rcreecy/winbin-mcp/actions/runs/47234716482): 322/322 tests on each of Windows, Ubuntu and Intel macOS, zero failures/skips. [Portable counters](evidence/m4-publication-journal-ci.json) bind the exact source revision. Independent static review found no confirmed issue. Expanded ARM64 and pinned action-runtime warnings remain outside this acceptance.

Adapter checkpoint971a5ee passed final local `npm run check` and CI [47237166864](https://github.com/rcreecy/winbin-mcp/actions/runs/47237166864):332/332 on each declared platform, zero failures/skips. [Adapter counters](evidence/m4-publication-git-store-ci.json) bind the repaired source. API/signature positives remain synthetic; native Git comparisons/races are actual local observations.
