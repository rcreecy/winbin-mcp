# Backfill cost model and sensitivity

Status: illustrative planning model, not a Windows dataset forecast. Requirements: IDX-002, COV-001, DAT-002, VER-001. Run `node docs/development/historical-planning/tools/estimate.mjs` to reproduce [scenario JSON](estimate-scenarios.json). No network or payload work occurs. All workload/rate/yield inputs are explicitly assumed. Hardware facts appear in [RESOURCES-BENCHMARKS](RESOURCES-BENCHMARKS.md); they do not establish ingestion throughput.

## What can currently be estimated

Empirical anchor added2026-12-04: [clean B0 evidence](../evidence/historical-b0.json) and [interpretation](../HISTORICAL-B0.md) measure only the existing9,333,093-byte Setup DU/one198,088-byte selected PE, under source098b156. Fresh C:/K: metadata workspaces took900.8261/859.8247ms wall and1078.125/1000ms aggregate family CPU, with181,780,480/188,911,616-byte peak commit and49,152-byte SQLite output. Same-root reuse launched zero parsers in219.566/221.6331ms. Input stayed on C:, OS cache was uncontrolled and each placement has one sample; no I/O advantage is established.

C: new processor phase wall costs were16.3634ms raw validation,12.458ms inventory,127.2495ms extraction plus selected hashing and0.6105ms PE headers/hash. Selected extraction can decompress preceding folder contents; do not scale by selected file size. Family totals also include the unchanged baseline and runtime/writer costs. Resource receipt separates kernel commit/CPU/handle I/O from100ms sampled workspace growth. These measured values are retained as a bounded calibration row, **not substituted for representative model rates**. LCU/SSU/checkpoint dependency closure, reconstruction, batch/index costs and optional intelligence-group marginal costs remain unmeasured. Do not infer zero cost from unimplemented groups, coarse CPU timer zeros or missing temporary-file peaks. V-HIST-01 remains partial and corpus totals unknown; the illustrative scenarios below are still assumptions.

There is no enumerated historical package denominator. Total discoverable packages, compressed historical bytes, unique artifacts, observations, CPU-hours, final metadata bytes and total completion time remain **unknown**. Release counts cannot substitute for file-level package counts. Known current scope remains the one-package M1 subset. Proposed H0 supplies a versioned lower-bound inventory; H3 supplies representative weighted rates. Neither stage is complete.

Do not multiply the small cached Setup DU's elapsed time by an imagined package count. Do not price unknown rights, missing sources or unsupported reconstruction as zero cost. All complete-history estimates remain conditional on obtainable dependencies and supported formats.

## Reproducible arithmetic

For a stratum with N packages, average compressed size S GiB, expanded/compressed ratio E, reconstruction fraction r, dependency cache hit h, retry fraction f and network goodput b Mbit/s:

```text
input GiB = N*S
additional dependency GiB = N*S*r*(1-h)      [proxy only]
retry multiplier = 1/(1-f)                 [geometric illustration]
transfer GiB = (input + additional dependencies)*retry multiplier
expanded GiB = N*S*E
CPU-hours = [input*c_base + expanded*r*(1-h)*c_reconstruct]*retry/3600
network hours = transfer*2^30*8/(b*10^6*3600)
CPU wall hours = CPU-hours / effective physical-core equivalents
disk hours = [transfer + 2*expanded*retry] / assumed sustained GiB/hour
ideal overlapped hours = max(network hours, CPU wall hours, disk hours)
sequential comparison hours = network hours + CPU wall hours + disk hours
calendar days = operating hours / (24*availability fraction)
temporary GiB = active packages*S*(1+2*E)
metadata bytes = observations*compressed bytes/observation
               + distinct artifacts*compressed bytes/artifact
shards = ceil(metadata bytes / (8*2^20))     [illustrative full shards]
```

GiB are binary; Mbit/s are decimal. `c_base` is CPU-seconds per compressed GiB; `c_reconstruct` is CPU-seconds per expanded reconstructed GiB. Effective cores include scheduling/throttling losses; 16 logical processors are not 16 independent physical cores. A cache hit here avoids reconstruction and additional fetch; real cases may avoid only one. Replace this proxy with measured dependency fan-in, object sizes and exact referenced artifact reuse. Baseline images, architecture switches and checkpoint closures can make prerequisites much larger than one package.

