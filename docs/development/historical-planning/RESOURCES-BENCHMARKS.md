# Workstation assessment and bounded benchmark proposal

Status: proposed limits and experiments, not production configuration. Observed 2026-12-03 local date. Requirements: IDX-002–003, SEC-001–002, VER-001, COV-001. Evidence: [sanitized snapshot](host-assessment.json), collected by [read-only script](tools/Measure-Host.ps1), and [supplemental runtime probe](runtime-assessment.json) from [Measure-Runtime.ps1](tools/Measure-Runtime.ps1). JSON timestamps are UTC and may fall on December 4. No package download, extraction, reconstruction, stress test, network speed test, runner registration or system configuration change was performed.

## Verified environment

| Resource | Direct observation | Interpretation and limitation |
|---|---|---|
| CPU | Intel Core i7-10700 @ 2.90 GHz; 8 physical cores, 16 logical processors; reported maximum 2904 MHz; x64 | Reported clock is not measured sustained frequency. Model identification differs from assumptions one might make from the OptiPlex chassis name. |
| Instructions | Runtime reports SSE2, SSE4.2, AVX, AVX2, AES, BMI2 supported; AVX-512F unsupported | Direct .NET intrinsics queries, not an exhaustive CPUID enumeration. No instruction-level throughput measured. CPU-only design. |
| RAM | Four 32 GiB DDR4 modules; 128 GiB installed; reported speed 2667, configured 2400 MT/s; OS-visible about 127.74 GiB | Five short samples: 67,464–67,691 MiB available, 47% committed; available physical RAM about 65.9–66.1 GiB. Commit percentage is not physical utilization. |
| OS/runtime | Windows 11 Pro 10.0.26200; PowerShell 7.6.9; Node 24.15.0; npm 11.12.1; Git 2.52.0.windows.1; gh 2.101.0 | Existing runtime, no installation. SQLite 3.51.3 verified using a temporary `:memory:` Node database, journal mode `memory`; this is a capability probe, not a benchmark. |
| C: | NVMe SSD, GPT, NTFS; 930.49 GiB volume, about 9.98 GiB free | Current repository volume. Unsuitable for a large-package experiment at this free capacity. No automatic relocation or cleanup authorized. |
| K: | Separate NVMe SSD, GPT, NTFS; 931.51 GiB volume, about 142.72 GiB free | Preferred candidate working volume, subject to operator selection, ownership/access and current free-space recheck. No sustained I/O measured. |
| A: | SATA SSD, GPT, NTFS; 223.57 GiB volume, about 76.22 GiB free | Possible secondary workspace, not an automatic spill destination. Do not count all drives as one pool. |
| Network | Two physical Ethernet interfaces up at 1 Gbit/s; virtual Hyper-V interfaces and Tailscale tunnel also up; three IPv4 default routes; IPv4/IPv6 configuration present; user proxy disabled | Link speeds are not Internet throughput; multiple NICs do not imply aggregated bandwidth. Route choice, VPN throughput, metering, upstream throttling and WinHTTP/environment proxy behavior remain unmeasured. Private addresses, gateways, DNS servers and interface identifiers intentionally omitted. |
| Background load | Five samples over approximately 8 seconds plus query overhead: CPU 55–67%, zero reported pages/sec; sample disk queues zero | Workstation is already busy. Brief samples cannot establish idle baseline, storage saturation or all-day availability. Earlier single sample was 31%, demonstrating variability. |
| Workloads | ChatGPT group about 2.28 GiB summed working set; browser about 1.92 GiB; system services and memory compression significant; WSL activity observed | Summed working sets double-count shared pages; use available memory and job private-commit accounting for admission, not the sum of process RSS. No other applications were terminated. |

`expand.exe`, DISM, tar, makecab, WSL, `cabinet.dll` and `msdelta.dll` are present. Versions are recorded in JSON. `7z`, `signtool`, `dumpbin` and Coreinfo are absent from PATH; this does not prove absence from disk. No usable servicing reconstruction path was demonstrated. Generic MSDelta presence does not establish support for modern servicing formats. Do not load acquired DLLs to inspect them.

