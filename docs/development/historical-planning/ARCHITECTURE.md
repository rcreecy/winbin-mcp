# Historical construction architecture — proposal

Status: proposed, 2026-12-03. This document is a planning deliverable, not an accepted ADR, implementation claim, benchmark result or authorization. Requirements, DOMAIN, CONTRACTS, SECURITY-MODEL and accepted ADRs remain authoritative. No existing resource limit changes here.

## Recommendation and boundaries

Use a standalone Windows worker with a durable local SQLite ledger, independent bounded parser processes and one transactional reducer. First discover broad release/package evidence; then enrich selected artifacts using complete payloads or validated dependency reconstruction. Reserve current-release maintenance capacity while backfilling dependency-connected batches. GitHub handles bounded trusted validation, deterministic metadata builds and separately authorized publication. Do not register the workstation as a runner.

This follows IDX-001–003, IDN-001–003, DAT-001–003, SEC-001–002 and COV-001; ADR-001–006, 007–009, 011, 014–018. Stage A does not satisfy exact artifact acquisition. Stage B is mandatory for research workflows requiring verified raw identities. A broad provisional inventory is useful only when its limits remain visible.

The smallest implementation unit is one new package type with end-to-end source evidence, bounded processing, durable replay and a useful query. Do not build a distributed scheduler, generic plugin system, remote service or shared-memory framework before a benchmark demonstrates need.

```mermaid
flowchart LR
  A[Microsoft release and Catalog evidence] --> B[Versioned inventory and scope]
  B --> C[Dependency planner]
  C --> D[Reserve resources and claim work]
  D --> E[Bounded verified download]
  E --> F[Stage A manifest and package inspection]
  F --> G[Provisional observations and coverage]
  F --> H{Identity enrichment justified?}
  H -->|Complete PE| I[Stage B parse and raw hash]
  H -->|Supported delta| J[Resolve baseline and reconstruct]
  J --> I
  H -->|Missing prerequisite| K[Explicit unresolved outcome]
  G --> L[Trusted local reduction]
  I --> L
  K --> L
  L --> M[Durable metadata and result records]
  M --> N[Lease-aware payload cleanup]
  M --> O[Independent hosted admission]
  O --> P[Gated immutable metadata distribution]
```

## Existing code: evidence and scaling limits

Paths below identify the inspected source revision; line numbers are navigation aids, not stable API identifiers. These findings are source inspection, not new performance measurements.

