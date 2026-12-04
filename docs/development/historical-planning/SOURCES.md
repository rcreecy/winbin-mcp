# Historical sources, inventory and servicing evidence

Status: proposed research plan, 2026-12-03. No package acquisition, inventory crawl, reconstruction, hosted dispatch or publication occurred in this research. This document supports IDX-001–003, IDN-001–003, COV-001, DAT-001–003, SEC-001–002 and VER-001; it changes no requirement or accepted ADR. See [architecture](ARCHITECTURE.md) for processing semantics.

## Evidence discipline

**Verified documentation** means an official page was read through bounded web research on 2026-12-03. It does not mean its underlying package was downloaded or its whole history enumerated. **Repository evidence** means an existing experiment recorded in STATE/RESEARCH. **Proposed** means a design to test. Unknown fields stay unknown.

The inventory grain is `product → servicing branch → architecture → build → update → package`. Implement these as linked entities, not a unique concatenated title. One update can have several KB references, architectures, revisions and downloadable files; one package object can support several products/build associations. Store Catalog update GUID/revision when actually supplied, internal package/component identities, file identity, byte count, raw package digest, source evidence digest and observation time separately. A KB is a reference, never the sole package key. Preserve applicability claims separately from observed payload membership and installed-image state.

Recommended inventory rows contain product/edition/channel, marketing version, servicing branch evidence, machine architecture, build/revision, update type/date/KB, Catalog identity/revision, package files, prerequisites, supersedence, source URL/digest/date, availability state and uncertainty. A field lacking upstream revision gets `unknown`, not a fabricated revision zero. An upstream evidence change creates a new evidence version and re-evaluation task.

## Authoritative scope seeds

The following are **inventory seeds**, not an exhaustive package inventory or a promise of supported reconstruction. Product support and historical discoverability are separate dimensions. End-of-servicing products can still be research targets.