The max expression is an ideal throughput lower bound within this simplified model. The sum is a sequential comparison, **not a guaranteed upper bound**: startup, DAG critical paths, pauses, validation, reducer serialization, source outages and unsupported formats can exceed it. Actual scheduling should use a bounded queue simulation over the real DAG after H0/H3. Storage formula represents simultaneous package input plus two expanded copies; it is not a promise that every native tool fits. Add dependency cache, database/WAL, result spool, atomic staging overlap and free-space reserve separately.

Retry model is a sensitivity proxy, not production retry policy: real retries stop after three total transfer attempts and deterministic failures never retry. Some interrupted downloads resume only with immutable-source validators; otherwise verified partial state is discarded and bytes repeat. A permanent failure reduces achieved coverage, rather than being assumed eventually successful.

## Illustrative scenarios per 1,000 packages

Labels describe hypothetical favorable/central/adverse conditions, not measured probabilities. They are deliberately broad to expose uncertainty. Rounded values below come from the executable model; JSON preserves exact arithmetic, not empirical precision.

| Assumption | Optimistic | Expected, illustrative only | Pessimistic |
|---|---:|---:|---:|
| Mean package GiB / expansion ratio | 0.5 / 2 | 1 / 4 | 2 / 8 |
| Goodput Mbit/s | 100 | 50 | 10 |
| Reconstruction fraction / cache hit | 10% / 80% | 40% / 50% | 80% / 20% |
| Base / reconstruction CPU-seconds per GiB | 60 / 300 | 180 / 900 | 600 / 2,400 |
| Effective cores / retry fraction | 5 / 1% | 4 / 5% | 2 / 15% |
| Disk GiB/hour / availability | 300 / 75% | 200 / 50% | 100 / 25% |
| Observations/package / unique fraction | 1,000 / 20% | 5,000 / 40% | 15,000 / 70% |
| Compressed bytes per observation / artifact | 200 / 150 | 350 / 250 | 600 / 400 |

| Output for that assumed 1,000-package cohort | Optimistic | Expected, illustrative only | Pessimistic |
|---|---:|---:|---:|
| Compressed inputs / expanded processing GiB | 500 / 1,000 | 1,000 / 4,000 | 2,000 / 16,000 |
| Transfers including assumed dependencies/retries GiB | 515 | 1,263 | 3,859 |
| CPU-hours | 10 | 263 | 8,424 |
| Network-only hours | 12 | 60 | 921 |
| Ideal overlap / sequential comparison hours | 12 / 23 | 66 / 174 | 4,212 / 5,548 |
| Calendar-day comparisons: ideal overlap / sequential | 0.7 / 1.3 | 5.5 / 14.5 | 702 / 925 |
| Peak transient GiB / dependency cache GiB | 2.5 / 8 | 18 / 16 | 68 / 32 |
| Observations / unique verified identities, assuming all succeed | 1M / 0.2M | 5M / 2M | 15M / 10.5M |
| Compressed metadata GiB, excluding provenance overhead | 0.21 | 2.10 | 12.29 |
| Approximate 8 MiB shards | 28 | 269 | 1,574 |

These counts are invented **scenario inputs**, clearly isolated from inventory evidence. They must never appear in public coverage as discovered artifacts or predicted Windows totals. Metadata estimates exclude evidence bodies, indexes, manifests, licensing context, duplicated associations and shard underfill; do not use them as hard reservations. Unique fractions must eventually be measured across packages, not within one package. Provisional candidates are separate and can increase rows without increasing verified identities.

The adverse temporary requirement exceeds the proposed 64 GiB envelope. It is infeasible under that envelope: reduce active packages from two to one (34 GiB proxy), narrow extraction or stop. Do not auto-expand disk limits. Current runtime admission also has 32-generation/shard bounds; 269 or 1,574 shards requires a versioned scale design. The model does not authorize removing those guards.

## Sensitivity and missing costs

[JSON sensitivity cases](estimate-scenarios.json) vary one input at a time around the central scenario:

- Network: 10/50/100 Mbit/s. At 10, transfer time dominates; more CPU workers cannot repair that bottleneck. Link negotiation at 1 Gbit/s says nothing about these goodput values.
- Package size: 0.5/1/2 GiB scales transfer, CPU and workspace together. Use stratum-weighted sizes after actual file inventory; do not use a mean that hides the largest closure.
- Reconstruction fraction: 0/40/80%; cache hit: 0/50/90%. These can dominate CPU and dependency downloads. Stage A may avoid reconstruction but cannot avoid downloading a monolithic package to obtain its manifests.
- Effective cores: 1/2/4/8. The model assumes inverse CPU scaling, an optimistic sensitivity only. Trials at 1/2/4/8 workers establish saturation; SQLite writer, compressed folder decoding and storage can cap it earlier.
- Failure fraction: 0/5/20%. Preserve failed coverage and cap actual attempts. Source disappearance does not converge with retries.
- Storage: central scenario active package counts 1/2/4 require 9/18/36 GiB transient plus cache/ledger/headroom. With a 24 GiB transient envelope admit at most two by this proxy. Pessimistic inputs need 34 GiB per active package, so background profile refuses even one. Resource-aware selection must work at actual object/closure size, not average size.
- Availability: twice the usable processing window approximately halves calendar time only if sources and other stages keep pace. Human review, rights clearance and missing dependencies can dominate calendar time and remain unpriced.

Do not infer RAM saved I/O until bytes-written and paging counters confirm it. A warm OS cache, a warm dependency cache and skipped work are three different benchmark conditions.

## Hosted incremental consumption

Current incremental workload is unknown until a branch inventory and at least two update cycles are observed. Parameterize `jobs/month = discovery runs + bounded ingest batches + changed-shard builds + CI runs`; sum each job's measured duration rather than multiplying one stage by all packages. Example budget, **not forecast**: four metadata discovery runs at 5 minutes + four bounded ingestion jobs at 30 minutes + four validation/build jobs at 15 minutes = 200 hosted job-minutes/month before ordinary software CI or retries. Signing/publication are separate gated jobs and costs. Start with manual runs; no schedule is enabled.

Proposed per-ingestion hosted ceiling: one package, one worker, 30 minutes, no more than 1 GiB transfer and 4 GiB measured working space, with actual remaining disk checked first. Larger cumulative/checkpoint closures route locally. Metadata-only validation/build ceiling: 15 minutes/1 GiB inputs initially. These are hypotheses for future authorized trials, not modifications to the fixed current workflow. Batch count and shard build cost grow with observed changes; publish only changed immutable shards and bounded generation manifests. Avoid full-dataset rebuilds and full Git ledger commits. If a validation batch cannot meet limits, partition it or pause; never hide partial validation behind a success attestation.

Confidence: high in directly observed CPU/RAM/storage facts at collection time; medium in architectural fit; low in all throughput/yield assumptions; no credible total-history time or byte forecast until H0 and H3.

## Intelligence amendment: cost accounting delta

Existing scenario values are unchanged and still illustrative. They do not include the proposed PE interface/section, signature, ETW, fingerprint or future symbol/type domain costs. Do not quote their metadata GiB/shard counts as a budget for those fields.

Extend the same H3 measurements, not the package-count assumptions:

```text
content extraction CPU = sum over distinct (raw artifact, extractor/config/input key)
                         of measured CPU for required capture groups
identity verification CPU = hashing/checks for all newly encountered byte streams
                            and required cache revalidation, including duplicates
context extraction CPU = sum over distinct contextual work keys of measured CPU
membership persistence = all retained package/component/build observations
domain storage = typed distinct result rows + shared sets/dictionaries + links
                 + measured indexes + receipts/coverage + shard overhead
peak working storage = original input/dependency reservation + bounded extraction
                       staging + domain result spool + measured WAL/atomic overlap
```

Deduplication reduces content extraction and shared set duplication, not historical memberships or evidence. Do not multiply every capture cost by every observation; do not assume every artifact is unique either. Measure results by domain and artifact size/type, including large import/export sets, debug/signature variants and absence/unsupported outcomes. Signature evaluation, pairing, CVE and loader context may create many contextual records for one unchanged artifact; scope and checkpoint those independently.

V-HIST-01 selects compact schema and shard limits from actual row/index/dictionary/WAL/compression/query measurements. A rejected capture group has a measurable future cost: number of affected unique artifacts and dependency closures needing reacquisition, times measured retrieval/reconstruction/extraction cost where available; disappearance risk remains qualitative/unknown. Report that tradeoff before broad backfill. No quantitative cost improvement or extraction rate is claimed by this amendment.