| Component | Verified present | Historical action |
|---|---|---|
| `src/index.ts:7,224–225,249` | `MAX_ROWS = 1000`; load and insertion both reject greater counts | Keep existing v1 behavior. Design a new bounded schema/query path rather than increasing this constant. |
| `src/index.ts:159,217,240` | Every insertion reads/validates all rows before and after insertion; snapshot hashes all ordered observation versions | At scale this produces repeated full scans and growing snapshot work. Batch validated rows; materialize a generation only at a reduction boundary. |
| `src/index.ts:263` | Search loads all records, groups in JavaScript, then filters/pages | Add indexed SQL candidate lookup and keyset pagination bound to immutable generation/query; bounded observation expansion per candidate. |
| `src/index.ts:11–13,15–40` | Two tables; JSON payload; mandatory package SHA-256, update/KB; five PE fields; observation-level classification mapped into field evidence; observation/retrieval times null | New field-evidence and discovery schemas must represent packages before bytes/digest are known, optional KB, revision and source history. Do not invent missing times. |
| `src/pe.ts:4,6–11,65–70` | 32 MiB complete-buffer PE parser computes raw SHA-256, machine, timestamp, SizeOfImage and PE format | Reuse parser and fixtures within bound. Version resource, debug/PDB, signatures and richer structures are absent; add only required parsers with tests. |
| `src/cab.ts:4–5,38,103–104,126,144–145,180–190` | 64 MiB CAB/expansion, 32 MiB member, ratio 128; bounded synchronous inflation and full folder buffers | Reuse small supported-CAB path and adversarial tests. New format worker needed for large MSU/CAB/WIM/differential cases. A selective member may still require folder decompression. |
| `src/download.ts:50–51,97–106` | Buffer-returning bounded downloader; maximum 32 MiB | Reuse provider/redirect policy. Introduce separately bounded streaming transfer adapter for large packages; do not widen MCP download surface. |
| `src/package-source.ts:10–15,20–39,60–78` | Exact KB5045520 URL/digest/9,333,093-byte size and compatctrl.dll identity; 96 MiB old-space, 15-second child timeout, 32 KiB metadata output | Preserve regression adapter as reference fixture. Generalization needs typed package descriptors, format capability detection and new budget profiles. |
| `scripts/parse-package.ts:10–20` | Hardcoded package hash, complete file read, CAB body selection and one selected PE | Not a generic historical processor. Preserve unresolved trailer/signing limitations in STATE. |
| `src/acquisition.ts:171–226` | Atomic SHA-256 object commit, receipt, revalidation, root/path safety; single cache lock; 16 objects/64 MiB including staging | Reuse security patterns. Consumer acquisition CAS remains separate from ingestion dependency cache; no global cache-cap increase. |
| `src/maintenance.ts:9–13,21–29,62–81,89–117` | 8 MiB SQLite, one fixed registry row, four states, 1,000 attempt limit, exact registry equality | Keep bounded M3 proof. Historical ledger requires multi-package schema and failure/dependency state. |
| `src/checkpoint.ts:9,95–110,168–187` and `src/hosted-maintenance.ts:50–64` | Canonical 16 KiB checkpoint binds one package; restoration verifies one-observation snapshot | Reuse canonical validation, exact predecessor and claim-before-cost principles. Do not put millions of observations into one Git checkpoint. |
| `src/shard.ts:14–16,66–98`, `src/catalog.ts:5,32,87–103` | One-observation, one-scope shard; 2 MiB compressed/8 MiB SQLite; fixed windows-11-24h2-x64 | New versioned multi-shard profile required; compatibility migration and deterministic-byte evidence before adoption. |
| `src/sync.ts:20–38,309–316` | 32 retained generations, 32 shards, 64 leases, fixed shard name and one-observation review binding | Preserve client safety; future catalog scaling must update client admission and bounded lazy loading together. |
| `src/core.ts:47,64` | Acquisition serialized; responses bounded 64 KiB | Keep API limits. Internal ingestion parallelism does not justify bigger ordinary API responses. |
| Publication modules and M4 documents | Provenance, rights, immutable state, fresh eligibility, signing and CAS preparation; real publication incomplete | Reuse mechanisms and negative tests, but broader data and local provenance require separately reviewed schemas. Local output never becomes an authentic hosted extraction claim. |

Immediately reusable: transport-independent core, typed errors, content-vs-observation semantics, provider restrictions, digest utilities, bounded small parsers, atomic writes, security fixtures, deterministic canonical records, CI and M4 validation principles. Generalize only the indexing/processing path and catalog profiles needed by a demonstrated slice. Leave CLI/MCP semantics, no-execution rule, public-source restrictions, exact-identity acquisition and publication gates unchanged.

Missing capabilities include independently bounded source inventory, manifest/CAT interpretation, baseline inventory, supported reconstruction, per-field evidence, source revision changes, scalable SQL indexes, package graph planning, resource accounting, aggregate process metrics, resumable large transfers, dependency leases, batch reduction, private-to-public record filtering and representative benchmarks. Current packages do not establish installed-system state.

## Evidence cost and the two-stage split

Stage A is release metadata and package inventory plus selective manifest inspection when necessary. It may still require downloading a whole archive; manifest-only output does not imply a small transfer. Stage B is complete-byte identity enrichment and, only where justified, reconstruction. Preserve evidence links between stages; never overwrite a provisional observation with an unexplained hash.

