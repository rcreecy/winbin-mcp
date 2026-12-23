# Verification escape ledger

An escape is a confirmed defect that passed an earlier defined verification gate, not an ordinary implementation failure. Record only actionable root-cause and prevention evidence. Never fabricate entries.

## ESC-041 — Container closure commands reopened bounded receipts by path

Requirements: IDX-003, SEC-001, V-HIST-01. On ba87ca3, both closure commands emitted a raw filesystem error containing the private input path when an adapter receipt was missing. Both checked the 128 KiB limit before reopening the receipt by path. The earlier entry-point proof supplied only present receipts.

Both commands now validate and read bounded receipt bytes through the same descriptor before producing output or opening a ledger. Missing receipts return a path-free SNAPSHOT_UNAVAILABLE. Oversize, malformed and linked receipts are refused. Two retained checkpoint cases reproduced the original portable summaries and durable replay digests after exact receipt restoration. [Retained closure receipt proof](evidence/historical-b1-bounded-container-receipts-2026-12-11.json)

## ESC-040 — Historical metadata transport did not enforce the frozen method and body

Requirements: SEC-001, DAT-002, VER-001. On `9955cbf`, the compiled capture helper let a substituted POST body, a GET on a POST profile, and a POST on a GET profile reach mocked DNS and HTTPS. The earlier tests checked URL admission and the expected CLI body. The direct transport boundary checked only the URL. The reproduction made zero network requests.

The helper now rejects a mismatched method or body with `INVALID_INPUT` before DNS, HTTPS, or attempt-budget consumption. Regression tests keep the original exact candidate profile, separately bind the proposed Server predecessor profile, and verify one exact admission and refusal to repeat. The CLI still requires separate authorization for any live profile.

## ESC-042 — Catalog admission trusted a changed stored reconstruction identity

Requirements: IDN-003, REP-001, V-HIST-01. On e50dfd9, a disposable copy of the retained .1591/.2454 ledger held a different component name under the original pair ID. Catalog admission accepted the stale row and wrote an association. The portable manifest builder had its own pair identity check, but the admission path used the ledger read directly.

The ledger now rederives the pair ID at readback and returns INTEGRITY_FAILURE for a malformed row or an identity mismatch. Both the supported association writer and reconstruction CLI refused the changed row before mutating the retained ledger copy. Replacing the disposable copy with the exact original bytes restored the same reconstruction manifest and association IDs, and repeat admission preserved the resulting database bytes. [Retained reconstruction readback](evidence/historical-b1-reconstruction-pair-readback-2026-12-11.json)

## ESC-035 — A new profile could overwrite exact extracted member identity

Requirements: IDX-002–004, IDN-001, ADR-021, V-HIST-01. A profile change on unchanged retained KB5043080 container evidence admitted a substituted `DesktopDeployment.cab` digest. The existing same-profile checks did not constrain a new profile against earlier exact member bytes. The same substitution passed when the current profile deferred that member and its old extraction was visible only in history.

The writer now checks incoming extracted sizes and digests against current and historical extracted evidence before any profile writes. Both substitutions failed without changing stored bytes. A profile may still defer a member, and the original matching identity can be restored and replayed. Exact retained comparisons, the original ledger and adapter receipts were preserved. [Retained profile transition proof](evidence/historical-closure-profile-identity-2026-12-10.json)

## ESC-043 — The prerequisite listing window hid an exact servicing-stack edge

Requirements: IDX-003, IDX-004, V-HIST-01. On 5049a59, the KB5049685 layout command filtered a page of at most 16 dependencies for its exact corroborated edge. Sixteen unrelated rows in a disposable copy pushed the real edge outside that page. The command returned SNAPSHOT_UNAVAILABLE although the admitted edge still existed.

The layout command now filters for the exact source, target and evidence scope before applying the bounded duplicate check. The general listing stays bounded. On the same retained inputs, the command returned the original 267-entry layout receipt despite the unrelated rows. A second exact match returned INTEGRITY_FAILURE, and both disposable ledger states were byte-stable through inspection. This covers the existing layout projection. LZX semantics and broader admission remain open. [Retained exact lookup evidence](evidence/historical-b1-ssu-exact-dependency-lookup-2026-12-11.json)

## ESC-034 — Reacquisition query returned a false requirement flag

Requirements: IDX-003, IDX-004, ADR-021, V-HIST-01. On `8f79402`, the aggregate query correctly selected members with an outstanding requirement from a prior profile, then projected the current profile's false flag. The earlier closure proof counted eligible rows without checking the history-only case.

Every row in the aggregate reacquisition query now reports the outstanding requirement. The profile-specific view still reports the flag recorded for that profile. In a disposable copy using two exact retained checkpoint closure receipts, all seven history-only rows reported false before the fix and true afterward. The second closure, bounded row limit, unresolved artifact comparison and stored bytes were preserved. [Retained closure query proof](evidence/historical-closure-reacquisition-queue-2026-12-10.json)

## ESC-033 — Missing staged historical input returned a raw filesystem error

Requirements: IDX-003, SEC-001, API-001. On `6f38625`, the historical input reader let the initial missing-leaf error escape as `ENOENT` with the local path. The existing bounded input checks exercised present and unsafe files. The added cleanup regression failed on the missing input.

Initial absence now returns a typed `SNAPSHOT_UNAVAILABLE` with a path-free message. The existing file identity, link, size and digest checks still apply. Three retained CAB staging cycles returned the typed absence after removing verified disposable copies and refused same-size substituted bytes before the exact retained copies were restored. [Retained local recovery proof](evidence/historical-retained-local-recovery-2026-12-10.json)

The assembly CLI used a separate retained-evidence reader on `c75993a`. A missing reviewed receipt or an absent local CAB leaf produced a raw path-bearing filesystem error. The reader now reports these absences as path-free `SNAPSHOT_UNAVAILABLE`. The retained KB5045520 trial refused both missing inputs before creating a stage. Restoring the exact local CAB then allowed the existing managed admission and cleanup, preserving the original CAB, receipt and ledger.

## ESC-044 — Rejected servicing-stack admission migrated a legacy ledger

Requirements: IDX-003, IDX-004, V-HIST-01. On 5049a59, the baseline KB5043113 admission command opened a writable ledger before checking the reviewed target build and retained source closure. On two disposable copies of the original schema-3 ledger, the command reported the expected refusals only after migrating both copies to schema 8.

The command now checks the build and exact source closure read-only before opening a writer. Admission rechecks the closure inside the write transaction. Both refusals preserved the original schema-3 copy bytes. After an explicit closure admission, the exact target reproduced the prior corroborated edge and byte-stable replay. Baseline layout still returned RESOURCE_LIMIT under the existing inventory cap. [Retained admission preflight](evidence/historical-b1-ssu-admission-preflight-2026-12-11.json)

## ESC-032 — Equivalent dependency replay could add a second edge

Requirements: IDX-003–004, ADR-021, V-HIST-01. On `eba8964`, a disposable copy of the retained x64 checkpoint ledger accepted a blocked reconstruction edge and then stored a second row for the same fields in a different object-key order. The ID was derived from the caller's object serialization.

The writer now matches stored identity fields before assigning a new ID and serializes new IDs in a fixed field order. Replay preserves a single legacy row's original ID. When multiple equivalent rows already exist, the writer returns `INTEGRITY_FAILURE` and preserves every row for explicit reconciliation. Focused tests exercised both cases. A real retained edge replayed byte-identically with reordered fields on a fresh copy and on two copies seeded through the previous writer. Prior edges and the unresolved artifact comparison remained unchanged. [Dependency replay proof](evidence/historical-dependency-order-replay-2026-12-10.json)

