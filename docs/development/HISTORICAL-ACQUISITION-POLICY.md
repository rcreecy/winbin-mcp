# Historical acquisition policy and hydration

ACQ-001–002, SEC-001–002, IDX-004 and V-HIST-01 apply. The planner validates an exact private batch against the current maintainer-selected policy. It runs offline and emits a plan suitable for later budget reservation. The existing one-shot operations and publication controls retain their own authority.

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

The file-header observation identifies the exact advertised length, and Microsoft declares no update prerequisites. The retained Catalog declaration and HEAD receipt do not establish a right to retain or analyze the CAB. Microsoft’s Catalog FAQ points to the license terms that accompany each update. The reviewed one-shot GET remains conditional on an applicable grant or an authoritative rights determination covering the operator’s private retention and intended processing. [Header evidence](evidence/historical-h3-arm64-kb5045520-file-header-2026-12-12.json) · [Microsoft Catalog FAQ](https://catalog.update.microsoft.com/faq.aspx/home.aspx)