| Required field | Cheapest sufficient evidence | Confidence and escalation |
|---|---|---|
| Product, servicing branch, published build/revision, release date, KB aliases | Microsoft release/support records | Declared; preserve scope and page/record digest. Not every architecture/edition mapping is established. |
| Update identifier/revision, package applicability, listed size, URLs, supersedence | Catalog/update records | Declared; inventory freshness and undocumented endpoint limitations retained. KB is not a key. |
| Downloaded package byte length and digest | Streaming hash of entire package | Observed raw package identity; independently compare supported expected digest. URL hash-like text is not sufficient. |
| Component assembly identity, version, architecture, member/path and prerequisite declarations | Bounded MUM/component manifest | Declared. Store original identity/path; manifest architecture differs from PE machine. |
| Manifest-declared file digest | Manifest including algorithm/transforms | Declared with explicit semantics; never label raw-file SHA-256 without proof. Unsupported transforms unresolved. |
| Catalog membership/digest and signature policy | CAT inspection and supported cryptographic verification | Keep catalog digest semantics and policy separate from embedded signature. No assertion that signed means safe. |
| Raw artifact SHA-256 and exact raw length | Complete PE bytes, extracted or validly reconstructed | Hash every byte, including overlay/trailer. Observation of bytes alone does not prove Microsoft authenticity. |
| Machine, timestamp, SizeOfImage, PE format | Complete supported PE; header read may suffice for those fields only | Observed, not a content identifier. PE timestamp is not chronology. Header-only observations cannot claim raw hash. |
| File/product version resources | PE resource directory | Observed with parser version; raw strings retained. File version differs from OS build. |
| Debug directory, PDB format, GUID/signature and age | PE debug records; then matching PDB validation | Separate symbols scope. Missing/stripped and unsupported remain distinct. |
| Symbol-server locator | Supported filename/timestamp/SizeOfImage or debug identity evidence | Derived locator with evidence; availability separately measured. Locator collisions never merge identities. |
| Exact artifact returned by symbol server | Download and all supported expected checks | Raw digest mismatch is rejection, as the existing experiment demonstrated. Do not substitute normalized symbol bytes. |
| Raw identity for a differential-only target | Verified baseline/checkpoint plus supported delta algorithm and output validation | Stage B only. Missing prerequisites or unknown semantics remain unresolved. |
| Build/package/component association | Source declaration, package member or reconstruction trace | Evidence-backed observation; no blanket installed-state inference. |
| Installed state / changed components across builds | Explicit applicability/baseline model or controlled image comparison | Package presence alone insufficient. Report package-level differences when installed-state proof absent. |

Expected savings are conditional: Stage A avoids unnecessary reconstruction and complete PE parsing, and can deduplicate identical package bytes across aliases. It does not inherently avoid package downloads, solid-archive expansion or upstream queries. Measure bytes, CPU and identity completeness separately. A useful cost test compares Stage A cost plus selected Stage B cost against full enrichment over the same bounded inventory.

## Dependency graph and processing order

Represent immutable artifact-state nodes, package nodes and transformation operation nodes separately. Each transformation consumes exact input digests and produces an exact target identity or an unresolved target. Prerequisite edges have evidence, applicability predicates, algorithm/tool compatibility and status. Package supersedence is a discovery relation, not automatically a reconstruction dependency. Installation servicing order is not automatically file-delta reconstruction order.

Forward and reverse deltas are directions of transformations between states. A conceptual state graph may contain both directions and cycles; the execution plan must select a finite acyclic set of operations rooted in available verified inputs. Detect/reject a plan cycle instead of assuming that chronological sorting produces a DAG. Never apply a reverse delta to arbitrary newer bytes.

```mermaid
flowchart TD
  B[Authorized installation baseline B] --> C[Verified component state C0]
  S[Documented servicing prerequisite] --> K[Checkpoint operation]
  C --> K
  P[Checkpoint package] --> K
  K --> C1[Verified checkpoint state C1]
  C1 --> F[Forward reconstruction operation]
  D[Forward delta package] --> F
  F --> C2[Target state C2]
  C2 --> R[Validated reverse reconstruction operation]
  V[Reverse delta and exact target declaration] --> R
  R --> C3[Older state C3]
  C1 --> F2[Another target operation]
  D2[Second delta] --> F2
  M[Missing required baseline] -. blocks .-> U[Unresolved operation]
```