Hyper-V management/compute/network and WSL services are running. CIM reports virtualization firmware/SLAT/monitor extensions false despite that evidence. Record this inconsistency; do not conclude hardware virtualization is unavailable or enable anything. Existing Windows Job Objects, restricted tokens, ACL-controlled directories and potentially AppContainer are candidate controls. Enforcement has not been tested in this session. A job controls resources/process lifetime; it is not a security sandbox. A restricted parser must have no credential access, no network, read-only inputs and write access only to its workspace; if that cannot be enforced, stop that experiment rather than claiming isolation.

## Resource admission profiles

These are conservative starting envelopes derived from 8 cores, approximately 66 GiB currently available RAM and the selected volume's free capacity. They are not empirically optimized throughput settings. All limits independently configurable downward. Raising a validated ceiling requires new evidence. A package exceeding a budget is `RESOURCE_LIMIT`, not permission to disable the budget.

| Limit | Interactive | Background | Dedicated, explicitly selected window |
|---|---:|---:|---:|
| Downloads / queued download requests | 1 / 2 | 1 / 2 | 2 / 4 |
| Extraction processes | 1 | 1 | 2 |
| Reconstruction processes | 1, mutually exclusive with extraction initially | 1 | 2 only after serial proof |
| PE parser workers | 1 | 2 | 4; test 8 only in benchmark |
| Aggregate job CPU hard cap, fraction of host | 15% | 30% | 65% |
| Aggregate private-commit ceiling | 8 GiB | 16 GiB | 32 GiB |
| Minimum available physical memory | 24 GiB | 24 GiB | 24 GiB |
| Shared RAM dependency cache, included in job budget | 2 GiB | 4 GiB | 8 GiB |
| Aggregate transient disk reservation | 12 GiB | 24 GiB | 64 GiB |
| Persistent dependency cache | 8 GiB | 16 GiB | 32 GiB |
| Ledger/results/WAL/shard staging reservation | 4 GiB | 8 GiB | 8 GiB initially |
| Selected-volume free-space floor after reservations | 24 GiB | 32 GiB | 32 GiB |
| Aggregate download token bucket | 10 Mbit/s | 25 Mbit/s | 100 Mbit/s |
| Package wall deadline, including CPU throttling | 30 minutes | 60 minutes | 120 minutes |
| Transfer attempts / parse attempts | 3 total / 1 | 3 total / 1 | 3 total / 1 |
| Default availability | Operator started; stop admissions on active use pressure | Operator-selected window; no schedule assumed | Operator-selected finite window, never inferred from idle status |

Start no ingestion while C: is below a proposed 20 GiB safety floor; current host fails this precondition. Require explicit scratch/cache/output placement on a selected volume. Tools must honor that placement, including temporary files; if a tool writes uncontrolled C: staging, reject it. User manages existing storage; this plan authorizes no deletion. At present K: could fit the dedicated envelope of 64+32+8+32 = 136 GiB, with only about 6.7 GiB margin. Prefer the smaller background envelope until peak expansion and WAL behavior are measured. This arithmetic is not a storage reservation.

Admission computes `min(profile ceiling, available physical - reserve - existing reservations)` and analogous per-volume disk credits under one coordinator transaction. Charge input, expanded output, native workspace, reconstruction output, WAL, result spool and atomic-write overlap. No overcommit on the assumption that compression or RAM will save space. RAM objects still need commit/pagefile backing; Windows may page them. Memory is a reusable cache, never the only durable record of completed work.

Poll every 2 seconds. Proposed control: halve admissions after 3 consecutive samples above 80% host CPU, available RAM below 24 GiB, or persistently growing disk queue plus stalled throughput. Stop new work immediately on free-space floor, queue capacity, deadline or window breach. Abort the affected job on memory/byte/security limit; kill its process tree. Drain safe running work where possible. Resume only after 60 seconds above memory/disk floors with 10% hysteresis and below 65% CPU; add one worker per 60 seconds, bounded by profile. At the observed 55–67% load, dedicated mode is inappropriate without a quieter window. Disk queue thresholds must be calibrated per SSD; queue length alone is not a universal saturation measure. Malformed data and identity mismatches never enter automatic retry. Retry transient transport errors with capped backoff/jitter and honor Retry-After; never retry an uncertain publication mutation.