## ESC-045 — Rejected reconstruction admission migrated a legacy ledger

Requirements: IDX-003, REP-001, V-HIST-01. On cbfede7, absent and switched closure IDs in the supported reconstruction command returned SNAPSHOT_UNAVAILABLE after migrating disposable copies of the exact prior schema-5 construction ledger to schema 8.

The command now validates closure identity and any existing reconstruction row with a read-only ledger before opening a writer. The write transaction repeats the same validation. The two refusals preserved the original schema and bytes. Exact admission still migrated successfully, reproduced the prior PA31 pair identity, and replayed without changing the admitted ledger. No reconstruction transform ran. [Retained reconstruction preflight receipt](evidence/historical-b1-reconstruction-admission-preflight-2026-12-11.json)

## ESC-031 — Declared supersedence accepted a mismatched update identity

Requirements: IDN-003, REP-001, ADR-021, V-REP-01. On `24c626e`, the portable relationship builder and verifier accepted independently substituted KB identifiers and Catalog update IDs on either end of a declared Setup Dynamic Update supersedence claim. The checks compared only the package digests. All four substitutions were accepted and given canonical digests when applied individually to the retained relationship input.

Both entry points now bind the digest, KB and update ID of each declared endpoint to its comparison observation. The four mismatched fields were refused and the unchanged retained manifest kept its original canonical digest. Component continuity remains unresolved. [Retained relationship](evidence/historical-setup-du-relationship-2026-12-10.json)

## ESC-046 — Rejected assembly admission migrated a legacy ledger

Requirements: IDX-003, IDX-004, SEC-001, V-HIST-01. On cbfede7, both direct and managed assembly admission opened a writable ledger after verifying the CAB but before checking for its exact admitted package. The package was absent in the retained schema-3 ledger. Both commands reported SNAPSHOT_UNAVAILABLE after migrating their disposable copies to schema 8.

Both paths now use a read-only admission check for the package, member and projection before opening a writer. The write transaction repeats those checks. Refusal preserved the schema-3 copies byte-for-byte. With the correct retained schema-6 corpus, managed admission returned the expected work and package IDs, replay preserved the committed bytes, and cleanup removed the 9,333,093-byte stage. [Retained admission proof](evidence/historical-b1-assembly-admission-preflight-2026-12-11.json)

## ESC-030 — Structural reduction exceeded the observation budget

Requirements: IDX-004, SEC-002, ADR-021, V-HIST-01. On `402423f`, a disposable copy of the retained ledger grew from 122 to 133 observations when the structural reducer applied an exact retained KB5048667 x86 result. The single-observation reducer enforced the documented limit of 128, and the structural reducer used a separate insert.

Both reducers now check the same budget inside the write transaction. The over-limit batch returns `RESOURCE_LIMIT` and rolls back its writes while retaining the reservation for explicit stopped-worker recovery. Exact observation replay remains valid at capacity. The focused fixture and retained report confirmed these behaviors. No package was opened or worker invoked. [Observation budget proof](evidence/historical-observation-budget-2026-12-10.json)

## ESC-047 — Container closure accepted an unrelated adapter digest

- Scope: IDX-004 and V-HIST-01, retained KB5043080 member-closure admission and replay.
- A KB5043080 adapter receipt with its outer digest replaced by the retained KB5048667 digest passed both compiled closure commands. An unrelated package identity failed only after the durable command migrated its disposable schema-3 input. The ledger also selected one row silently when the admitted outer identity had multiple package aliases.
- Require adapter and closure outer SHA-256 equality. Require a unique admitted package on a read-only ledger before opening the writer, and repeat the identity check in the write transaction. Authored fixtures cover ambiguous aliases. Retained evidence covers refusal with identical schema-3 file bytes, valid recovery and byte-stable replay.
- Evidence: [retained red/green receipt](evidence/historical-b1-container-outer-binding-2026-12-11.json). Scope is closure admission. It supplies no new extraction or historical continuity proof.


## ESC-029 — Exact structural replay omitted typed member outcomes

Requirements: IDX-004, COV-001, ADR-021, V-HIST-01. The retained KB5043080 x64 cold report recorded two malformed members. Its exact zero-worker replay omitted the counts and exposed only table totals. B0 now reports the same profile-scoped member outcomes on fresh and reused structural runs. The retained ledger reproduced 11 observed, zero unsupported and two malformed members without opening a package or invoking a worker. Profile, extractor, build and digest mismatches did not reuse the record. Partial coverage remains explicit.

## ESC-048 — Reactivating a container profile skipped its archived evidence

A retired profile could return with the same adapter and version but a different parser result or different non-extracted member evidence. The current profile check did not compare against archived rows. On a disposable copy using the exact retained KB5043080 closure, the supported command accepted the conflicting result and changed the ledger.

Reactivation now checks the complete archived member identity and parser result before writing. Reuse state and the historical reacquisition marker track lifecycle state. The conflict leaves the current ledger unchanged. An exact reactivation preserves the closure identity, and repeating it preserves the ledger bytes. This evidence covers retained metadata replay. [Retained red/green receipt](evidence/historical-b1-archived-profile-replay-2026-12-11.json)

## ESC-028 — WIM manifest allocated before its size check

Requirements: IDX-004, SEC-001–002, V-HIST-01. On `b83549e`, the WIM adapter read the entire manifest into memory before checking the existing 64 KiB limit. The focused source guard failed on the inherited implementation. The existing preflight continued to refuse a manifest one byte over the limit after reading it.

The adapter now checks the open stream's length before allocating, then reads exactly that length and checks EOF. A shortened or lengthened input fails before parsing. The Windows inert test accepts an exact-limit manifest through to the existing destination check and rejects a manifest one byte above the limit. Both paths preserve the existing member and emit no extraction report. This preflight proof did not invoke WIMGAPI or read a retained update.

## ESC-024 — WIM adapter promotion could replace retained evidence

Requirements: IDX-002, ACQ-003, SEC-001 and VER-001. The reported create-new WIM receipt behavior was checked with fresh destinations only. The adapter used a forced member move and a report existence check followed by a replacing write. A pre-existing member or a late report collision could therefore replace evidence. This was confirmed by source inspection. No lost retained evidence was observed.

The adapter now rejects existing destinations before native extraction, publishes named members without replacement, and stages its complete report before a no-replace rename. The Windows inert test verifies pre-existing bytes and untouched output directories. A late conflict can leave this invocation's already-promoted members without a success report. Operators must preserve the partial output and use a fresh directory for a separately authorized repeat. No WIM extraction was run for this repair.

## ESC-023 — closure reuse transition omitted member checks

Requirements: IDX-002–004, IDN-003, ADR-021, V-HIST-01. In the merged closure reducer, changing reuse state under the same adapter and profile validated aggregate counts and member names before the update. An equal-length changed member digest escaped that check. A small fixture on `ce9ea0c` failed to observe the expected `INTEGRITY_FAILURE`. The earlier adapter-only digest-drift proof exercised a different check.

Fix `acbd79b` compares exact member metadata before updating reuse state and sets no new flags when reuse state already matches. A separate current-schema-open regression identified a database-header rewrite caused by running old migrations on every writable open. The repair retained old-schema migration and skipped migration for current schema 5. Approved retained reports confirmed exact replay of both closures and byte-stable repeat. [Closure replay proof](evidence/historical-b1-closure-replay-2026-12-10.json)

## ESC-026 — MCP parity fixture shared an undersized aggregate deadline