This is a type-level example, not a validated dependency path for any actual package. RTM, enablement-package shared bases, servicing-stack versions, checkpoint generations and image editions/languages need evidence-specific treatment. A package may be independently processable for manifest inventory yet blocked for exact reconstruction. Store those outcomes separately.

Fan-out: a baseline/checkpoint can serve many targets; cache high-cost shared component inputs. Fan-in: a checkpoint chain, combined package or target may require several exact inputs; reserve the complete dependency closure before starting. Parallelism exists between independent branches, architectures, CAB folders and component targets after prerequisites resolve. The number of logical processors is not the worker count.

Start with current Windows 11 x64 metadata inventory and a selected patch pair. Select the contemporary branch from fresh release evidence; the existing 24H2 experiment is not evidence that 24H2 remains newest. Process selected enrichment in dependency-topological order, clustering targets by shared baseline/checkpoint. Keep a small dedicated lane for current updates. Then extend to earlier Windows 11, Windows 10 and Server under the roadmap; ARM64/x86 only after support evidence. Security component selection sequences work and never becomes a hidden completeness boundary. See [source inventory](SOURCES.md) and [resource and benchmark assessment](RESOURCES-BENCHMARKS.md).

| Ordering | Benefit | Cost / appropriate use |
|---|---|---|
| Oldest first | Narrative chronology, early baseline reuse | Delays contemporary utility; early sources may be unavailable; chronology insufficient for dependencies. |
| Newest first | Current research utility quickly | Reverse reconstruction often unavailable; cannot infer old state from arbitrary current image. |
| Dependency topological | Correct prerequisites and reuse | Inventory/graph work first; missing ancestors can block subsets. Recommended Stage B order. |
| Product then architecture | Bounded closure and operational simplicity | Other products wait; keep broad Stage A inventory and current lane. Recommended batch grouping. |
| Component priority | Fast patch-pair research workflows | May still require whole-package transfer/expansion; disclose selected scope. |
| Coverage first then enrichment | Useful inventory early; avoids speculative reconstruction | Provisional inventory cannot acquire exact binaries; use explicit Stage A/B coverage. Recommended overall strategy. |
| Current plus historical | Freshness during long backfill | Reserve a capped lane rather than letting current work starve history or exceed disk. |

## Worker orchestration and memory

One local supervisor owns claims, budgets, dependency leases and cancellation. Download processes/queues, extraction processes and PE parsing processes have separate configurable limits. Parser workers receive local capabilities to reserved files or bounded input streams; they cannot choose arbitrary paths or network endpoints. No worker writes the canonical ledger or publishes.

```mermaid
flowchart TB
  L[(Durable SQLite ledger)] <--> S[Supervisor and dependency planner]
  S --> Q[Bounded ready queue]
  Q --> D[Download slots]
  D --> X[Extraction slots]
  X --> R[Reconstruction slots]
  X --> P[PE parsing slots]
  R --> P
  C[Leased dependency CAS] --> R
  P --> O[Bounded portable results]
  X --> O
  O --> V[Single validated reducer]
  V --> L
  S --> T[Process-family resource monitor]
  T --> S
```

Use aggressive RAM only inside the admitted budget. Keep the durable ledger on disk; bounded in-memory SQLite is an optional per-package staging area, never the only evidence of completed work. Batch metadata into the durable writer with a byte/row/time bound; benchmark disk staging versus in-memory staging before adding a second database path. A crash can recompute uncommitted parsing from known source; do not pretend RAM staging is a checkpoint.

Streaming downloads incrementally hash and enforce bytes/deadlines. Large archives often require seekable files or native extractors; do not promise zero-copy MSU/WIM extraction. Stream supported CAB folders sequentially where measured beneficial; select members early without assuming solid compression permits random extraction. Native tools may spill internally. Measure actual process-family RSS/private bytes, commit and working disk, including children and tool temporary files.

