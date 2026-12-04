# Historical dataset construction: review package

Date: 2026-12-03. **All architectural changes and H stages below are proposals. No H stage is complete.** This directory does not amend accepted requirements, ADRs or M0–M6 gates. Planning authorizes no acquisition campaign, source push, scheduling, signing, release, setting change or runner registration.

## Executive recommendation

Construct broad Microsoft-origin release/package inventory first, then enrich selected identities in dependency-topological batches. Begin research workflows on one contemporary Windows 11 x64 branch and a verified pre/post patch pair. Reuse shared baseline/checkpoint components where demonstrated; keep current updates moving through a small reserved lane. Expand earlier Windows 11, Windows 10, Server and additional architectures only through measured gates. Component priority sequences eventual coverage; it does not redefine coverage silently.

Use the OptiPlex as a manually invoked standalone worker. Its directly observed i7-10700, 8 cores/16 threads and 128 GiB RAM can support bounded parallel work, but current throughput is unknown. About 66 GiB RAM is available; current C: free capacity is only about 10 GiB and short CPU samples show 55–67% use. Start with one extraction/reconstruction operation and bounded PE parsing, a durable local SQLite ledger and file-backed processing. Use RAM for bounded parsing/staging/cache only after measurement. K: has about 143 GiB free and is a candidate workspace; no volume was selected or altered.

Keep GitHub Actions for software CI, bounded incremental ingestion, independent metadata validation, deterministic changed-shard builds and separately approved attestation/publication. No self-hosted runner is justified. Current manual-only workflows and all M4 rights/provenance/publication gates remain intact.

High confidence: measured host inventory and identified source-code limits. Medium confidence: standalone local processing fits existing accepted direction. Low confidence: throughput/yield assumptions. No credible total-history byte/time/count forecast exists yet. The illustrative central model per 1,000 assumed 1 GiB packages gives roughly 1,263 GiB transfer, 263 CPU-hours, 66 hours ideal overlap versus 174 hours sequential comparison, and 18 GiB transient storage plus cache/ledger/reserve. These are **sensitivity examples, not predictions or completion bounds**. Package count, format mix and decoder feasibility must be measured before a historical forecast.

## Deliverable map