Requirements: V-API-01 and VER-001. The inherited stdio/CLI parity fixture hit its 10-second aggregate deadline in Intel macOS jobs [48644301860](https://github.com/rcreecy/winbin-mcp/actions/runs/48644301860) and [48644648711](https://github.com/rcreecy/winbin-mcp/actions/runs/48644648711), on two unrelated feature revisions. The affected jobs reported cancellations at 10,307.52 ms and 10,045.79 ms. Separate exact-head runs passed. The fixture starts ten CLI subprocesses in sequence, each with an existing 4-second cap, in addition to the MCP exchange.

The test-only aggregate deadline is 30 seconds. Per-operation deadlines, output bounds, existing assertions and runtime behavior remain unchanged. A successful rerun does not erase the observed cancellations.

## ESC-022 — dependency status could omit the exact target

Requirements: IDX-003–004, IDN-003, ADR-021, V-HIST-01. The typed ledger in merged `b975bd1` checked target admission only when the caller supplied digests. A `declared` or `corroborated` edge with both identity fields null skipped that check and persisted. The retained KB5048667 replay on `ef84908` failed because the expected `INVALID_INPUT` was absent. The replay used a fresh private ledger. No prior retained ledger was edited.

Fix `b8c0395` requires both exact target identity and admitted target rows for those statuses. Existing blocked/unresolved semantics remain available. The focused fixture covers both statuses. The retained checkpoint retry bound the exact admitted KB5043080 member and rejected evidence drift. [Replay evidence](evidence/historical-b1-prerequisite-replay-2026-12-10.json)

## ESC-021 — WIM adapter chunked reads produced incorrect reconstructed bytes

Requirements: IDX-004, SEC-001–002, ADR-021, V-HIST-01. The initial bounded WIM adapter at `45f2aa8` read each member in repeated 1 MiB calls while recreating an empty `OVERLAPPED` value. That produced stable but incorrect CAB hashes for large members; the first smoke receipt was committed as evidence before an independent `expand.exe` extraction check. The defect was detected when the same member read in one bounded call produced a different hash and successfully expanded through the Windows CAB tool. No ledger admission, publication, execution or external mutation used the incorrect bytes.

The repair uses one exact native read per manifest member, bounded by the declared member size, and refreshes the private hashes. A two-member smoke run now reproduces the one-call hash and `expand.exe` succeeds. The full two-package extraction was rerun; corrected hashes and parser outcomes are in `historical-b1-checkpoint-screening-2026-12-08.json`. Root cause: the WIM file API's read-position behavior was assumed to be sequential across reset overlapped structures without an independent byte-equivalence check. Prevention: keep the exact-read bound, require an independent native/existing-tool extraction check before evidence admission, and never treat a stable hash as sufficient proof of reconstruction correctness.

## ESC-020 — live Catalog detail labels differed from fixture contract

Requirements: IDX-002–004, COV-001, VER-001. The accepted candidate-detail profile on merged `fafcf23` made its one authorized Microsoft GET safely, but the first offline replay returned `unsupported-detail-fields` because the live page labels were `Supported products:` and `KB article numbers:` while the fixture parser recognized only `Products:` and `KB:`. No package-file assertion, locator dereference or payload request occurred; the safe unsupported outcome prevented an incorrect projection.

The repair at `81878993b85e48c9a0ccb64ef5995a3dbfc089de` accepts only those exact observed label alternatives and expects the observed product value `Windows 10 and later Dynamic Update`; the focused replay then parsed one update identity and retained explicit update-level-only limitations. The one-GET capture remains immutable/private with body SHA-256 `b98e772486dfa14dde7bf58d8069672a42864a245e2fd2a34382e4897fb4d3d1`; no live retry was made. Root cause: the fixture encoded a plausible label vocabulary instead of the bounded source contract. Prevention: preserve safe unsupported outcomes, add source-shaped fixtures from each accepted primary capture, and admit only exact known alternatives. No schema, acquisition, trust or publication scope changed.

## ESC-019 — resource entry kinds ignored declared partitions

Requirements: IDX-004, IDN-003, SEC-001–002, ADR-021. Accepted parser source on merged `e716d6b` summed named/ID entry counts without requiring the per-entry name-kind bit to agree with its partition. A malformed named slot could therefore be selected as numeric RT_VERSION16 and yield observed version data. An authored probe and independent review reproduced the mismatch; no live package incident was observed.

The regression failed before repair with a missing expected INTEGRITY_FAILURE. Repair validates the existing kind bit against the existing count boundary before projection, for root and child directories alike. Tests cover both mismatch directions and valid mixed/numeric layouts; focused PE/package/ledger tests passed56/56. Root cause: trusting one representation of identity while ignoring its independent declared partition. No named-resource decoding, schema or capability expansion is involved.

## ESC-018 — parser emitted export ordinals outside admission range

Requirements: IDX-004, IDN-003, SEC-001–002, ADR-021. Accepted parser source on merged `3e2a3b2` allowed base-plus-index ordinals above uint32. Existing reducer validation failed closed, but the direct parser reported invalid observed entries and worker admission could lose a whole result instead of recording a malformed member. No durable-admission bypass or live package incident was observed.

An authored regression failed before repair with a missing expected INTEGRITY_FAILURE; independent review confirmed the range mismatch. Repair validates emitted ordinals after zero-RVA holes are skipped. Tests preserve max-valid ordinals/trailing holes and admit a mixed malformed/valid package outcome. Root cause: derived-field arithmetic was not checked against the already-enforced reducer range. No schema or loader contract expansion is involved.

## ESC-017 — forwarder decoding exceeded its declared export extent

Requirements: IDX-004, IDN-003, SEC-001–002, ADR-021. Accepted parser source on merged `5dc566d` classified a forwarder by its starting RVA but could read its remaining text and terminator beyond the declared export directory. A bounded authored fixture and independent review reproduced the same declared forwarder for complete and truncated directory ranges. No live package incident was observed.

The regression failed before repair with a missing expected INTEGRITY_FAILURE. Repair constrains string decoding to the remaining directory bytes in addition to the existing string/raw-section caps. A final-byte terminator passes; shorter ranges fail; focused PE/package/ledger tests passed53/53. Root cause: validating the starting pointer did not validate the complete variable-length field. No schema, trust, loader, acquisition or publication expansion is involved.

## ESC-016 — export parsing exceeded the declared header extent

Requirements: IDX-004, IDN-003, SEC-001–002, ADR-021. Accepted parser source on merged `c897916d` read a 40-byte export header when the declared directory size was smaller, as long as those bytes existed elsewhere in the raw image. This could produce observed exports from bytes outside the claimed directory extent. No live package incident was observed.

The authored boundary regression failed before repair with a missing expected INTEGRITY_FAILURE. Repair adds a declared-size check before header reads. Tests cover every undersized value0–39, valid size40, existing aliases and absent0/0; focused PE/package/ledger tests passed52/52. Root cause: raw-file readability was checked without the corresponding declared-directory minimum. No schema, loader, acquisition, trust or publication scope is added.

## ESC-015 — import lookup high bits silently aliased declared identities

Requirements: IDX-004, IDN-003, SEC-001–002, ADR-021. Accepted parser source at merged `cefd0af` masked PE32+ name thunks to 32 bits before interpreting their RVA. Nonzero out-of-field bits could therefore produce the same observed import name as a valid low RVA; ordinal entries similarly omitted validation of bits outside the flag and ordinal fields. No live package incident was observed.

An authored fixture reproduced the name alias, and the regular/delay import mask regression failed before repair with a missing expected INTEGRITY_FAILURE. Repair validates the complete thunk against its permitted name/ordinal mask before integer conversion. Focused PE/package/ledger tests passed 51/51. Root cause: bounded RVA reads were checked after lossy masking, while tests omitted invalid high-bit values. No schema, acquisition, loader resolution or trust expansion is involved.

## ESC-014 — version-resource traversal lacked aggregate work admission

Requirements: IDX-004, SEC-001–002, ADR-021. Accepted resource parsing on merged `da569e3` limited each directory, depth and collected leaves, but repeatedly traversed aliased empty subdirectories without an aggregate work limit. The new synthetic alias regression failed with a missing expected RESOURCE_LIMIT exception. No live package incident was observed; native worker deadlines remained separate containment.

Repair shares 128-directory/4,096-entry budgets across each version-resource parse, including root and repeated references, and rejects excess before allocation/recursion. Existing normal and nearby-boundary fixtures pass; focused PE/package/ledger tests passed 50/50. Root cause: leaf/depth bounds were treated as sufficient despite directory reuse amplifying work without producing leaves. No schema or output-profile expansion is involved.

## ESC-013 — certificate envelope skipped padding and admission span checks

Requirements: IDX-004, SEC-001–002, ADR-021. Merged v6 source at 658627a accepted nonzero bytes skipped between rounded certificate entries. Its structural reducer also admitted certificate offsets outside the member and overlapping/gapped or excessive aggregate spans. These are bounded-envelope validation defects, not signature-verification bypasses; v6 never claimed signature verification. No live package incident was observed.

Two separate synthetic regressions failed against the inherited behavior (missing expected exceptions). Repair validates zero skipped padding and validates in-file rounded extents, contiguous ordered rows and the existing 1 MiB table cap before durable admission. Focused PE/package tests passed 39/39. Root cause: original tests exercised entry lengths and coarse file bounds but omitted skipped bytes and cross-entry worker-result consistency. No schema, trust, ASN.1 or network expansion is involved.

## ESC-012 — contract capture discarded observed HTTP status

Requirements: IDX-002–004, COV-001, VER-001. Prepared source1702d74 passed525 tests locally and on three platforms (CI47404271455); runtime-identical d02ea29 executed the separately approved two-GET contract probe once. It stopped after its first HTTPS request with UPSTREAM_UNAVAILABLE, zero captured body bytes and no second request. The transport's safe error message contained the numeric status but the CLI persisted only error.code. Exact status was lost; no404, access-blocking, missing-resource or transient-outage conclusion is supported. Bounds and stop/no-retry behavior held; this is an evidence-observability defect, not an acceptance bypass.

Regression proof before repair: eight focused tests/subtests gave two passes/six failures because contract HTTP503 and HTTP200 MIME/size/interruption errors lacked numeric details. H0/followup compatibility cases passed. The separate contract profile now attaches only an observed integer100–599 status to typed errors; legacy H0/followup shapes are unchanged. Its CLI retains sanitized failure observations (fixed URL, local code, numeric status or null, observation time), never upstream text/headers/body/other details. Successful receipts explicitly record200. The capture clock also starts before CLI Git/filesystem preconditions. Forty source tests and43 combined source/receipt/entry-point tests pass, zero failures/skips. Full-gate acceptance is recorded in STATE after completion.

The original dispatch/report are preserved and hash-bound in evidence/historical-contract-first-attempt.json. Status remains null there, not backfilled. No live retry, unused-budget continuation, payload acquisition or new contract success was claimed. Root cause: tests checked typed code and stop policy but did not require status to survive transport-to-journal admission. Numeric-only transport and receipt regressions now cover that seam.

## ESC-011 — raw control transport did not constrain ref bodies

Requirements: SEC-001–002, DAT-003, V-SEC-01. Accepted publication transport at c04f605 passed the 440-test gate but checked the route without constraining the ref in POST /git/refs or forbidding force:true on PATCH. PublicationGitStore itself generated the correct fixed ref and force:false; no wrong-ref write or live incident was observed. The raw internal control-write transport was the incomplete namespace boundary.

A new publication regression expected INVALID_INPUT before DNS for cross-profile ref creation and forced updates. Before repair it reached mocked DNS and failed with NETWORK_FAILURE. A staging regression independently reproduced the missing body guard. Both factories now validate privately captured JSON: exactly ref+sha with the profile's fixed ref for creation, or exactly sha+force:false for update. Default read-only access is unchanged. Combined store/transport checks passed55/55; expanded preparation/store/transport checks passed142/142, zero failures/skips. These are synthetic wire and isolated native Git tests, not hosted write evidence. Root cause: route-only tests omitted body namespace and force-policy cases. Both are now normal regressions.

## ESC-010 — control adapter erased typed transport failures

Requirements: SEC-001–002, DAT-001–003, V-SEC-01. Escaped adapter971a5ee's local and three-platform332-test gate (CI47237166864). The injected-request catch converted every exception to NETWORK_FAILURE, including an actual bounded transport's RESOURCE_LIMIT and INTEGRITY_FAILURE. Limits still rejected bytes; this was incorrect error classification, not an acceptance bypass or observed live publication incident.

The new native transport integration regression streamed two40000-byte chunks and expected RESOURCE_LIMIT through PublicationGitStore.read(). Before repair, the focused run passed13/14 and failed that assertion with NETWORK_FAILURE. Correction preserves a WinbinError's stable code while replacing its message with the static adapter diagnostic; generic exceptions remain NETWORK_FAILURE. Resource-limit and malformed-JSON regressions ensure classification survives without credential/body details. Earlier API fixtures exercised generic exceptions and oversized returned values, but not typed failures thrown by a real bounded transport. Native transport integration is now part of normal CI; actual hosted publication-claim writes remain unverified.

Repair acceptance: native transport source44b499f passed348/348 locally; source96a8d3e adds the initialization opt-in guard and passed349/349 locally and on all three declared CI platforms (run47242841021). A separately authorized empty-root initialization subsequently succeeded; no hosted publication claim or release operation was performed. The typed-error regressions remain mocked-wire failure tests, distinct from actual successful control-plane observations.

## ESC-009 — review eligibility could expire during generation staging

Requirements: LIC-001, SEC-001, SYN-001, V-LIC-01, V-SYN-01. Escaped source 8188239's local and three-platform 279-test gate (CI 47189114576). The store checked review eligibility and recorded `activatedAt` using the synchronization start time; shard and generation-file staging could outlast the review without preventing activation. Independent integration review reproduced a synthetic review expiring at 12:00:01, staging advancing the clock from 12:00:00 to 12:00:02, and successful activation still recording 12:00:00. No real review, release or production sync was involved.

Correction: revalidate v2 eligibility and record fresh admission time after shard work, then run a synchronous fresh eligibility guard after staged-state byte/parent checks immediately before replacing the active pointer. Expiry rejects activation, retains the prior pointer and exposes stale/error status. Immutable unactivated records can remain for inspection/GC; retry must pass current eligibility again. V1 bytes and historical reads/explicit rollback remain unchanged. Trusted injected `SyncOptions.now` is still a developer logical-clock seam; the native bridge never accepts it.

Observed regression proof: the three new tests `native bridge rejects rights expiry during shard staging before activation`, `native bridge rejects rights expiry during generation staging before activation`, and `native bridge records fresh admission time after delayed but still eligible shard staging` all failed against the pre-repair store (identical to 8188239), with the bridge under development. After repair all three pass. Independent read-only verification passed 51/51 client/store tests, zero failures/skips; full local `npm run check` passed 288/288, zero failures/skips. Closed at repaired source 778bc88: CI 47195138171 passed 288/288 on Windows, Ubuntu and Intel macOS, zero failures/skips ([portable counters](evidence/m4-bridge-ci.json)). These synthetic-clock/filesystem proofs establish the defect and repair, not genuine published v2 acceptance.

ESC-003–008 closure: repair 692ca76 passed 211/211 locally and on Windows, Ubuntu and Intel macOS in run 47031430840, zero skips. [Regression proof](evidence/m4-sync-regressions.json) records the 16 baseline failures and repaired passes; [platform proof](evidence/m4-repaired-ci.json) records actual remote counters. These are local/injected-source acceptance results, not live release synchronization coverage.

## ESC-003 — reader lease publication raced generation collection

Requirements: SYN-002, SEC-001, V-SYN-02. Escaped d922312's 181-test local/platform gate (CI 46983553420). GC held the writer lock while snapshotting leases, but a reader could publish a lease afterward without that lock, before deletion of its generation. New lease staging could also disrupt unlocked lease scans. Correction: serialize reader admission/release with GC through short local critical sections. Existing readers continue querying; new opens/closes may return busy RESOURCE_LIMIT and close can be retried. Deterministic regression: `GC excludes a reader attempting to acquire a generation after the lease snapshot`. This fails against the isolated d922312 module and passes after repair. No production remote synchronization was enabled. Status: repaired; independent review, 16/16 focused regressions and local full gate 211/211 pass, zero skips. Revision-bound results are recorded in evidence/m4-sync-regressions.json.

## ESC-004 — unchanged catalog paths bypassed policy and cache reconciliation

Requirements: SYN-001–002, COV-001, V-SYN-01/02. Escaped d922312's 181-test local/platform gate. Early HTTP 304/same-generation returns skipped missing full/selective shard prefetch; 304 without an installed catalog incorrectly recorded success. Missing-shard reporting used selected targets rather than actual shared cache contents. Independent no-network proof also showed pin1/current2 plus 304 reporting success and downloading generation2 despite the pin; same-generation HTTP200 rejected that mismatch. Correction: reconcile policy-selected shards and actual cache before success; reject empty 304 and pinned-target mismatches before prefetch. Regressions cover four full/selective × 304/same-generation combinations, failed prefetch preserving prior state, empty 304, shared-shard truth and pin mismatch. All eight response/cache/pin regressions fail against isolated d922312 and pass after repair. Status: repaired; independent review and local full gate 211/211 pass, zero skips. No production network transport was activated.

## ESC-005 — synchronization resource limits applied after copying or omitted scans

Requirements: SEC-001, SYN-002. Escaped d922312's 181-test local/platform gate. A fetched shard Buffer was copied before its 2 MiB cap was checked. Generation, shard and lease scans/admission had no finite entry budget. Correction: validate the input length before copying; streaming inventories cap 32 generation records, 32 shard files (each at most 8 MiB), and 64 leases. Preflight inventory/validation completes before GC deletes objects. At capacity, fail RESOURCE_LIMIT while retaining data; close readers or inspect retained state rather than deleting stale leases automatically. Oversize/cap regressions fail against isolated d922312 and pass after repair. Status: repaired; independent review, 16/16 focused regressions and local full gate 211/211 pass, zero skips. Revision-bound results are recorded in evidence/m4-sync-regressions.json.

## ESC-006 — interrupted staging and suppressed validation-file cleanup

Requirements: SEC-001, SYN-001–002, V-SYN-01/02. Escaped d922312's 181-test local/platform gate. Staging cleanup compared a partially written file's size with its original empty stat and silently retained `.stage-*.part`; subsequent scans rejected that orphan. Separate `.check-*.sqlite` cleanup suppressed unlink failures: injected EACCES left a check file yet activated the generation, which poisoned later scans. Correction: cleanup must identify the owned object independently of written length, verify complete staged bytes before publication, and surface denied/foreign cleanup while preserving prior active state. Both prefix-write and denied-validation-cleanup regressions fail against isolated d922312 and pass after repair; denied cleanup also preserves primary validation codes and foreign replacement bytes. Status: repaired; independent review and local full gate 211/211 pass, zero skips. Test failures are injected local filesystem conditions, not observed production incidents.

## ESC-007 — rollback activated corrupt previously installed shard

Requirements: SYN-002, SEC-001, V-SYN-01/02. Escaped d922312's 181-test local/platform gate. Rollback validated generation record JSON but did not revalidate already present shard bytes before replacing state. Correction: validate every present target shard before activation; missing lazy shards stay explicitly incomplete, and corrupt present bytes preserve the working current generation. Regression `rollback verifies present previous-shard bytes before replacing the working active generation` fails against isolated d922312 and passes after repair. Status: repaired; independent review, 16/16 focused regressions and local full gate 211/211 pass, zero skips. Revision-bound results are recorded in evidence/m4-sync-regressions.json.

## ESC-008 — experimental receipt accepted unrelated root and production flag

Requirements: DAT-003, SEC-001, SYN-001. Escaped d922312's 181-test local/platform gate. Local receipt validation accepted any correctly shaped root digest and either boolean production flag despite the experimental profile and softwareRootPin claim. Correction: require the actual software-pinned root digest and productionSyncAuthorized:false. This does not turn a serialized receipt into independent cryptographic authority; the injected verifier remains a trusted developer seam, and Core/MCP remote sync remains disabled. Regression `experimental receipt gate rejects a different software root or claimed production authorization` fails against isolated d922312 and passes after repair. Status: repaired; independent review, 16/16 focused regressions and local full gate 211/211 pass, zero skips. Revision-bound results are recorded in evidence/m4-sync-regressions.json.

## ESC-001 — coercible hash accepted by candidate validation

Requirements: API-001, IDN-001, SEC-001. Escaped revision/gate: M1 candidate-validation implementation 35adfba; the real acquisition slice passed, but malformed runtime types were incompletely tested. During M2 independent review, `expected.sha256: ['a'.repeat(64)]` passed `validateCandidate` because regex/template operations coerced it to text. New observed-content SQLite ingestion then raised a raw binding error instead of `INVALID_INPUT`; transaction rollback prevented that persistence. Declaration-only provisional ingestion could persist the array and emit it in search. No wrong artifact acquisition or cache commit was observed.

Discovery evidence: direct Node experiment printed `Confirmed: non-string SHA-256 accepted before repair`; reviewer reproduced `ERR_INVALID_STATE` at SQLite binding and array-valued provisional evidence in search. Root cause: relying on TypeScript field types and coercing operations without runtime primitive checks. Correction: validate candidate/object structure and primitive string types before regex, interpolation or binding. Regression: `test/index.test.ts` rejects array/object/null/number hashes for observed, declared and unresolved evidence before persistence; surrounding acquisition tests still verify exact-byte checks. Preventive action: malformed primitive-type cases join identity-boundary tests. Status: closed at b2b528c after full working-tree checks passed 88/88 tests (78 M2 and ten pending M3), ESLint, strict typecheck and build; no skips. Independent reviewer confirmed the repair.

Template: ESC-NNN | requirement ID | defect and impact | escaped gate/revision | discovery evidence | root cause (or unknown) | corrective change | regression test | preventive action | status. Close only after regression evidence. Periodically review repeated root causes; update gates rather than accumulating redundant rules.

## ESC-002 — benign filesystem aliases rejected as redirected caches

Requirements: ACQ-003, API-001, SEC-001, VER-001. Escaped local M1/M2 gates at 35adfba/b2b528c; broader platform acceptance was not previously claimed. Remote Windows runs 46952399543 and 46952948975 failed at `safeRoot` with `Cache path redirected`; Ubuntu passed and macOS was matrix-cancelled. The guard compared realpath spelling with the supplied absolute string, conflating aliases with a changed filesystem object. A bounded local `C:\PROGRA~1` experiment reproduced rejection despite matching BigInt device/inode and no symbolic link. The literal runner TEMP spelling was not captured, so its exact alias remains unobserved.

Correction: preserve every supplied ancestor's no-link check, then compare supplied/canonical directory device/inode identities (including nonzero inode), returning canonical spelling. Test-owned temporary directories are canonicalized after creation, avoiding OS aliases such as macOS's /var without admitting symlink cache roots. Matrix fail-fast is disabled so platform evidence is retained. Regressions accept only same-identity alias spelling and reject different-object canonicalization, while junction/link tests remain mandatory. Independent focused acquisition tests passed 20/20. Status: closed at d17bb8f after local 90/90 and remote run 46959980148 passed lint/typecheck/build and 90/90 tests with zero skips on Windows, Ubuntu and macOS.

## ESC-025 — production preflight ran before inert timeout and assignment modes

Requirements: SEC-001, V-SEC-01 and SEC-004/#63. On merged `a2e0a37` with locally verified Node 24.24.0, the approved timeout wrapper invocation exited 1 before starting a child. Its detached checkout lacked the B0 build output. After building offline, source inspection and an inert parameter-set replay confirmed a second deterministic blocker. The timeout and assignment parameter sets leave production package/workspace/report paths empty, and production path resolution was positioned before the self-test branches. The focused ordering regression failed before the repair. No fresh native invocation was made on that revision.

The inert branches now exit before any production path or compiled-worker checks. Their child commands, timeout, cleanup and Job Object limits are preserved. PowerShell syntax and focused ordering checks pass. A native pass still requires separately authorized execution on an exact reviewed revision. The earlier build-preflight stop and later offline path reproduction are not containment evidence.

## ESC-027 — v8 checksum replay omitted earlier intelligence groups

- A retained v8 setup-update comparison database had zero stored debug rows even though the native source reports contained observed RSDS identities. The reducer's debug, version and load-configuration conditions stopped at v7 while v8 inherited all three groups.
- Persist the groups when present in the validated structural result. Replaying the same v8 report preserves row counts and rejects conflicting stored evidence. Older incomplete ledgers remain readable and need exact retained report replay to recover omitted records.
- The regression reproduced the omission through the existing ledger reducer before the repair. Source identity changes invalidate completed reuse under the previous reducer.

## ESC-036 — B0 replay identity omitted runtime dependencies

IDX-004, SEC-001 and V-HIST-01. At `fa7257d` the B0 extractor key omitted the local runtime modules for PE similarity, inventory parsing, assembly-manifest validation and the worker environment. A change isolated to one of those modules could leave the replay key unchanged. The compiled dependency regression reported all four omissions before the fix. The repaired inventory covers the local runtime imports of all three entry points, and the receipt exposes the runtime and lockfile digests used to reproduce the key. The focused regression passes. No stale result or operational B0 rerun was observed.

## ESC-037 — Historical ledger opened files using unsupported WAL mode

IDX-004, SEC-001 and V-HIST-01. The private construction profile uses DELETE journaling, but at `f3712e0` the read-only constructor accepted an authored valid WAL-mode database. The writer also opened SQLite before requesting DELETE. The bounded header preflight now refuses a WAL file before SQLite can use its companion state or convert its mode. A fixture verifies typed refusal through both entry paths, byte preservation and successful readback after explicitly switching the fixture back to DELETE. The retained ledgers remain on the supported rollback format.

## ESC-038 — B0 resource manifest bound ran after reading the file

SEC-001 and V-SEC-01. At `91af707` the Windows B0 resource manifest reader used `ReadAllBytes` before applying its 64 KiB limit. The normal processing entry also probed its raw report path before path resolution. Both paths now validate directly supplied path forms before filesystem probes, and the resource manifest uses the bounded open-stream pattern already used by the WIM adapter. The baseline regression exposed the late read bound. Inert Windows fixtures cover the exact size and one byte over, ordinary local resolution, and rejection of direct share and device forms. Execution manifests still require the separately reviewed exact revision and digests.

## ESC-039 — B0 recovery had no operator path for a hot journal

IDX-004 and V-HIST-01. The operator command introduced by PR #167 could inspect a stopped attempt only after opening its ledger read-only. A retained process-loss experiment independently observed SQLite code 776 when rollback was required. At `c73b8f8` the authored hot-journal fixture reproduced the generic CLI failure. The corrected command reports the condition and offers a distinct, explicit recovery action that verifies both file digests under the workspace lock. It activates SQLite rollback without schema migration or reservation release. The fixture and disposable retained-ledger check verify byte-exact recovery and refusal of mismatched inputs. No operational B0 interruption was performed.

## ESC-049 — Exact historical dependency readback ignored language

IDX-004 and V-HIST-01. The scoped dependency lookup at `520182f` omitted the recorded language. An authored ledger returned an `en-us` prerequisite when asked for a language-neutral edge. The lookup now matches the language, including exact null, and the retained SSU layout reader asks for the same neutral scope its admission writes. Locale variants no longer mask each other. Competing evidence within one exact scope still fails closed. No retained package was reopened.

## ESC-050 — Container closure readback silently replaced invalid UTF-8

IDX-004 and V-HIST-01. At 217a52d, a malformed byte in an adapter report could be replaced during decoding and ignored by the projection, allowing the production closure entry point to return success. Both receipt files now require strict UTF-8 before JSON processing or ledger access. The authored entry-point regression covers malformed adapter and closure bytes, preserves an existing ledger and confirms valid non-ASCII evidence still works. No retained payload was opened.

## ESC-051 — Reconstruction readback conflated incomplete ledger evidence with absence

IDX-004, REP-001 and V-HIST-01. At ffa5010, a stored pair with a missing closure was dropped by the reconstruction join, and malformed Catalog association JSON escaped as a generic parser failure. The lookup now distinguishes a missing pair from a stored pair whose endpoint cannot be verified, and malformed Catalog evidence returns a typed integrity failure. Authored read-only regressions cover missing references and malformed JSON or schema without changing the ledger; known-good receipts retain their original identities.

## ESC-052 — Historical benchmark query could be complete without measurement

IDX-004, VER-001 and V-HIST-01. The benchmark run fixture at 40291f7 marked a zero-sample query complete without a latency observation. The report validator now requires a positive sample count and p95 latency for a complete query group. Independently anchored query result digests remain required by the run verifier. Unsupported and partial evidence retains its existing representation. The archived deployment benchmark still verifies as partial.

## ESC-053 — Container profile changes could alter deferred member sizes

IDX-004 and V-HIST-01. At 2f21ff0 a new profile could change a deferred member's declared byte count while keeping the same exact outer container and member name. The closure transaction now requires the same ordered name and byte-count inventory across profiles. It still permits a member to become extracted at its original declared size, with the existing digest and history checks. The authored regression proves deferral and extraction size drift are refused before any ledger change.

## ESC-054 — Container profile history could drop a distinct profile

IDX-004 and V-HIST-01. At 8702829 two adapter/version pairs containing `@` could produce the same archive key. The second archive silently lost its member record and later reactivation could accept conflicting evidence. Transitions now archive by exact adapter/version tuple, retain existing legacy rows, and give new delimiter-bearing tuples unambiguous keys. The authored regression verifies both histories survive, conflicting reactivation is refused, and replay keeps an existing legacy row without duplicating it.

## ESC-055 — Historical profile readback omitted archived members

IDX-004 and V-HIST-01. At d860367, querying an exact profile after a transition returned an empty result even though its member observations remained in the archive. The read-only ledger query now returns the archived observations with their stored reuse and reacquisition fields. A reactivated profile returns its current rows once per member. The ordering and row limit apply across both sources. On the [reviewed KB5043080 ledger](evidence/historical-b1-ledger-entrypoint-2026-12-08.json), the query returned seven archived v1 and seven active v2 rows with matching inventory and dispositions. The ledger hash remained unchanged. This proves scoped readback of existing observations.

## ESC-056 — B1 admission decoded malformed reviewed JSON with replacement characters

IDX-004 and REP-001. At b46855c, the Catalog association and reconstruction commands could parse malformed UTF-8 in digest-matching metadata. Both commands now use the same strict JSON decoder as assembly-manifest admission and refuse malformed bytes before opening the ledger. The authored regression covers each entry point. The [reviewed reconstruction inputs](evidence/historical-b1-reconstruction-ledger-2026-12-11.json) reproduced the same UpdateAgent pair and byte-stable replay on a disposable metadata ledger. No reconstruction worker or source package participated in the check.

## ESC-057 — Exact dependency readback missed a changed target or rejected a valid source alias

IDX-004 and V-HIST-01. At 3bc84ad, exact dependency readback could return a recorded edge after its target package record changed. It could also refuse an exact source ID when the same raw and evidence digests appeared under another package ID. The lookup now binds the source ID and digests directly and verifies the attached target in the same snapshot. Unresolved edges can still lack an admitted target. The four [retained prerequisite receipts](evidence/historical-b1-checkpoint-integrated-ssu-2026-12-10.json) matched on readback, and the ledger digest stayed unchanged.

## ESC-058 — Catalog replay accepted alternate locator and digest spellings

IDX-003, IDX-004 and V-HIST-01. At 212832d, the Catalog declaration projector could normalize a declared URL or accept noncanonical Base64 padding bits in its declared digests. It now requires an unchanged locator and canonical digest encodings. Catalog association admission uses the same SHA-256 encoding check before comparing decoded identities. Authored cases cover alternate locator and digest spellings. The reviewed KB5041585 and KB5045520 ARM64 projections kept their canonical digests under offline replay. [Retained KB5041585 declaration](evidence/historical-h3-kb5041585-declaration-2026-12-12.json) · [Retained ARM64 declaration](evidence/historical-h3-held-out-metadata-outcomes-2026-12-12.json)

## ESC-059 — Staging could report reuse with an unresolved partial file

IDX-004 and V-HIST-01. At 3c53359, a valid committed file could yield a successful reuse receipt while the custody directory still held an unresolved staging file. The offline stage command now refuses under the existing workspace lock and preserves both files. An authored fixture verifies refusal and ordinary verified reuse after the fixture's own staging marker is removed. Legacy custody and attempt accounting remain separate.

## ESC-060 — Assembly-manifest readback could accept conflicting member identities

IDX-004 and V-HIST-01. At 76fc08b, the read-only membership check could return an exact committed projection despite conflicting stored bytes for the same package member. That check also guards assembly staging cleanup. The exact lookup now checks for conflicting member digests and sizes in the same SQLite statement and refuses the record. An authored ledger regression verifies that the supported readback emits no successful receipt, the ledger bytes remain unchanged, and the same member name in another package remains readable. No source payload or custody operation was needed.

## ESC-061 — Offline streaming verification accepted Windows device-namespace paths

IDX-004, SEC-005 and V-HIST-01. At b658198, the shared streaming verifier opened a local authored file through a Windows device-namespace spelling. Direct UNC forms could also reach filesystem lookup before the digest checks. The verifier now requires a drive-qualified resolution on Windows and refuses explicit UNC and device syntax before filesystem access. The local regression checks device-namespace spellings with both slash styles and preserves ordinary drive-path verification. The path check supports the existing offline custody boundary. Host isolation and local drive qualification still govern the input environment.

## ESC-062 — A bounded CAB directory read could misclassify an unobserved member name

IDX-004 and V-HIST-01. At 2b24345, a valid CAB member name whose terminator fell outside the directory prefix returned an integrity failure. The directory and selected-member readers now report the existing resource-limit outcome when the allowed name search extends beyond the prefix. An unterminated name whose entire allowed search is present still fails integrity. The authored regression checks whole-CAB acceptance, both bounded outcomes, and refusal before data-block reads.

## ESC-063 — Benchmark replay read input digests before checking their count

IDX-004 and V-HIST-01. At 69a4125, the replay verifier could traverse a list larger than the validated benchmark report's input set before rejecting it. It now checks replay cardinality first and validates only the positions covered by the report. The regression verifies that a count mismatch returns INVALID_INPUT before any replay digest is read.

## ESC-064 — Durable container closure admission accepted unpinned receipt bytes

IDX-004 and V-HIST-01. At ec8062e, the closure entry point could commit agreeing closure and adapter receipts without checking their reviewed file identities. Durable admission now requires both expected raw SHA-256 values and verifies them from the bounded reads before opening SQLite. The read-only comparison tool still supports unpinned schema and consistency checks. The authored regression verifies refusal for a missing pin pair or either wrong digest and checks that the ledger bytes stay identical.

## ESC-065 — Servicing-stack prerequisite commands trusted unpinned manifests

IDX-004 and V-HIST-01. At 15e8589, servicing-stack prerequisite admission and readback could use manifest files without checking their reviewed document digests. The CLI now requires both expected SHA-256 values and verifies the raw bounded manifest bytes before retained package or SQLite access. The authored regression checks exact readback, missing or incorrect pins, and unchanged ledger bytes after refusal.

## ESC-066 — Reviewed historical metadata could open a Windows device path

IDX-004, SEC-005 and V-HIST-01. At ccf17b8, the bounded historical manifest reader accepted a local file through a Windows device-namespace alias. Manifest, container receipt and retained evidence reads now share the existing offline path check used by streaming package verification. The check rejects explicit device and network forms before filesystem lookup. The authored regression uses a local alias and verifies ordinary drive-path reads. Drive qualification alone does not establish host isolation or whether a drive is backed by local storage. The six reviewed KB5043080 and KB5048667 manifest and receipt files remained readable by their ordinary paths and matched their prior hashes. No ledger or package was opened.

## ESC-067 — Historical SQLite opens could bypass the direct Windows path-form check

IDX-004, SEC-005 and V-HIST-01. At 85a016d, the offline historical ledger opened a local database through a Windows device-namespace alias. The constructor now applies the shared offline path-form check before its first filesystem probe. Read-only, writable and journal-recovery opens share that entry point. The test uses a local authored database and confirms an ordinary drive path still opens with identical bytes. The check does not qualify mapped drives, reparse points or the host as an isolation boundary. Read-only opens of the exact retained KB5043080 and KB5048667 checkpoint databases each returned thirteen observations with unchanged digests and no sidecars.

## ESC-068 — Reconstruction and Catalog intake skipped the shared path check

IDX-004, SEC-005 and V-HIST-01. At aef2714, a Windows device-namespace path reached filesystem lookup in the reconstruction admission command. Both reconstruction inputs now use the shared offline file reader with their reviewed SHA-256 pins and existing 128 KiB limit. Catalog association intake applies the same path check to its reviewed inputs and ledger before directory reconciliation. The regression uses absent paths and verifies refusal before lookup or ledger creation. A disposable copy of the exact reviewed schema-6 reconstruction ledger migrated to schema 8 and returned the same admitted pair. A wrong manifest digest preserved the copy's bytes, and both source receipts and the original ledger kept their reviewed digests. The proof covers the existing reconstruction pair and receipt intake. [Reviewed pair](evidence/historical-b1-reconstruction-ledger-2026-12-11.json)

## ESC-069 — Catalog preflight created directories for absent inputs

IDX-004, REP-001 and V-HIST-01. At 7858de7, a missing reviewed receipt caused Catalog association intake to create its parent directory before returning an error. The intake now resolves existing directories without creating them and retains the existing link and identity checks. The authored regression covers absent parents for the association receipt, both declaration manifests and the ledger. On a disposable copy of the reviewed Server ledger, an absent input parent left the filesystem and ledger unchanged. The exact retained manifests then reproduced the previously admitted schema-8 ledger digest, association and portable snapshot. The readback and original inputs kept their digests. [Reviewed Server association](evidence/historical-h3-server-catalog-association-2026-12-11.json)

## ESC-070 — Servicing-stack intake and inspection created missing retained input directories

IDX-004, SEC-005 and V-HIST-01. At 4ad49ae, servicing-stack layout inspection created a missing retained-member directory before reporting that the CAB was unavailable. Admission and inspection now apply the shared offline path check and require an existing safe directory before reading package bytes. The regression covers both modes and checks direct Windows namespace refusal. On the exact retained KB5048667 and KB5049685 reviewed manifests and ledger, a missing retained root stayed absent and admitted metadata readback matched the prior receipt byte for byte. The original metadata remained unchanged. [Reviewed servicing-stack replay](evidence/historical-b1-ssu-pinned-descendant-readback-2026-12-14.json)

## ESC-071 — Rejected closure profile arguments could still migrate the ledger

IDX-004 and V-HIST-01. At 25d2bc4, a closure admission with exact reviewed receipts and an overlong profile version migrated a schema-3 ledger to schema 8 before rejecting the profile. The command now checks the same profile identity bounds as ledger admission and readback before opening SQLite. The authored schema-7 regression verifies byte preservation after refusal. On disposable copies of the exact retained KB5043080 and KB5048667 schema-3 ledgers, refusal preserved schema and bytes. A valid admission and replay then reproduced both reviewed schema-8 ledger digests and the exact seven-member readback results. The original evidence remained unchanged. [Reviewed closure replay](evidence/historical-b1-reviewed-closure-replay-2026-12-14.json)

## ESC-072 — Inventory normalization reordered hosted release rows

DAT-004 and V-OPS-01. Scheduled attempt 1 at `19bd0f5` reserved its UTC day, then the worker rejected rows with `INTEGRITY_FAILURE`. The broad inventory normalized rows by JSON order after the release parser selected its newest 16. The hosted projection now restores release order before hashing, using the same comparator as selection and receipt validation. The offline regression covers date, numeric build and KB ordering, equivalent source row orders, and rejection of a rehashed out-of-order receipt. Finalization recorded failure with no successful check. [Failed scheduled run](https://github.com/rcreecy/winbin-mcp/actions/runs/49447910196)

## ESC-073 — Hosted release policy preflight hid the HTTP refusal status

DAT-004 / V-OPS-01. The December 18 scheduled worker in run 50303139531 refused at preflight with a generic SNAPSHOT_UNAVAILABLE. Its finalizer preserved the last successful checkpoint in failed generation 8. The policy reader returned null for all non-200 responses, so the historical response status cannot be recovered. Refuse non-200 with the existing error code and only a bounded numeric HTTP status or null; do not emit a response body, authorize an input, retry, or widen the source scope. Authored regression checks 403, 429, 503 and absent status. [Scheduled failure](https://github.com/rcreecy/winbin-mcp/actions/runs/50303139531)

## ESC-074 — Fully written pending custody report prevented unrelated later work

DAT-004 / V-OPS-01. At 8072210, the same-root disposable fixture reproduced global refusal when the completed report existed at the pending path. Under the preexisting workspace lock and unchanged current policy, validate and commit a complete successor report before reconciling individual artifacts. Preserve the prior successful-check timestamp and original disposition receipts, and refuse incomplete, stale or policy-mismatched reports. The fixture checks that a subsequent eligible authored object advances while an unrelated exception remains visible. This does not authorize native task registration or legacy disposition.

## ESC-075 — Historical comparison input errors differed between interfaces

API-001 / V-API-01. On the pre-fix baseline, a missing branch emitted CLI INVALID_INPUT but the MCP SDK rejected the call before the application's structured error. Empty or oversized fields also reached the core's corpus-availability check. Reuse the existing strict query schema in the core before corpus lookup and route historical comparison inputs through the same shared validation pattern as other tools. The official stdio regression compares the bounded error with CLI; core regressions refuse invalid lengths. Valid query scope and portable manifest identities are preserved.

## ESC-076 — Near-limit tool response diverged between CLI and MCP

API-001 / V-API-01. An authored 65,308-byte structured response was accepted by Core/CLI but rejected by the MCP 65,000-byte guard. Core now checks the complete success or error envelope against that same existing budget, with the MCP transport guard preserved. The official stdio fixture reproduces the previous difference and verifies a compact matching RESOURCE_LIMIT result. No query scope, candidate identity, transport setting or operational authority changes.

## ESC-077 — Optional historical ledger startup refusal disabled the local index

API-001 / V-API-01. A malformed authored historical.sqlite made the entire CLI refuse even get_index_status. Core now initializes the independently validated local index before checking optional historical state, retains the historical refusal for historical-only tools and never admits the failed ledger. Official stdio and CLI fixtures confirm independent local status, typed schema refusal, linked-file integrity refusal and unchanged input bytes. Missing historical evidence remains unsupported.

## ESC-078 — Malformed CLI invocation initialized local state

API-001 / V-API-01. On 8ed6d89, the authored CLI error fixture reproduced index.sqlite creation for malformed JSON. Check invocation syntax, including seed/citation arity, before calling openCore. Preserve the existing typed error and leave semantic tool validation in the shared core. The existing regression now checks every malformed invocation leaves its disposable root empty.

## ESC-079 — Hosted DNS selection discarded available public answers

DAT-004 / SEC-001 / V-OPS-01. The December 21 scheduled preflight refused a nonpublic result before claiming the slot. The actual answer set is unknown. At `cf2441a`, an authored mixed DNS answer set reproduced the same failure despite an available public IPv4. Request all IPv4 answers in one lookup, select and pin only a public answer, and retain the existing HTTPS/deadline/response controls. The regression verifies one lookup and one pinned request for a mixed answer set and zero requests for all-nonpublic answers. The December 21 scheduled opportunity elapsed without a durable reservation. No retry occurred, and no unused request authority carried forward. [PR #329](https://github.com/rcreecy/winbin-mcp/pull/329) supplied the correction at `9e132304241bfd4fd3fc130e0d3da441b8d5f8ae`. [Scheduled run 51083416017](https://github.com/rcreecy/winbin-mcp/actions/runs/51083416017) on December 22 succeeded in all three release phases, advancing generation 12 through its claim to checked generation 14 with the same semantic snapshot and newer check timestamp. [Redacted evidence](evidence/m3-scheduled-release-recovery-2026-12-22.json) independently corroborates hosted recovery. The mixed-answer fixture does not establish the actual failed runner's DNS answers. Administrative disposition remains pending with the responsible roles; V-OPS-01 remains open.