Hash complete bytes once in the parsing pipeline where practical; avoid independent full-file rereads for each field. Parallelize independent files using processes. Start with copies or file-backed handles; introduce shared immutable bounded cache buffers only if measurements show copying is material. Memory sharing adds lease, corruption and isolation complexity; it is not a prerequisite.

```mermaid
flowchart TD
  W[Ready work with estimated closure] --> A[Atomic budget reservation]
  A --> B{Disk, memory, CPU, network and time available?}
  B -->|No| Q[Leave pending; do not download]
  B -->|Yes| C[Acquire input leases and launch]
  C --> M[Monitor measured usage and reservation]
  M --> P{Soft pressure?}
  P -->|Yes| T[Pause admissions; reduce slots]
  P -->|No| C
  M --> H{Hard bound or integrity failure?}
  H -->|Yes| K[Terminate worker family; record typed outcome]
  H -->|No| F[Finish durable reduction]
  F --> G[Cleanup acknowledged; release leases and reservation]
  K --> I[Inspect/reconcile staging; retain active dependencies]
  I --> G
```

The resource assessment/benchmark companion must choose explicit profile values. Every request carries download count/bytes, extraction count, reconstruction count, parser count, CPU target, process-family memory/commit, workspace/cache limits, minimum free disk, bandwidth, deadline, retry count and availability window. No unbounded queue, implicit "use all RAM" or automatic limit escalation.

Proposed controller: sample at a bounded interval; stop admissions immediately below free-disk floor or above memory budget. At sustained soft pressure halve admission slots, preserving running work within hard caps. Resume only after a hysteresis window and rechecking reservations; increase one slot at a time. Exact initial thresholds and timing appear in RESOURCES-BENCHMARKS. Stop on configured window end at a safe checkpoint; terminate timed-out families. Integrity, unknown transform, unsafe extraction path or substitution fails closed; network retries use bounded delay and Retry-After policy. Thermal or responsiveness evidence may reduce CPU target; CPU percentage alone is not a safety limit.

## Package lifecycle and storage ownership

```mermaid
stateDiagram-v2
  [*] --> Discovered
  Discovered --> Planned: dependency and capability assessment
  Planned --> Blocked: missing prerequisite
  Planned --> Reserved: budget and input leases
  Reserved --> Downloading
  Downloading --> VerifiedPackage: supported integrity checks
  VerifiedPackage --> Processing
  Processing --> ResultStaged
  ResultStaged --> Committed: atomic metadata and result receipt
  Committed --> CleanupPending
  CleanupPending --> Complete: transient payload removed or explicit dependency lease retained
  Downloading --> RetryableFailure
  Processing --> Unsupported
  Processing --> PermanentFailure
  RetryableFailure --> Planned: bounded retry authorized by policy
  Blocked --> Planned: new evidence or dependency
```

Permanent state primarily contains normalized evidence, source digests/locators, processing outcomes, selected portable results and checkpoints. Proprietary packages/binaries are transient by default. Distinguish package CAS (download dedup), reconstruction dependency CAS (explicit retention) and consumer acquisition CAS (user-requested binary retention). Metadata content addressing does not require permanent binary retention.

Reservation includes compressed package, maximum declared/measured expansion, target reconstruction, temporary native tool writes, output metadata, journal/WAL, and atomic-write duplication. RAM buffers still consume committed memory and may cause paging; they do not create free capacity. Unknown expansion cannot be admitted using compressed size alone. Use a conservative class cap until a validated inventory provides tighter bounds.

Dependency cache records digest, type, size, provenance, reproduction recipe, active leases, pending descendant references, retention reason and last verification. Pin active input objects and the only recoverable prerequisite for unfinished work. Evict unpinned objects by expected avoided re-download/reconstruction cost per byte, weighted by near-term fan-out, not LRU alone. Use a simple deterministic score initially; benchmark whether sophistication improves outcomes. No guessed reconstruction recipe counts as recoverability.