## RAM and I/O choices

Use bounded buffers for hashing, header parsing and manifest event parsing; avoid copying whole payloads into Node strings or across processes. Hash the same bytes sent to the parser. Small complete files may remain in a bounded process buffer; large files use verified local random-access sources. Concurrent hashing and PE parsing must share an aggregate byte budget and CPU cap.

Prefer one durable SQLite writer with prepared batched transactions, not a whole-history in-memory database. Test batch sizes 100/1,000/5,000 observations and 1/8/32 MiB transaction payload caps; checkpoint between bounded units. Optional per-package in-memory staging can reject invalid batches cheaply, but crash loses that staging and requires replay. Compare against direct batched writes before adding a second database. Never use `journal_mode=OFF` or volatile journaling for the authoritative ledger. Bound WAL growth and reader lifetimes; no SQLite network share. See [SQLite WAL](https://www.sqlite.org/wal.html) and [journal modes](https://www.sqlite.org/pragma.html#pragma_journal_mode).

FDI offers callback-based CAB extraction. A bounded callback adapter may avoid whole-tree writes; cabinet folder compression may still require decoding preceding members. FDI does not establish MSU/WIM/PSF support, and memory-backed seeking/continuations need proof. Existing `expand.exe` is the simpler disk baseline. Do not implement a native callback layer until measured disk savings justify its attack surface. See [FDICopy](https://learn.microsoft.com/en-us/windows/win32/api/fdi/nf-fdi-fdicopy) and [Cabinet APIs](https://learn.microsoft.com/en-us/windows/win32/devnotes/cabinet-api-functions).

Windows can enforce job CPU, memory and process-family lifetime limits, with explicit child-process containment checks. Use aggregate job accounting, not per-process maximum RSS. See [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) and [CPU rate controls](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_cpu_rate_control_information). No driver, RAM disk, new VM or extra hardware is justified by current evidence.

## Benchmark campaign, proposal only

Existing E-M1-01 is a cache-hit 9,333,093-byte Setup Dynamic Update, 23,364,363 declared expanded bytes, 57 CAB records, one selected PE and 1,299 ms elapsed. Parser maximum RSS is per-process; the reported payload disk count excludes workspace peak. It is not a full-download, cumulative-update or reconstruction benchmark. Do not extrapolate it to history.

Freeze exact Catalog update GUID/revision, file list, byte sizes, available digest semantics, prerequisite graph, source evidence and authorized ceiling before a dispatch. A KB alone is insufficient. Source candidates and their limitations are in [SOURCES](SOURCES.md). The following are sample *roles*, not a claim that all are currently downloadable.

| Sample role | Candidate generation | Purpose / success criterion |
|---|---|---|
| Small complete payload | Existing KB5045520 x64, offline reuse only if already valid | Reproduce known observation, measure full workspace and process family; do not confuse Setup DU with OS coverage |
| Medium, manifest-heavy servicing | One Windows 10 22H2 x64 SSU or combined SSU/LCU selected from an authoritative KB | Manifest yield, nested archive inventory, digest semantics; unsupported records counted |
| Pre-checkpoint large LCU | One Windows 11 23H2 x64 LCU | Large-package extraction and differential classification, no assumption of complete files |
| Checkpoint baseline | Windows 11 24H2 x64 KB5043080 candidate | Prerequisite cost and shared dependency reuse |
| Checkpoint descendant | KB5048667 candidate plus all documented prerequisites | Compare independent processing with dependency-aware processing; prove missing-prerequisite refusal |
| Adjacent component versions | One adjacent supported update in the same branch | Exact pre/post target identities and reacquisition; do not silently increase package count |
| Different architecture or Server | One ARM64 package or Server 2025 package | Architecture/branch isolation and false applicability tests |
| Installation baseline, optional separate phase | Authorized Microsoft-origin image with required edition/index | Baseline cost, targeted extraction vs full tree; license/access and size may prevent inclusion |

Cover complete payload, manifests, cumulative/combined packages, checkpoint relationships and genuine forward/reverse reconstruction. If one sample cannot exercise a format, record a missing stratum and stop expansion claims. Include the twelve targets from METHODOLOGY; count presence/absence per package. At least two versions of one target must have verified raw identities before a research workflow milestone passes. Never select a similarly named file as a substitute.

### Proposed dispatch envelopes requiring separate authorization

1. **B0 offline instrumentation:** at most one existing digest-verified small package, no downloads, 30 minutes, 2 GiB transient, 2 GiB RAM, one worker. If existing bytes are absent, stop. Validate aggregate accounting, resource reservation, crash/replay and payload cleanup first. This was not run during planning.
2. **B1 representative format screening:** at most four exact packages, aggregate downloads at most 4 GiB, each at most 2 GiB, 20 GiB transient, 8 GiB retained dependencies, 8 GiB RAM, 2 hours wall, serial processing, no symbols/media. Freeze public metadata identities and prerequisite closure before approval. Reject oversized candidates rather than truncate or substitute. Needs C: safety floor and selected workspace. If this cannot include a checkpoint closure, report that gap and request B2 separately.
3. **B2 reconstruction/concurrency:** at most eight exact packages including required checkpoints, aggregate new download at most 24 GiB, optional one image at most 8 GiB included within that total, 64 GiB transient, 32 GiB dependency cache, 32 GiB RAM, 8 hours total over finite windows. This is an upper bound, not an expected download size. Reject any closure exceeding it. Perform 1, 2, 4, then 8-worker trials only where aggregate reservations fit; 8 PE workers does not mean 8 reconstructors. No repeated downloads for concurrency trials. Optional media needs a separately reviewed access route and explicit inclusion in the approved identity list.

Before network authorization, produce a dispatch manifest with **actual** package sizes/digests and sum, expected expansion ranges from screening, finite deadlines, selected volume and available bytes. Current sources do not justify exact live cost predictions. These envelopes are concrete ceilings and prerequisites, not requests to approve unidentified downloads. No phase enables scheduling, self-hosted runners, attestation or publication.

### Measurement and saturation protocol

Record cold/warm cache status and download time separately. Instrument monotonic phase durations for discovery, reservation, transfer, package verification, inventory, extraction, reconstruction, parsing/hash, reducer validation, transaction commit, checkpoint and cleanup. Sample CPU time, job private commit, job peak memory and available host RAM every second; job accounting must include exited children. Sum CPU-seconds across workers; report CPU-hours separately from wall time. Sample workspace allocated bytes and free capacity; sampling may miss peaks, so reconcile with reservation/accounting high-water marks.

For every exact package report compressed input bytes, actual bytes transferred including retries, sustained goodput, expanded bytes read/written, peak temporary and persistent bytes, tool versions, unique verified artifacts, provisional records, observations, evidence rows, normalized and compressed metadata bytes, and input/expanded and metadata/compressed ratios with units. Count unchanged identities separately from additional observations. Report all failed/partial/skipped packages; zero yield is not necessarily failure.

Run serial screening first, then two warm repetitions per concurrency level on the same eligible set, bounded by the total authorization. Report median/range, not statistical confidence from tiny samples. Test cancellation during transfer, extraction and pre/post durable commit using synthetic inputs; real-payload retries remain within the download cap. Verify wrong dependency hash, absent baseline, corrupt delta, process-family escape, traversal, output flood and disk-credit refusal. Never use intentionally malicious proprietary payloads.

Choose the smallest concurrency whose throughput is within 10% of best observed sustained rate while meeting latency/resource limits. Stop increasing after less than 10% throughput gain, worsened interactive response, CPU/memory/disk pressure, or any correctness regression. Separate bottlenecks using download-disabled replays and parser-only legal fixtures. If reconstruction remains unsupported, report that stratum as blocked; do not average it away.