| Product | Proposed branch seeds | Architectures to resolve per actual package | Inventory evidence / limitation |
|---|---|---|---|
| Windows 11 | 21H2/22000; 22H2/22621; 23H2/22631; 24H2/26100; 25H2/26200; 26H2/26300; separate 26H1/28000 | x64, ARM64 where supplied; embedded x86 payloads remain their actual PE architecture | Release health supplies build/update history. Current table includes 26H2 and hardware-scoped 26H1. Do not infer common reconstruction baselines from adjacent build numbers. [Windows 11 release information](https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information). |
| Windows 10 | 1507/10240, 1511/10586, 1607/14393, 1703/15063, 1709/16299, 1803/17134, 1809/17763, 1903/18362, 1909/18363, 2004/19041 through 22H2/19045; LTSC/LTSB and ESU annotations | x86, x64 and ARM64 only where product/package evidence supports them | Enumerate release tables and linked history, preserving channel/edition differences. These seeds do not establish obtainable media or every architecture for every branch. [Windows 10 release information](https://learn.microsoft.com/en-us/windows/release-health/release-information). |
| Windows Server | 2016/14393, 2019/17763, 2022/20348, 2025/26100; separately discover historical SAC and AC releases | Package-specific, initially x64 | Current primary table distinguishes LTSC and AC and supplies update histories. A shared client/server build does not prove identical payloads. [Server release information](https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info). |
| Earlier Windows/Server, Embedded/IoT, Insider, specialized editions | Separate discovery projects after contemporary feasibility | Unknown until evidenced | Deferred under existing ROADMAP, not silently included in a completeness denominator. No claim that a current release-health table covers these histories. |

Initial implementation should inventory one contemporary Windows 11 x64 branch plus one older branch, retaining current updates while backfilling. Existing 24H2 evidence is useful for comparison, but 24H2 is no longer synonymous with newest Windows. Select the initial contemporary branch explicitly at dispatch time. Keep 26H1 separate; its release page describes a device-specific release, not an ordinary in-place update from 24H2/25H2.

### Bounded known example hierarchy

| Product / branch / architecture / build / update | Package level | State and evidence |
|---|---|---|
| Windows 11 / 24H2 / x64 / build association declared in existing registry / KB5045520 Setup Dynamic Update | Existing fixed package digest and source receipts in repository experiment | Repository evidence: one package, 57 CAB records, one selected PE, partial processing. Read `RESEARCH.md` E-M1-01 and checked-in M1 evidence; do not enlarge that claim. |
| Windows 11 / 24H2 / architecture unresolved here / 26100.1742 / KB5043080 | Exact Catalog files/GUID/digests not collected in this exercise | Documentation-known checkpoint example; candidate for later bounded inventory. |
| Windows 11 / 24H2 / architecture unresolved here / 26100.2605 / KB5048667 | Target plus prior checkpoint file set unresolved here | Documentation-known post-checkpoint example; package availability needs fresh verification. [Checkpoint guidance](https://learn.microsoft.com/en-us/windows/deployment/update/catalog-checkpoint-cumulative-updates). |
| Windows 11 / 24H2 and 25H2 / architecture unresolved here / 26100.8116 and 26200.8116 / KB5079391 Preview | Availability differs by channel and time; no payload tested | Microsoft says no longer offered to new devices and names replacement KB5086672. This does **not** establish that every Catalog URL or historical payload is gone. [Withdrawal notice](https://support.microsoft.com/en-us/servicing/os/windows-11/2026/03/march-26-2026-kb5079391-os-builds-26200-8116-and-26100-8116-preview). |

## Inventory construction methodology

Proposed H0 performs bounded metadata collection, not bulk payload acquisition:

1. Freeze product/branch/architecture/date scope and access time. Collect official release tables and linked KB histories. Persist normalized factual rows and evidence references; retain permitted source responses privately where necessary. Do not redistribute page bodies by default.
2. Resolve every update into Catalog search results and detail/download metadata. Match architecture, product, package type and revision. Follow pagination; record query text, terminal page and unresolved/truncated/error states. Query title variants for Setup, SafeOS and SSU separately. Microsoft warns Dynamic Update types may require different search keywords. [Dynamic Update guidance](https://learn.microsoft.com/en-us/windows/deployment/update/media-dynamic-update).
3. Create independent package-file records. Compare file sets across KB references and product aliases before download. Content deduplication requires verified digest evidence; a similar title or URL is insufficient.
4. Extract prerequisite/checkpoint and supersedence claims from KB/Catalog metadata, recording edge source and applicability. Supersedence is not a reconstruction recipe and never deletes a historical observation.
5. Classify availability: metadata discovered, download locator supplied, bounded retrieval unattempted, retrieved/verified, unavailable at time, withdrawn by documented channel, authorization required, or unknown. Preserve failed attempts and evidence timestamps. Never infer “never existed” from an empty search.
6. Reconcile release-history and Catalog inventories in both directions. Report missing links, duplicates, revisions and unmatched product/architecture variants. Count packages only after resolving their grain. Until search coverage is demonstrated, denominators remain `unknown` and counts are lower bounds.

The [Catalog FAQ](https://www.catalog.update.microsoft.com/Faq.aspx) documents searches by title, description, product, classification and KB. It supplies no verified stable automation API contract here. Direct web opens of `Search.aspx?q=KB5043080` and `Search.aspx?q=KB5048667` returned a scripting/help fallback in this exercise. Search-engine snippets are discovery leads, not trustworthy file inventories. Do not claim a live GUID, size, URL, digest or current availability from those responses. Small parser-contract experiments must precede automation; stop on unexpected HTML, throttling or access restrictions instead of bypassing them.

Supplementary sources:

- [WUA offline scanning](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/using-wua-to-scan-for-updates-offline?tabs=powershell): a periodically revised signed security-update catalog, useful for cross-checking. It changes as updates are removed/revised; it is not a historical archive. No CAB was downloaded here.
- Release health links a Microsoft Graph Windows Updates API. Treat it as optional future discovery evidence, not a mandatory authenticated dependency. Public Microsoft pages remain the first implementation path; Graph completeness/permissions require separate examination.
- Microsoft installation media can supply baseline evidence. Public [x64](https://www.microsoft.com/en-us/software-download/windows11) and [ARM64](https://www.microsoft.com/en-us/software-download/windows11arm64) pages currently advertise 26H2; this establishes no public archive of all older releases. Record image hash, edition/index, language, architecture, servicing level and acquisition authority. Subscriber/volume-license channels are optional only; do not assume existing entitlement or require commercial credentials. Never acquire unofficial mirrors merely to fill gaps.

No Winbindex data or implementation was consulted or ingested for this plan.

## Servicing distinctions and dependency consequences

| Type | Verified meaning | Proposed processing consequence |
|---|---|---|
| Cumulative quality update | Aggregates fixes; physical representation may be differential | Inventory changed/declared components without asserting a full installed system. Reconstruct only requested identities. |
| Servicing stack update | Changes the machinery installing updates; combined SSU/LCU begins for Windows 10 2004+ at KB4601382; exceptional prerequisites can remain | Version tool capabilities and explicit SSU prerequisites. Never infer an old standalone SSU is unnecessary because current packages combine SSU/LCU. [SSU documentation](https://learn.microsoft.com/en-us/windows/deployment/update/servicing-stack-updates). |
| Setup Dynamic Update | Updates Setup files | Useful complete-payload control, weak predictor for OS LCU costs. |
| SafeOS Dynamic Update | Services recovery environment material | Separate scope from main OS and Setup; no complete installed-OS claim. |
| Driver/FOD/language/enablement package | Applicability and payload scope differ | Record exact type and language/edition constraints; defer unsupported types explicitly. Dynamic Update includes several distinct package classes. [Media servicing guidance](https://learn.microsoft.com/en-us/windows/deployment/update/media-dynamic-update). |
| Hotpatch | Separate baseline/hotpatch release history appears in current release tables | Inventory separately; do not model as an ordinary complete replacement file without evidence. Reconstruction support remains unknown. |

[Microsoft's differential design](https://learn.microsoft.com/en-us/windows/deployment/update/forward-reverse-differentials) describes forward base-to-target and reverse target-to-base transforms. Null differentials represent new/full-file material. Older express PSFs can contain several baseline alternatives. A newer target plus its **matching** reverse transform can recover a common base, followed by another forward transform. This is an opportunity, not proof that any arbitrary newest package supplies all bytes needed for all history. This exercise did not demonstrate a standalone decoder or fidelity for every generation.

[Checkpoint documentation](https://learn.microsoft.com/en-us/windows/deployment/update/catalog-checkpoint-cumulative-updates) describes Windows 11 24H2+/Server 2025+ updates with deltas relative to previous checkpoints and potentially multiple checkpoints. Catalog installation can require all earlier checkpoints. Therefore separate package installation prerequisite edges from component byte-reconstruction edges. A component might be unchanged and reuse existing material, but that requires component-specific evidence. Do not equate all-package installation ordering with a proven minimal extraction path, or assume RTM alone suffices.

Keep baseline component identity, language, architecture, branch, exact digest and transform identity on each reconstruction edge. Reject cycles and mismatched source bytes before execution. Reverse/forward edges may form a conceptual graph with opposite directions; a particular reconstruction plan must select an acyclic set of immutable byte states and transformations. Missing baselines remain visible blocked tasks, not guessed zero-filled input. Retain high-fan-out verified baselines/checkpoints under leases, while unrelated branches and architectures can run concurrently.

## Minimum-cost evidence tiers

The detailed field matrix belongs in ARCHITECTURE. Source evidence supports the following cost ordering: official release/Catalog facts; package manifests and catalogs; complete PE parsing; verified differential reconstruction; optional locator/acquisition probes. Planning implication: Stage A can be broad and provisional without reconstructing all payloads. Stage B enriches research targets and unresolved identities. A later Stage B success adds evidence without rewriting Stage A claims as if raw bytes had been seen earlier.

Manifest names, component versions and declared applicability are claims about packaged components. A manifest/catalog hash retains algorithm and transform semantics; it is not automatically raw-file SHA-256. [PE format](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format) and [Microsoft signing guidance](https://learn.microsoft.com/en-us/windows/win32/secbp/understanding-pe-signatures) explain that Authenticode hashing excludes parts of a PE. Raw identity requires hashing the entire verified file. PE timestamp and SizeOfImage form locator evidence, not unique content identity or a historical release date.

The [symbol storage format](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/symbol-storage-format) distinguishes binary and PDB lookup identifiers. A locator is not an enumeration API or an availability guarantee. PDB identity requires supported debug evidence; store only the needed name/identifier, sanitizing embedded paths. Downloaded symbol-server bytes still need validation against known raw identity; repository M1 already demonstrates why locator success cannot substitute for content verification. The [Microsoft .NET PE/COFF specification](https://github.com/dotnet/runtime/blob/main/docs/design/specs/PE-COFF.md) documents CodeView GUID/age/path fields; parser fixtures must cover actual native records rather than extrapolate every variant from managed examples.

For memory-backed CAB work, [FDICopy](https://learn.microsoft.com/en-us/windows/win32/api/fdi/nf-fdi-fdicopy) supports extraction and callbacks. This documents an API seam, not a measured streaming adapter for current code. Native `expand.exe`, CAB FDI, WIM/DISM and PSF/PA formats need separate measured capability rows. Output streaming can avoid materializing selected files, yet compressed block layout can still require decoding preceding content. No savings ratio is assumed.

## GitHub division and service constraints

**Recommendation:** standalone local worker for expensive history; GitHub-hosted jobs for repository CI, small explicit ingestion budgets, independent metadata checks, deterministic shard builds and separately gated publication. Do not register this workstation as a runner. GitHub's [security guidance](https://docs.github.com/en/actions/reference/security/secure-use) warns that public-repository contributions can compromise self-hosted environments. Avoid exposing the user's desktop, other files and credentials to workflow execution. A standalone worker must still run only reviewed pinned code and treat packages as hostile.

The current [runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) lists standard public Windows x64 runners as 4 CPUs, 16 GB RAM and 14 GB SSD, with a fresh VM per ordinary job. [Actions limits](https://docs.github.com/en/actions/reference/limits) give a six-hour hosted job cap and changing concurrency limits. These are platform limits, not safe ingestion budgets or guaranteed free scratch space. Check actual free space at runtime and reserve headroom for OS/tools. Proposed incremental jobs should start at one package/one worker with a much smaller wall-time budget, then increase only after measured proof.

[Additional product terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features), effective August 27, 2026, restrict unrelated hosted computation, disproportionate burden and excessive public use. The [Acceptable Use Policies](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies) also restrict excessive automated bulk activity and allow service restriction. “Free and unlimited” standard public-runner pricing does not establish an unlimited backfill entitlement. Dataset construction supports this repository's software, but this plan does not claim GitHub approved its eventual volume. Keep heavy work local; monitor minutes/storage/traffic, bound every job and seek platform clarification if future usage becomes substantial. Never evade limits through extra repositories/accounts.

Future scheduled discovery requires separate authorization and operational proof; existing manual-only controls stay unchanged. Coalesce update discoveries into bounded batches, avoid repeated unchanged downloads, publish metadata through the accepted release/attestation gates and keep proprietary bytes out of artifacts, caches and logs. A hosted attestation proves a specified workflow handled inputs; it does not retroactively prove the maintainer's local parsing or upstream source rights.

## Rights and remaining experiments

The Catalog FAQ links its Terms of Use to `https://go.microsoft.com/fwlink/?linkid=9482`; following it again resolved to [Microsoft copyright guidance](https://www.microsoft.com/en-us/legal/intellectualproperty/copyright), consistent with existing E-M4-09. That redirect is not a field redistribution license. No new legal clearance is inferred. Apply existing LIC-001/ADR-019, field review and M4 publication eligibility requirements. Local research feasibility and public redistribution approval remain separate.

Smallest unresolved experiments, all requiring their own bounded dispatch where payloads/network work are involved:

1. Metadata-only Catalog parser proof: two known KBs, all returned architecture/file variants, fixed request/page/response-byte caps; compare manual official evidence. Stop on truncation or terms/access ambiguity.
2. Compare manifest-only versus complete PE fields in existing local M1 bytes, then one medium package. Measure which targets remain unresolved; do not guess hashes.
3. One checkpoint chain (KB5043080/KB5048667 candidate): verify present files/digests and native decoder baseline requirements. Compare selected-component reconstruction with image servicing only if separately authorized; never service the host OS.
4. One older differential generation and one contemporary branch: prove exact reconstruction with independently expected bytes/digests, or classify unsupported. Decoder success without independent identity validation is insufficient.
5. One repeated baseline/cache test: demonstrate lower download/reconstruction cost, active-reference eviction refusal and crash recovery before wider retention decisions.

No package-count or historical-byte estimate is asserted here. H0 should produce a machine-readable lower-bound inventory and a completeness audit. Only then can benchmark strata be weighted credibly. The source URLs above were accessed 2026-12-03; source descriptions are documentation observations, not permanent upstream contracts. Actual package evidence must add exact response/metadata hashes, tool versions and bounded retrieval outcomes at execution time.