Before deletion, atomically mark an object evicting only if no active lease/pin; block new leases, recheck filesystem identity and managed root, delete, then finalize accounting. A crash leaves an explicit tombstone for reconciliation. Cleanup happens after durable metadata/result commit; cleanup failure remains visible and consumes budget. Do not delete locks or abandoned work blindly. If durable success exists but payload cleanup failed, resume cleanup without repeating package processing. Wipe transient data on normal completion; secure erasure on SSDs is not claimed.

Working storage is simultaneous active closures plus pinned cache and durable metadata, not the sum of all historical package sizes. Very large closures may be infeasible on this host even with high RAM; classify unsupported/resource-blocked instead of filling disk. Downloads of byte-identical packages may deduplicate, but aliases and evidence observations remain distinct.

## Durable ledger and deterministic reduction

Use new local SQLite schema for historical construction, not the user-facing v1 index or the fixed M3 ledger. Suggested tables: sources/evidence_versions; products/releases/builds; updates/revisions; packages/locators/digests; operations/dependency_edges; claims/reservations/leases; attempts/outcomes; result_batches; observations/field_evidence; artifacts/provisional_links; cleanup_tasks; generation_manifests. Preserve typed identities and relational foreign keys; store bounded raw upstream values only where useful and permitted.

Discovery dedup key uses source/update revision and package identity; until a raw digest is observed, retain an explicit provisional source identity. Processing key binds package digest, implementation revision, tool versions, dependency digests and declared scope. Reprocessing with new evidence or new parser creates a new version; it is not a silent mutation. Result content identity excludes volatile runtime measurements/timestamps; a separate run receipt binds those to the deterministic result digest. Identical replay acknowledges the existing result. Conflicting result for an identical work key is quarantined for review.

Use one writer and bounded `BEGIN IMMEDIATE` batches; select journal settings only after crash/durability tests. Candidate design is WAL with bounded checkpoint policy and appropriate synchronous durability on local NTFS, not network shares. Keep foreign keys, disabled extensions, trusted-schema restrictions and schema/version validation. Checkpoint/checksum backups with SQLite's consistent backup mechanism; copying an active database while ignoring WAL is unsafe. Index package readiness, dependency targets, filename/architecture, SHA-256 and source record IDs. Prove query plans and bounded paging on synthetic million-observation metadata; synthetic scale is not historical coverage proof.

Each process claim has an attempt token and supervisor ownership; completion requires the exact token and input/result digests. Claim expiry alone does not prove a worker died. On supervisor restart reconcile surviving processes, leases and partial work before reassigning; cross-process heartbeat is advisory. Unknown ownership remains blocked for inspection. Current M3 stale-lock policy remains unchanged.

Git retains code and small reviewed manifests/control summaries, not every claim transition or monolithic mutable historical ledger. Retain M3 Git CAS as bounded hosted coordination precedent. A future hosted coordination shard may track batch IDs and accepted result digests; independent batch controls avoid a single growing checkpoint. Partition only when demonstrated contention/size demands it. Release data remains immutable metadata, not a backup of private local state.

```mermaid
flowchart TD
  S[Startup after interruption] --> L[Open validated ledger and inspect process ownership]
  L --> C{Active owner proven?}
  C -->|Yes| W[Preserve claim and leases]
  C -->|Unknown| B[Block affected work for inspection]
  C -->|No| R[Reconcile recorded phase]
  R --> D[Partial download: validate resume validator or restart]
  R --> E[Partial extraction: discard only owned uncommitted workspace]
  R --> M[Committed result: replay receipt; resume cleanup]
  R --> T[Uncertain commit: lookup exact work/result key]
  T -->|Present| M
  T -->|Absent| P[Requeue bounded attempt]
  D --> P
  E --> P
  M --> F[Release leases only after cleanup reconciliation]
```

Resume transfers only with trustworthy byte-range support and matching entity validator/identity; otherwise restart within retry/transfer budget. Commit interruption is resolved by result identity lookup after reopen, never by assuming success from an output file. Partial processing includes precise completed scope and missing fields; it is not globally complete.

