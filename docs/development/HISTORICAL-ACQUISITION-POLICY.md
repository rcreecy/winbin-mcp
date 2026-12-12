# Historical acquisition policy and hydration

ACQ-001–002, SEC-001–002, IDX-004 and V-HIST-01 apply. The planner validates an exact private batch against the current maintainer-selected policy. It runs offline and emits a plan suitable for later budget reservation. The existing one-shot operations and publication controls retain their own authority.

## Rights and operational decisions

The December 12, 2026 maintainer decision confirms internal authorization and risk acceptance for the operating model, subject to applicable external rights and existing dispatch controls. Acquire only through authoritative Microsoft sources, keep source custody private, and verify integrity and provenance. Prefer transient custody. Justify any longer retention against a documented verification requirement and record its expiration or disposition. Use bounded, read-only processing and approved automation. Never execute acquired binaries or circumvent access or licensing restrictions. Public distribution follows the [metadata-only boundary](../DATA-DISTRIBUTION.md#metadata-only-distribution-boundary) for every supported surface. The maintainer decision supplies no external grant, license interpretation or Microsoft endorsement.

| Decision | Required evidence or approval |
| --- | --- |
| External rights basis | For a covered public Microsoft source, use the standing decision below and its source-class references. For exceptions, identify the applicable terms or other basis, allowed uses and reviewer disposition. Internal approval supplies no third-party rights. |
| Maintainer operational authorization | Approve a specific dispatch or standing class with current policy identity, operator, deadline, scope and limits. Revocation, expiry or unavailable authority prevents new dispatch. |
| Artifact eligibility | Independently bind source, product, architecture, update and file identity, prerequisites, expected length and digest, and processing capability. The acquisition receipt must verify the actual bytes before identity is promoted. |
| Retention authorization | Approve private custodian, storage location or environment, access, purpose, duration and disposition within the external rights basis. A local decision does not cover hosted custody by default. |
| Processing authorization | Approve the actual methods and outputs, exact input, worker isolation and resource bounds. Static factual extraction and reverse engineering require distinct scope decisions. |
| Publication authorization | Decide the permitted fields and provenance with source rights, notices and release approval. Raw Microsoft payloads remain excluded. [Metadata licensing](../METADATA-LICENSING.md) |

A reviewed rights determination can cover materially equivalent artifacts. Record the applicable terms/version, licensee and licensing program, jurisdiction where material, source and product scope, custody and duration, processing methods, output limits, reviewer, review conditions and decision. Compare every new artifact against that record as part of eligibility. A change in applicable terms, licensee, product coverage, custody environment, method or intended use requires re-evaluation before relying on the determination. A matching determination does not consume or replenish an operational budget.

A standing policy can reference the separate decisions in one approval record. For an eligible artifact within every current scope and the remaining budget, those decisions can be reused without a new package-specific maintainer approval. Review a material change or an out-of-scope operation before dispatch.

Store private supporting documents outside the repository. The policy digest reference pins a reviewed determination. The digest may reference the standing source-class decision for eligible inputs. The offline planner and reservation journal issue no worker grants or publication authority. A future dispatch must verify the applicable rights disposition and the separate operational, retention and processing approvals before starting the corresponding stage.

## Standing policy for public Microsoft sources

The maintainer directs the project to stop requiring separate license clearance for every file within this class. Apply one standing project decision to files Microsoft makes openly available through its own official public distribution sources. Use this route only for Winbin-MCP's core indexing functions: integrity and provenance verification and bounded, read-only extraction of factual technical metadata from temporary private custody. Record the official source, applicable class decision, verified input identity, processing profile and custody disposition in the existing evidence. Existing class-level source terms and references can be reused across equivalent files without asking the maintainer again for routine license clearance.

Continue to honor known applicable source and product terms. Escalate a concrete conflict, a changed term that affects the use, or evidence that the file or operation falls outside the class. Examples include authentication or acceptance gates, third-party terms, research that requires disassembly or reconstruction, a new hosted custodian or long-term corpus retention. Public download availability establishes source eligibility. Microsoft explains that Catalog updates may still be governed by accompanying or underlying terms. [Microsoft Update Catalog FAQ](https://www.catalog.update.microsoft.com/Faq.aspx)

Keep the existing dispatch, artifact eligibility, access, integrity, provenance, processing and resource controls. This decision is a standing rule for routine source-rights review. It grants no acquisition request budget or native worker access. The [metadata-only distribution boundary](../DATA-DISTRIBUTION.md#metadata-only-distribution-boundary) and review of published metadata and provenance still apply. Never redistribute source bytes or execute acquired code.

The [standing maintainer risk decision](../agents/governance.md#standing-maintainer-risk-decision) resolves repeated internal acceptance of residual uncertainty. A documented, good-faith source and scope basis can support eligible operations under existing authority. Escalate an established conflict, a specific missing permission, or a change affecting the basis. Maintain a versioned class record using the reviewed terms and their limits, accountable operator, source and product scope, custody environment, methods and outputs, retention and disposition, resource bounds, review triggers, expiry or revocation, and evidence requirements. Reference confidential materials privately. Evidence admission is a distinct decision: bind observed output to exact input, source context, profile and receipt before any durable ledger write. Field and source eligibility and final release authorization remain separate publication decisions.

## Trust and limits

Run `node dist/scripts/plan-historical-acquisition.js --offline <policy.json> <batch.json>` with `WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256` set by the trusted operator. The candidate document has no authority field. The environment value is the SHA-256 of the approved policy bytes, supplied separately from candidate discovery and writable only by the operator or a future protected control job. No default policy exists. Removing the digest revokes planning under that policy. Rotating it rejects prior policy bytes, and expiry limits new work. The CLI itself is a local planner and does not authenticate a maintainer or provide revocation across independent processes.

Each separately approved scope binds source, container format, product, branch, architecture and a reviewed source-rights evidence digest. Each candidate requires an exact Catalog update ID, pinned file digest and length, declaration, file-length receipt and prerequisite evidence. These digests bind evidence identities. Their underlying materials still require independent validation before staging. A candidate outside scope requires a new decision. Raw locators stay private. The plan carries their digests, exact file and evidence identities, policy expiry, and an auditable plan digest.

Planning assumes serial acquisition, with worst-case request, transfer and deadline consumption across every configured attempt, sum of retained input bytes and peak single-input staging bytes. It disallows duplicate raw digests or locators in one batch. The explicit `--reserve-offline <policy.json> <batch.json> <workspace>` mode commits the worst-case reservation to a private, bounded SQLite store. Repeating the exact plan reopens its prior receipt. Different plans cannot reclaim the same input digest or locator within a policy ID. Policy rotation with the same ID preserves consumption. Use one custodian-owned store for a campaign to enforce these totals. The reservation mode has no worker grant, refund, or automatic reset.

The future dispatcher must check the current policy before handing out a worker claim, serialize staging and charge uncertain attempts. Resume from verified bytes only after rehashing and rereading the current policy. Retry only a recorded transient failure within the remaining approved budget. Identity mismatch, unapproved redirects, encoding drift or uncertain prior writes require reconciliation. Reject bytes from the verified store, discard owned failed staging bytes, and retain the restricted audit receipt. No raw redistribution is permitted. Retention windows apply to verified private input objects, with cleanup handled by the eventual store custodian.

`node dist/scripts/plan-historical-acquisition.js --resume-offline <policy.json> <batch.json> <workspace> <custody>` reopens the exact reservation read-only and checks each content-addressed object without opening a source locator. Missing objects are pending. Matching bytes are verified against current policy and plan identity. A changed object or unfinished staging marker prevents a resume receipt. This command reports local readiness and grants no worker or parser access.

## Lifecycle and CI boundary

| Stage | Current path | Next automation gate |
| --- | --- | --- |
| Discovery | Reviewed fixed Catalog metadata profiles and deterministic offline reconciliation | Approved source policy, frozen queries and budgets, and typed zero, unsupported and incomplete results. |
| Planning and policy | Offline exact-scope verifier, worst-case batch plan and durable local reservations | Protected current-policy pointer, single authoritative hosted custodian and private candidate/evidence verification. |
| Acquisition | Separate reviewed one-shot operations | Approved payload scope, streamed exact-byte verification, private staging and interrupted-attempt reconciliation. |
| Structural and semantic processing | Existing isolated B0 and retained B1 entry points | Verified content identity, versioned profiles, bounded nested ranges and a resumable worker receipt. Larger MSU support needs file-backed streaming, not a larger in-memory buffer. |
| Provenance and ledger | Existing typed manifests, reconstruction receipts and exact replay | Reopen verified predecessor receipts, preserve input and extractor identities, and commit each stage idempotently. |
| Dataset generation and distribution | Existing offline build/staging evidence and M4 deferral | Independently approved source-field rights, permitted metadata projection, immutable signing and client verification. Raw Microsoft files stay in private storage and never enter CI logs, caches or artifacts. |
| Regression verification | Standard protected three-platform checks | Inert refusal, recovery and replay tests, with separately authorized real upstream validation for V-HIST-01. |

## ARM64 KB5045520

The maintainer's one-time direction applied only to the exact ARM64 GET, which completed and consumed the grant. The CAB stays in private acquisition staging. The [maintainer decision record](KB5045520-ACQUISITION-RIGHTS.md) records the receipt and checks pending for processing and any continued retention.

## Exact KB5041585 transfer

The developer-only `--transfer-kb5041585` mode accepts the fixed Windows 11 23H2 x64 Catalog MSU identity and one attempt. Use the normal offline planner and reservation first. The trusted operator binds the independently reviewed source revision and confined custody disposition in the campaign receipt. Alongside `WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256`, the operator selects `WINBIN_HISTORICAL_ACTIVE_TRANSFER_SHA256` as the SHA-256 of the UTF-8 compact JSON object with these properties in order: `mode` equal to `transfer-kb5041585`, `planSha256` from the reserved plan, `reservationRoot` and `custodyRoot` from the exact canonical private directories checked by `safeRoot`. Use one authoritative reservation workspace for this candidate. Changing policy or custody does not reset an attempt in that workspace.

```text
node dist/scripts/plan-historical-acquisition.js --transfer-kb5041585 <policy.json> <batch.json> <reservation-workspace> <private-custody>
```

Before opening the network stream the command requires the exact reservation, passes the existing space and custody checks and exclusively creates and flushes the candidate's attempt record in the reservation workspace. An interrupted or failed attempt remains spent. Do not remove the record or switch reservation workspaces to retry. The transfer uses one IPv4-pinned HTTPS GET, a 16 KiB header cap, no redirect or retry, exact HTTP 200 length and unencoded body, and the reviewed attempt deadline. It verifies the full raw SHA-256 and publishes only to private content-addressed custody. An already verified private object can be read back with no transfer. The reviewed command does not inspect the MSU, approve retention beyond the campaign decision or authorize public output.