| Document | Review scope |
|---|---|
| [ARCHITECTURE](ARCHITECTURE.md) | Current implementation audit, Stage A/B field matrix, dependency graph, worker/reducer contract, storage lifecycle, durable ledger, hybrid processing, all eight requested Mermaid diagrams |
| [Proposed intelligence amendment](ARCHITECTURE.md#proposed-intelligence-amendment-one-requirement-and-one-adr-candidate) | One draft requirement/ADR candidate, ten-capability traceability, capture/defer inventory, production schema delta, reuse/context and coherent independent domains |
| [SOURCES](SOURCES.md) | Microsoft-origin inventory hierarchy and methodology, servicing generations/types, checkpoints, media/availability gaps, GitHub documentation/terms, primary source links |
| [RESOURCES-BENCHMARKS](RESOURCES-BENCHMARKS.md) | Direct host assessment, configurable resource profiles, memory/I/O choices, measurement protocol, bounded B0/B1/B2 dispatch proposals |
| [FEASIBILITY](FEASIBILITY.md) | Transparent cost equations, three illustrative scenarios, sensitivity, unknown totals and incremental hosted budget |
| [Host evidence](host-assessment.json), [collector](tools/Measure-Host.ps1) | Sanitized, reproducible read-only resource discovery; no private network addresses/identifiers |
| [Runtime evidence](runtime-assessment.json), [probe](tools/Measure-Runtime.ps1) | Supplemental exact runtime versions and transient in-memory SQLite capability check |
| [Model output](estimate-scenarios.json), [calculator](tools/estimate.mjs) | Reproducible arithmetic without network or production infrastructure |

## Handoff to the main M4 session — ready on 2026-12-04

**Decision: this historical side session is complete enough to hand back now.** The planning deliverables, intelligence compatibility amendment, workstation assessment, benchmark proposals and two authorized metadata captures are reviewable and checkpointed. Broader H0 remains partial; H1–H7 and V-HIST-01 are not passed. Finishing file-list discovery or reconstructing history is **not a prerequisite** to advancing the existing bounded one-observation M4 distribution slice. Do not extend this side track merely to improve its record count.

| Handoff item | Evidence and boundary |
|---|---|
| Planning and future compatibility | This index, ARCHITECTURE/SOURCES/RESOURCES-BENCHMARKS/FEASIBILITY; proposed IDX-004, unnumbered ADR candidate and V-HIST-01 remain proposals, not accepted normative edits. |
| Independent Microsoft metadata | [First pilot](../evidence/h0-metadata-pilot.json), [follow-up](../evidence/h0-metadata-followup.json), [dispatch limits/results](H0-DISPATCH.md). Ten completed GETs total, no payloads; three release assertions/44 combined Catalog identities, not packages/artifacts. |
| Validation | Existing full local check388/388, zero failures/skips; final independent parser16/16; two clean8759c6e offline replays and independent hash/reconciliation checks. No remote388-test result. |
| Code isolation | Side-track source changes from689576f through0f1a9ae are limited to historical inventory/source/HTML modules, their capture/reconciliation scripts and tests. Core/CLI/MCP, M4 modules/workflows, dependencies and accepted normative requirements/contracts/roadmap/gates are unchanged. Private HTML/inventories remain ignored. |
| Historical work deferred | Package file identities/digests/availability, normalized dependency paths, reconstruction, representative payload benchmarks, resource-aware production ledger and downstream intelligence. No new live request is needed for this handoff. |
| Repository state | Work is already on local `main` in the shared workspace; review the local history, do not blindly cherry-pick it into the same checkout. Latest evidence checkpoint before this handoff is0f1a9ae; parser proof source8759c6e; follow-up capture source65886d3. This side session performed no source push. |

### Immediate M4 implementation slice

Implement and test a **trusted publisher-side native read adapter for `PublicationPreflightSource`**, whose existing interface is in `src/publication-preflight.ts`. Supply only fixed-repository reads: repository identity, immutable-release policy, draft by selected release ID, direct `data-1` tag and bounded reads of the seven selected candidate assets. Reuse existing transport/security policies where applicable. Keep authenticated publisher configuration separate from credential-free consumer reads; do not widen the public CLI/MCP or Git-control route allowlist merely to reuse a wrapper.

This is an inspected implementation gap: `release-http.ts` implements credential-free bounded client reads; `publication-control-transport.ts` implements Git-control requests and rejects release routes; the readiness script makes two developer `gh` policy observations. None supplies the complete trusted native publisher preflight interface. Do not redo the already implemented v2 client admission, persistent licensing context or developer synchronization bridge.

Acceptance for this next slice: a reviewable adapter exercised through existing preflight with synthetic/project-authored fixtures; fixed repository/tag/ID and selected-asset binding; bounds enforced before and during transfer; correct credential isolation and redirect handling; sanitized typed errors; no default mutation, signing, store activation or workflow dispatch. Add task-relevant regressions for wrong IDs/policy, altered bytes, expired review, redirect/oversize/deadline and credential leakage risks, reusing existing tests rather than mirroring them. Run focused checks then `npm run check`. Stop at the validated local slice; obtain a concrete bounded authorization before any new live proof.

After that slice, reconcile reviewed staging ownership/coordination with the existing final-publication journal before implementing draft creation/uploads/final mutation. The journal currently starts from already staged release/asset IDs; read preflight and arming do not provide atomic release authority. Hosted serialization/CAS/fencing and uncertain outcomes remain unresolved, not waived by the initialized control root.

### Gates the receiving session must preserve

- Keep the existing one-observation/12-field M4 profile. Do not import H0's private44 declarations, new domains or proposed larger shard limits into the current release. Historical-domain/version changes need their own compatibility/rights review later.
- Preserve DAT-001–003, LIC-001, SEC-001–002, SYN-001–003 and V-DAT-01/V-SYN-01/02/V-LIC-01/V-SEC-01. Rights/source-field approval, genuine v2 signing and actual immutable published clean-client acceptance remain unresolved. The independent-work statement is already recorded; do not ask the maintainer to repeat it or mistake it for final field approval.
- Native control transport is GET-only by default. The last proven empty idle/control0/data0 root is initialization evidence, not a fresh observation or publication claim. Preserve state; no reinitialization/reset, armed takeover or automatic uncertain-write retry.
- Both H0 dispatch authorizations and the one-off control bootstrap are consumed. No staging/tag/upload/control claim, signing, release, schedule, settings change, payload benchmark, bulk backfill or source push is authorized by this handoff. Review any source-push permission in the main session's own context.
- Preflight, arming and fixture approvals are not publication permission. Fresh actual rights/API/tag/asset checks, separately authorized real signing/publication and clean-client validation remain mandatory. Core/MCP remote synchronization stays disabled.

### Copyable resumption prompt

> Resume M4 in the existing shared checkout. Read AGENTS.md and current STATE, then this PLAN handoff and M4-PUBLICATION-PREFLIGHT/CONTROL/CLAIMS. Historical planning and the two bounded H0 probes are complete enough for handoff; H0 itself remains partial and is not a blocker for the existing one-observation M4 slice. Implement/test the smallest trusted native PublicationPreflightSource read adapter, preserving fixed repository/tag/asset scope, credentials, bounds, rights/provenance and unchanged consumer behavior. Use local fixtures first; do not repeat H0, initialize control, stage, sign, publish, change settings or run live proofs without their own authorization. After validation, continue toward reviewed staging/final-publication coordination and report the next genuine gate. Do not expand the current M4 schema to the future intelligence plan.

Handoff verification on2026-12-04 reused still-current388-test evidence: `git diff --exit-code 8759c6e..HEAD -- src scripts test package.json package-lock.json tsconfig.json .github` found no code/test/config change before handoff edits. Planning validator passed. Independent read-only audit agreed the historical side track is sufficient and verified the missing publisher source seam and preserved M4 gates; it made no network request or product edit. No full test rerun or fresh remote-state check is claimed for this documentation-only handoff. This is a stop point for the historical side session, not completion of M4 or H0.

## Existing decisions and required changes (historical proposals)

Preserve IDX-001–003, IDN-001–003, ACQ-001–003, SEC-001–002, DAT-001–003, SYN-001–003, COV-001, REP-001, VER-001 and LIC-001. API-001–002 and SYM-001 remain applicable when their capabilities are exercised. In particular, no acquired execution, arbitrary MCP URL/path/SQL/shell interface, proprietary redistribution, guessed raw hashes, filename-based merges or automatic approval of local evidence.

Reusable now: independent core/CLI/MCP boundary, strict identity/conflict semantics, typed errors, bounded small CAB/PE parser and negative fixtures, provider restrictions, digest verification, atomic CAS/receipts, deterministic canonical metadata and existing CI. Reuse M3 claim-before-cost and exact-predecessor reduction principles. Reuse M4 trust/rights checks as gates, without calling incomplete publisher preparation production publication.

Generalize through new versioned profiles: discovery records before payload hashes are known; package identities beyond one KB; multi-package source registry; per-field evidence; scalable SQL ingest/search; manifest/CAT capability detection; format-specific reconstruction; durable claims/dependencies; resource reservations; portable result admission; multi-observation shards and bounded clients. The existing 1,000-observation cap is present. Current full-table scans and one-observation shard/review shapes prevent scale even if that cap were increased. Preserve old profiles and signed bytes; never just raise constants.

Required decisions, to draft as ADR candidates after evidence rather than marking accepted here:

| Candidate decision | Existing authority / reconciliation | Smallest resolving experiment |
|---|---|---|
| Two-stage discovery and enrichment, explicit assurance levels | ADR-004/015/018; IDN-001–003, COV-001 | Same bounded package: manifest-only fields vs complete PE identity, cost and unresolved counts |
| Standalone supervisor with local SQLite construction ledger | ADR-005/006/007/016 already permit direction; specify ownership and durability | One package crash/replay plus duplicate concurrent claim and cleanup interruption |
| Portable worker result and trusted reducer provenance | ADR-014, DAT-003; current signing cannot silently imply local extraction authenticity | Synthetic malicious/contradictory result admission, then independently rerun one real package |
| New large-package transfer/native format profile | SEC-001, ADR-006; no expansion of caller-controlled download surface | One exact medium package under separate byte/time/process limits |
| Immutable dependency CAS with leases and retention scoring | ADR-004/009/016; consumer CAS stays unchanged | Shared baseline used twice, wrong-digest rejection and active-lease eviction refusal |
| New SQL index and multi-shard compatibility profile | ADR-005/010/011/012; accepted partition family remains | Synthetic million-observation query/ingest and deterministic shard tests; old clients reject unsupported profiles |
| Evidence-weighted historical sequence/current lane | ROADMAP/ADR-018; no scope promise for legacy/Insider | One contemporary patch-pair workflow and one historical dependency closure |

No normative conflict was intentionally resolved by weakening a gate. If a future schema/provenance proposal conflicts with accepted documents, reconcile it explicitly with maintainer approval before implementation. Roadmap additions below supplement M3/M5; they do not bypass M4 or change M6 release approval.

## Proposed H track within M0–M6

H is a proposed feasibility/expansion subtrack under ADR-018, not a replacement milestone system. H0–H3 establish a dedicated historical feasibility gate before H4–H6 engine/backfill work. M1's bounded subset pass does not constitute that representative feasibility. M3 broader maintenance stays partial; M4 remains independently incomplete. Research-local H5 does not imply publicly distributed H5.

Every stage requires a pinned revision, commands, actual outcomes, resource high-water marks, source/tool evidence and an independent review where useful. Limits below reference resource profiles and benchmark envelopes; no profile activates by documenting it.

### H0 — authoritative inventory pilot

- Objective/capabilities: normalized product/branch/architecture/build/update/package records, source evidence versions, prerequisites, availability and uncertainty. Start one contemporary x64 branch plus a checkpoint/historical comparison branch.
- Dependencies: current contracts, primary-source parser/access proof. No package bytes required.
- Acceptance/evidence: enumerate a fixed date range and every visible page within its cap; independently reconcile release and Catalog rows; record duplicate/revision/architecture cases and missing links. Report observed lower bounds and unknown denominator. A parser fallback must not become an empty inventory.
- Limits/security: first pilot ceiling40 public metadata GETs/10MiB/15minutes, serial/no authentication or payload downloads; honor Retry-After. The fixed six-GET subset has now executed; [results](H0-DISPATCH.md#first-dispatch-outcome--2026-12-04-utc) establish partial update-page evidence, not complete H0. No automatic continuation into the unused ceiling. Stop on cap, layout/access/terms ambiguity or inconsistent grain.
- Deliverables: validated inventory JSON/schema, evidence register, query/page completeness audit and exact proposed benchmark file list. Failure: cannot distinguish update/package/file identities. Stop after pilot reconciliation; no automatically expanding crawl.

### H1 — generalized package slice

- Objective/capabilities: declarative package descriptor, large-transfer budget, safe format classification, Stage A fields and complete-payload PE identity where supported; portable request/result.
- Dependencies: H0 package evidence; reuse current small parser as control.
- Acceptance/evidence: synthetic boundary/security tests and one newly authorized real package, idempotent result replay, missing/unsupported fields explicit, exact digest semantics. Compare declared/observed/verified evidence. No reconstruction claim yet.
- Limits/security: B0 then B1 serial envelopes; no caller-selected source or executable. Privacy allowlist and isolation enforcement must pass before real parsing.
- Deliverables: versioned schemas, one complete end-to-end result, metrics and source evidence. Fail/stop: unsafe spill, unsupported required format, budget violation or mismatch; retain typed outcome and stop at declared slice.

### H2 — servicing dependency proof

- Objective/capabilities: exact baseline/checkpoint/component graph, supported forward/reverse operations, missing-input outcomes, cache leases.
- Dependencies: H0/H1; documented and obtainable input closure.
- Acceptance/evidence: one genuine checkpoint descendant plus one distinct older delta generation if obtainable; independently expected output identity, missing/wrong baseline rejection, tool-version trace and repeated shared-input reuse. A successful decoder exit alone fails acceptance.
- Limits/security: explicit B2 identities/closure, no host servicing or acquired execution; all transforms isolated. If independent expected identity is absent, label observed reconstruction with limited assurance; do not count it as verified reconstruction.
- Deliverables: graph fixture, reconstruction capability matrix and raw-vs-transformed hash evidence. Fail/stop: incomplete closure, cycle, unsupported transform or digest conflict. No guessed fallback to RTM or arbitrary newest binary.

### H3 — representative feasibility benchmark gate

- Objective/capabilities: measured serial/concurrent phase/resource/yield costs and fit to disk/network constraints.
- Dependencies: H1; H2 for reconstruction strata. Can screen complete packages earlier, but cannot pass representative gate while required strata are unresolved.
- Acceptance/evidence: sample roles from RESOURCES-BENCHMARKS, controlled 1/2/4/8 trials where admitted, aggregate process metrics, peak workspace, cold/warm distinction, interruption/retry proof and a recorded saturation choice. Weight forecasts only with H0 inventory.
- Limits/security: B0/B1/B2 separate opt-ins, aggregate download/runtime ceilings; no expanded benchmark merely to fill missing strata.
- Deliverables: benchmark receipts, model parameter revisions, feasibility decision and explicit unsupported populations. Fail/stop: serial job cannot fit, correctness changes with concurrency, isolation/accounting incomplete or any ceiling exceeded. Stop after bounded report and review; not automatic backfill.

- Proposed intelligence extension: the single [V-HIST-01 gate](RESOURCES-BENCHMARKS.md#proposed-v-hist-01-integrated-intelligence-preservation-gate) adds relationship correctness, extraction reuse, marginal capture/storage costs, interruption recovery, domain versions and bounded query evidence to these same samples. It must select a capture profile before broad backfill; no parallel benchmark campaign or downstream query implementation.

### H4 — resource-aware local engine

- Objective/capabilities: single supervisor, one durable writer, bounded queues/reservations, finite windows, dependency cache, deterministic reconciliation and cleanup.
- Dependencies: H0–H3 feasibility, approved relevant ADR/schema changes.
- Acceptance/evidence: crash at each lifecycle boundary; wrong-owner completion rejected; durable completed work never repeated; no eviction of active or only recoverable prerequisites; measured pressure causes pause/resume without exceeding limits. Synthetic million-row query/index proof and old-profile compatibility.
- Limits/security: conservative selected profile; no service installation, inbound listener, credential-bearing parser or public Actions runner. Default CLI invocation stays explicit.
- Deliverables: local engine slice and operations/recovery guide. Fail/stop: uncertain ownership/commit, unbounded WAL/queue/cache, uncontrolled native writes. Stop before ingesting any package outside the approved batch.

### H5 — first complete research workflow

- Objective/capabilities: a useful contemporary Windows 11 x64 dataset, followed by a historical demonstration. Initially prioritize `ntdll.dll`, `ntoskrnl.exe`, `kernelbase.dll`, `kernel32.dll`, `advapi32.dll`, `sechost.dll`, `wevtapi.dll`, `tdh.dll`, `amsi.dll`, `ci.dll`, `fltmgr.sys`, `tcpip.sys`.
- Dependencies: H4 and sufficient real identities. Public distribution additionally requires actual M4 completion and source/field rights, not just H gates.
- Acceptance/evidence: (1) resolve one current target by SHA-256 and reacquire exact bytes; (2) locate and acquire exact pre/post versions of one target; (3) associate both with servicing evidence while disclosing installed-state limitations; (4) compare identities across selected builds; (5) export/reopen a portable evidence manifest; (6) show a deliberately uncovered query as a scoped gap. Include researcher reproduction commands on a clean client/local test environment.
- Limits/security: one selected branch and fixed patch pair first; acquisition uses existing supported providers and raw verification. Target absence is a gap, not substitution permission.
- Deliverables: reproducible research exercise, coverage ledger, acquisition evidence and user-facing limitations. Fail/stop: locator-only identity, unavailable exact bytes, false build mapping or incomplete evidence. Stop after workflow review before broader scope.

### H6 — controlled historical expansion

- Objective/capabilities: earlier Windows 11, then Windows 10, Server, ARM64/x86 where supported, using dependency-local batches and broad Stage A inventory.
- Dependencies: H3/H5, renewed per-batch authorization and calibrated model. No unrestricted historical backfill inferred.
- Acceptance/evidence: each cohort has source inventory, dependency closure, cost budget, coverage/failure report and reproducible artifact workflow. Track cumulative transfer separately from peak storage; verified identities separately from observations/provisional rows.
- Limits/security: fixed package/date/byte/window limits, upstream rate controls, retained dependency budget and current-work reservation. Proposed 80% historical/20% current admitted CPU-time budget, work-conserving when the current queue is empty; both share the same aggregate caps. Tune after measured cycles.
- Deliverables: incremental research-useful cohort snapshots and cost model updates. Fail/stop: source disappearance, growing unsupported population, forecast cost beyond envelope, rights/provenance regression or persistent resource pressure. Stop between cohorts for acceptance, never automatically widen scope.

### H7 — sustainable current maintenance

- Objective/capabilities: authorized bounded discovery/ingestion, changed-shard reduction, attestation/publication and gap handling while local history continues.
- Dependencies: broader M3 proof, H1/H4 contract parity, actual M4 publication/clean-client gates for distributed outputs, maintainer schedule approval.
- Acceptance/evidence: two distinct update cycles with measured runner budgets and idempotent reruns; fresh machine restores accepted results; missed schedule/source outage is observable; current freshness and unresolved prerequisites reported. CI/shard build attestation must describe actual operations and local-origin assurance.
- Limits/security: begin manual, one-package hosted envelope in FEASIBILITY; no free-runner entitlement assumption, paid fallback or workstation runner. Stop on terms/budget uncertainty rather than evading limits.
- Deliverables: finite operations budget, runbook, actual current-coverage workflow and separately reviewed schedule proposal. Fail/stop: cannot meet measured budget/freshness, remote provenance or source/field review incomplete. Local results remain unpublished when publication gates fail.

## Research usefulness and sequencing comparison

Coverage-first Stage A gives early inventory/gap value, not exact acquisition. A contemporary x64 H5 patch pair likely offers greater immediate utility than indiscriminate chronology because it tests exact identities, pre/post acquisition and provenance with a small dependency closure. This is a research-value hypothesis, not a measured user study. H3/H5 should record time and bytes to the first successful workflow.

Oldest-first can reuse early baselines but stalls on missing media and delays current utility. Newest-first yields timely targets but cannot generally recover arbitrary older files. Dependency-topological enrichment minimizes invalid attempts; clustering by product/architecture/checkpoint improves reuse and limits workspace switching. Component prioritization reduces parsing/reconstruction scope where formats permit, but may not reduce transfer. Keep broad Stage A denominators and a current lane so narrow target work never appears complete. ARCHITECTURE compares these alternatives; choose scheduling from measured cost and workflow yield, not infrastructure preference.

## Security, licensing and operational risk register

| Risk | Mandatory/proposed mitigation | Residual uncertainty / stop condition |
|---|---|---|
| Parser exploit, malformed package | Reviewed fixed tools, restricted token/ACL or proven stronger boundary, no parser network/credentials, process-family quotas | Job Objects alone do not isolate security. Stop real input if isolation cannot be enforced. |
| Download/expansion/network exhaustion | Per-object and aggregate streaming limits, reserved expansion/WAL space, finite retries, rate limits, backpressure | Unknown native spill and larger-than-sample packages; refuse rather than raise limits. |
| Desktop compromise / untrusted PR | Standalone reviewed pinned worker, no inbound service or self-hosted public runner | Host admin/publisher compromise cannot be defeated by digests; keep secrets outside worker access. |
| Cache poisoning/substitution | Raw digests, expected checks, immutable objects, receipts, leases, root/reparse checks on use/deletion | Missing expected identity prevents stronger assurance; never promote by filename or locator. |
| Incorrect reconstruction | Exact dependency graph, tool version, source/target checks and independent output evidence | Modern formats/checkpoint/hotpatch paths unresolved; report unsupported. |
| False historical/build association | Separate package declarations, member observations and installed-image evidence | Release/build inheritance and enablement relationships require explicit evidence; no blanket installed-state claim. |
| Crash and cleanup races | Exact claim tokens, atomic result/outcome commit, owned staging, cleanup tasks, replay and consistent backups | Uncertain owner or missing unique dependency blocks work; no blind lock deletion or auto-reset. |
| Local result laundering into trusted publication | Independent reducer, explicit local assurance, sampled/full replay labels, attestation binds actual builder inputs | Schema validity cannot prove Microsoft origin. No automatic field assurance upgrade. |
| Metadata rights and upstream terms | Existing LIC-001/ADR-019 and exact source/field review; preserve notice/evidence; omit copied prose/raw manifests | Catalog link redirect is not permission. Local research success does not clear redistribution. |
| GitHub capacity/acceptable use | Heavy history local, small project-related jobs, measured minutes/bytes/storage, current terms review | Provider can limit usage; no paid/extra-account fallback or assumed unlimited entitlement. |
| Source disappearance / withdrawn packages | Time-stamped availability, evidence versions, missing dependency propagation | Metadata may remain while bytes disappear; exact acquisition can remain impossible. |
| Operational complexity | One supervisor/writer, simple file-backed serial baseline, only measured cache/streaming additions | Stop adding layers when throughput meets workflow/budget acceptance; no distributed scheduler needed. |

## Immediate next implementation and authorization boundary

Implement H0's versioned **offline inventory record/schema and reconciliation tests** using small project-authored factual fixtures, plus an exact bounded metadata-discovery proposal. Keep existing runtime/index/workflows unchanged. In parallel, design B0 process-family accounting and reservation probes with synthetic inputs. Do not first build a large engine or widen the existing index cap.

Subsequent live authorization should identify (a) H0's exact metadata URL/query list within its 40-request/10 MiB/15-minute cap; (b) B0's one existing digest-verified local package and finite path/resource scope; then (c) B1's exact package file identities, prerequisite closure, expected transfer sum and workspace. B2 requires a separate request after screening. Current C: capacity fails the proposed ingestion precondition; storage must be resolved by the operator before payload experiments. This planning request supplies no such authorization.

The approval sequence is intentionally staged because package sizes/availability and reconstruction closure remain unresolved. No unidentified bulk batch can receive a reliable cost estimate yet. Source pushes, control initialization, schedules, signing and release publication remain separate from all benchmark permissions.

## Intelligence scope amendment: minimum now and deferred roadmap

The maintainer authorized compatibility planning for historical lineage/pairing, Microsoft CVE mapping, PE structure, endpoint batch enrichment, signatures/integrity, historical APIs/dependencies, ETW, similarity, symbols/types and on-demand external function research. [ARCHITECTURE](ARCHITECTURE.md#proposed-intelligence-amendment-one-requirement-and-one-adr-candidate) consolidates the amendment into proposed IDX-004 and one unnumbered ADR candidate. Neither is entered as accepted in REQUIREMENTS or decisions/INDEX. Existing relationship/evidence, worker/receipt, SQLite, immutable shard and snapshot contracts are extended; no generic payload table or extractor framework is introduced.

Before broad historical backfill, preserve the full relationship context; define an exact extraction reuse/checkpoint key; implement only the benchmark-qualified compact capture profile and typed projections; bind independently versioned domains to a coherent core/context snapshot; pass V-HIST-01 within H3. Raw identity, size, provenance, relationships and explicit outcomes are mandatory. Headers/versions, section descriptors/hashes, import/export interfaces, debug identity, load configuration, signature/catalog summaries, one supported fingerprint and static ETW metadata are lightweight candidates whose default inclusion requires measured marginal cost. Skipped groups retain explicit scope and future reacquisition consequences.

Safe to defer: pairing/CVE queries and advisory ingestion; endpoint batch APIs; effective runtime dependency/mitigation decisions; trust/revocation services; similarity search/ranking; full PDB/symbol/type processing; dynamic/deep ETW analysis; disassembly/decompilation and all external engine orchestration. These may need targeted bytes later. No metadata plan can recover deleted instructions/resources/PDBs or produce a new content-dependent algorithm from SHA-256 alone. Do not promise acquisition-free universal future analysis.

Roadmap compatibility, proposed only:

| Existing stage | Amendment delta / deferred downstream boundary |
|---|---|
| H0 | Inventory retains distinct product/build/update/package identities, uncertainty and source revisions. No intelligence extractor or new endpoint is needed. |
| H1/H2 | Reuse existing worker result envelope; capture profile/outcomes and typed projections when actual bytes are available; relationships distinguish reconstruction/installed state. No CVE attribution logic. |
| H3 | One V-HIST-01 gate on the same campaign, including capture marginal cost and database/query sizing. No increase to authorized download/runtime ceilings. |
| H4 | Durable per-extraction keys/checkpoints, one writer, batched typed results, dependency leases and cleanup guard; identical content does not repeat extraction per package. |
| H5/H6 | Demonstrate lineage/patch-pair evidence and expose capture coverage; expand only with a validated profile. Component priority is sequencing, not an undocumented scope restriction. |
| H7 / broader M3 | Hosted/local worker semantics and independent domain validation align; updated source/advisory context does not force raw re-extraction. No new schedule enabled. |
| M4 | Later versioned catalog composition/rights review for independent domains, authenticated lazy/selective install and coherent rollback; preserve all existing signed profiles. No publication performed. |
| M5 | Add downstream workflows incrementally against preserved projections; targeted symbols/types, ETW and external research remain separately authorized capabilities. API and disassembly boundaries must be reconciled before new execution surfaces. |
| M6 | Extend existing provenance, compatibility, dependency/privacy/licensing and bounded-resource audits to implemented domains only. Planning compatibility is not capability acceptance. |

External defensive aggregation (LOLBAS, LOLDrivers and detection-rule overlays) remains excluded. No GPU, paid service, mandatory commercial API, new system configuration or proprietary redistribution is proposed. The in-progress H0 preparation remains a separate narrow slice; this amendment does not run its live capture or claim H0 completion.

## Independent review and validation

Two independent agents reviewed documents outside their own authorship. Review covered Windows servicing, completeness, resource utilization, scale, security/provenance, operational sustainability, simplicity and research usefulness. No high-severity defect was reported. Review is design analysis, not proof of decoder or production behavior.

| Perspective | Challenge and resulting constraint |
|---|---|
| Servicing correctness | Separate installation prerequisites from component transforms; reverse/forward conceptual cycles must become an acyclic selected execution plan. No decoder is validated here. |
| Historical completeness | Release tables are scope seeds, not a package denominator. Catalog scripting fallbacks cannot establish empty inventories or download availability. |
| Resource utilization | RAM is available but C: capacity and background CPU block aggressive defaults. Native spill and process-family metrics need empirical proof. |
| Scalability | Keep old limits intact; new SQL/shard profiles need synthetic scale and real vertical-slice acceptance together. |
| Security/provenance | Job Objects are not security sandboxes. Local results remain locally reported unless independently corroborated; hosted builds cannot launder extraction claims. |
| Sustainability | Heavy history stays local; bounded GitHub jobs remain subject to current limits/terms. No schedule or publication inferred. |
| Simplicity | File-backed serial worker and one writer first. Native callback streaming, shared-memory buffers and elaborate retention scores need demonstrated benefit. |
| Research utility | Stage A alone cannot resolve/acquire exact files. H5 requires complete patch-pair and reproduction workflows, with scoped gaps. |

Confirmed review corrections: renamed machine-readable sequential/calendar comparisons that implied unsupported completion bounds; aligned pressure response to halving admissions with gradual recovery; added reproducible runtime/SQLite probe evidence; replaced calendar range labels with explicit comparison labels. These were planning defects repaired before committing, not escaped product defects.

Viable alternatives remain: disk-backed versus optional in-memory staging (B0 same-package write/commit comparison); `expand.exe` versus FDI callbacks (B1 selected-member bytes-written comparison); independent full hosted replay versus sampled corroboration (one real package establishes cost and explicit assurance distinction); self-contained shards versus central identity map (synthetic cross-build queries and changed-shard amplification). Start with the first, simpler option unless the experiment demonstrates a material unmet requirement. Standalone versus self-hosted runner is resolved for this host: no benefit presently justifies exposing the workstation to workflow jobs.

Validation executed: `npm run check` passed ESLint, strict typecheck, build and 349/349 deterministic tests, zero failures/skips. `tools/Validate-Plan.ps1` checked local links, balanced fences, eight Mermaid blocks, PowerShell syntax, JSON parsing and exact model replay. Mermaid diagrams were reviewed structurally, not rendered; external URL availability is time-specific primary research, not a validator guarantee. No live ingestion performance claim follows from these checks. Source implementation inspected at `96a8d3e`; an independent documentation checkpoint `689576f` appeared during planning and was preserved. Evidence retains each probe's exact revision and UTC time.