## Unified request/result contract

Define a versioned bounded declarative JSON contract, with identical semantics locally and hosted. Schemas and canonical encoding are implementation deliverables, not established here. Reject unknown fields, unsupported schema, excessive depth/count/string sizes and absent mandatory constraints. The trusted launcher resolves locators and local handles; portable requests never contain arbitrary command, SQL or workstation path.

| Record | Required contents |
|---|---|
| Request identity | schema/profile version, request/work key, source revision, declared processing scope and target selection, deterministic package identity plus aliases |
| Source evidence | Microsoft-origin source record/revision, public locator, retrieval time, raw entity/record digest, relevant declarations and evidence classification |
| Inputs | Package digest/algorithm/size when known; expected checks with semantics; exact dependency object identities and graph/evidence digest; missing prerequisites |
| Budget | Bytes/files/nesting/expansion, process-family memory/commit, CPU/concurrency, workspace/cache reservations, network/deadline/retry/window limits |
| Implementation | Exact code commit, clean/dirty state, runtime and extractor/parser/reconstruction version identities; no machine or user identifier |
| Result payload | Canonically ordered normalized observations, provisional/verified links, field evidence, dependency transformations, per-check outcomes, coverage numerator/denominator and unsupported/missing records |
| Outcome | Complete for declared scope, partial, blocked, retryable failure, permanent failure or unsupported; stable typed error; completed phases and safe diagnostic codes |
| Run receipt | Request/result digests, tool identities, package/input/output digests, start/end UTC, method and measurement confidence; aggregate resource measurements and environment class, not workstation identity |
| Privacy | No payload byte blobs, raw parser stdout, private paths, hostname, MAC/IP, credential, user identity or unnecessary PDB build path. Normalize debug basename and identity; do not blindly publish original debug path. |

Bound output by chunk rows and bytes with a manifest binding exact ordered chunk digests/counts. Worker stdout is a small control result; bounded metadata chunks use supervisor-owned output handles. Aggregate process metrics are explicitly distinguished from single-child maximum RSS. Persist the exact public evidence and permitted record fields needed for replay; a digest of unavailable private evidence is insufficient public reproducibility.

The trusted reducer validates request binding, schema, source/provider policy, expected algorithms, byte/count budgets, dependency exactness, canonical identity, evidence classifications, privacy and consistency. It does not open worker-provided arbitrary SQLite or execute worker recipes. Import declarative records into a newly constructed database. Replay is idempotent; new source evidence is versioned; contradictory declarations remain separate; no merge on filename/version/locator. A raw hash can identify submitted bytes without proving those bytes were Microsoft-originated.

For local results, classify provenance as `local-worker-reported` until independently corroborated. Hosted revalidation of JSON syntax and deterministic shard building proves those operations, not extraction authenticity. Possible assurance levels: independent full rerun from Microsoft bytes; bounded sampled rerun with explicit population/sample coverage; metadata-only corroboration; uncorroborated local observation. These must be distinct at field/result level. Sampling never upgrades unsampled claims to independently verified extraction. Exact publication eligibility and local provenance vocabulary require review before acceptance.

## Hybrid compute and publication

```mermaid
flowchart LR
  M[Microsoft upstream] --> L[Standalone local bounded worker]
  M --> H[Authorized small hosted worker]
  L --> R[Portable metadata results]
  H --> R
  R --> V[Trusted hosted validation and selected replay]
  V --> B[Deterministic metadata builder]
  B --> A[Isolated attestation]
  A --> P[Separately authorized publication]
  U[Untrusted PR CI] --> C[Software fixture checks only]
  C -. no workstation access .-> X[No self-hosted runner]
```

Locally: large baseline inspection, differential reconstruction, historical benchmarks and graph-local batches. Hosted: software CI, future authorized scheduled source discovery, bounded current ingestion, schema/provenance checks, deterministic reduction, attestation and publication after all M4 gates. Existing workflows remain manual and bounded; this proposal does not enable scheduling. Hosted fallback batches need measured fit within runtime/disk and terms; failure to fit moves processing local, not to paid runners.

Standalone worker requires no inbound service, repository Actions token or untrusted job execution. Maintainer invokes reviewed code with explicit package scope. A self-hosted runner adds persistent job execution risk and secret/workstation exposure without demonstrated scheduling benefit here; reconsider only with a dedicated isolation boundary and concrete unmet requirement. A Windows Job Object resource limit is resource containment, not a security sandbox. Do not service-install, change Defender policy or install virtualization/RAM-disk drivers to implement this plan.

```mermaid
flowchart TD
  L[Local or hosted worker result] --> Q[Quarantine and bounded schema validation]
  Q --> E[Source and dependency corroboration]
  E --> R[Trusted identity and conflict reducer]
  R --> C[Coverage and privacy validation]
  C --> S[Deterministic versioned shard build]
  S --> D[Independent byte and schema checks]
  D --> G{Rights, provenance and explicit authorization gates}
  G -->|Unresolved| B[Unpublished candidate only]
  G -->|Approved| A[Isolated authorized signing]
  A --> P[Fresh eligibility and publication claim protocol]
  P --> I[Immutable release and verified catalog]
  I --> V[Clean-client acceptance]
```

Partition target remains product/branch/architecture per DATA-DISTRIBUTION and ADR-011. Further split into stable bounded build/time or hash buckets after measuring query locality, shard size and update amplification. Preserve observations across aliases without duplicating full artifact records unnecessarily. A small central identity map plus evidence partitions may help cross-build history, but adds lookup complexity; compare against self-contained shards first. Do not change current schema-v1/v2 signed bytes or client limits. New index/canonicalization/shard profiles require compatibility tests and explicit migration/ADR review.

Publication attests the actual builder and admitted inputs. It must identify local extraction as such, bind exact evidence/result digests, retain source/field licensing review and freshly validate rights. No proprietary payloads go to Git, workflow artifacts/caches, release assets or public logs. Local research-only construction is separate from redistribution. M4 unresolved rights, genuine v2 signing and final publication/clean-client gates remain unresolved.

## Security and simplicity review checklist for the proposed design

Parser isolation is mandatory even for Microsoft-hosted input: corrupt or malicious archives/XML/PEs can exploit parsers or exhaust resources. Keep native executables fixed, argument arrays, no acquired code load, minimal token/access and no network in extraction workers. Node permissions constrain JavaScript facilities but are not a complete native-code sandbox. Residual host compromise risk requires honest disclosure and a stop if available isolation is insufficient for a format.

Validate every redirect and provider route; do not accept arbitrary worker URLs. Reject traversal, reparse/link changes and archive bombs during processing. Revalidate cached objects against receipts and exact expected constraints. Package hashes, CAT signatures, embedded signatures and reconstruction target checks are separate. Unknown hash transformations cannot pass a raw digest check by normalization. Block substitution and preserve conflicts.

Avoid publishing parser errors or paths. Do not send proprietary bytes to remote diagnostics or AI services. Rate-limit upstream access, honor throttling and stop on access restrictions. GitHub work must stay project-related, bounded and reviewed against current terms, with no assumption of unlimited free compute/storage. A compromised local administrator or trusted publisher is outside what hashes alone defeat.

The first independent review must challenge: whether the package graph falsely implies installed state; whether provisional discovery appears exact; whether reservations include native spill and WAL; whether local provenance becomes hosted provenance; whether cache cleanup can delete unique prerequisites; whether every retry is bounded and idempotent; whether catalog/schema changes preserve old clients; and whether a simple file-backed sequential worker performs well enough to avoid extra layers.

Unresolved experiments: manifest/CAT hash semantics; complete-payload versus differential inventory across servicing generations; validated forward/reverse reconstruction with exact prerequisites; actual cache fan-out; streaming support and hidden native temporary files; memory staging benefit; deterministic new SQLite schema/shards; independently verifiable local-result provenance. The companion benchmark/roadmap documents define authorization and acceptance; none is completed by this design.
