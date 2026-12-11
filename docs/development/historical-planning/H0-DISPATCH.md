# H0 metadata pilot: frozen first dispatch

Authorization: maintainer `Proceed` following the planning executive report authorizes H0's metadata-only pilot within 40 GETs, 10 MiB response bodies and 15 minutes. It does not authorize packages, binaries, benchmarks, schedules, settings, signing or publication. Requirements: IDX-001–003, IDN-001–003, COV-001, SEC-001–002, VER-001 and LIC-001.

The first dispatch is a smaller **six-GET subset**, frozen before execution in `src/historical-source.ts`. No retries, redirects, authentication, cookies, POSTs, DownloadDialog, package URLs or dynamic follow-up requests. Each response is at most 2 MiB; aggregate limit is 10 MiB; each DNS/request lifetime is at most 30 seconds within a 15-minute overall deadline. Only public pinned IPv4 is used. An error stops the dispatch; unused authorization does not trigger additional discovery. Application byte accounting excludes TLS/HTTP overhead and may include one over-limit network chunk on a refused response; no over-limit entity is retained as successful evidence.

Exact URLs/query list:

1. `https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information`
2. `https://learn.microsoft.com/en-us/windows/deployment/update/catalog-checkpoint-cumulative-updates`
3. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5043080`
4. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5048667`
5. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5045520`
6. `https://www.catalog.update.microsoft.com/Search.aspx?q=2026-11%20Windows%2011%20Version%2025H2%20x64`

Scope: Windows 11 25H2 x64 November 2026 metadata comparison with documented 24H2 checkpoint examples (KB5043080 September 2024, KB5048667 December 2024) and the existing Setup DU control KB5045520. The broad release page supplies context; parsing is restricted to declared pilot scope. This is not an exhaustive date-range or architecture inventory. Search results are update entries, not package files. A missing result or scripting fallback is unknown/unsupported, never proof of no updates. Package file sets, digests and obtainability remain unresolved unless independently observed.

Capture command, after clean source commit and build:

```powershell
node dist/scripts/h0-capture.js --live-metadata
```

Private immutable-by-policy capture directory: ignored `.local/h0/<source-revision>`; preexisting directory refuses rerun. `dispatch.json` is written before the first request. Bodies remain private. Portable evidence includes source revision, response digests/counts/times, safe outcomes and later parser/reconciliation evidence. No raw HTML, upstream prose dumps or new data releases are committed. Offline parsing may be corrected/replayed without any further GET. Completeness remains partial until source layout, pagination and cross-source reconciliation are demonstrated.

Stop after capture, offline reconciliation, validation and review. If access restrictions, layout changes, pagination or field ambiguity prevent a trustworthy inventory, record the exact blocker and smallest next experiment. Do not change access methods or download payloads to make this pilot succeed.

## Preparation status

Prepared locally before the intelligence planning amendment. Preparation check passed371/371 including22 tests; after direct-agent hardening, build and22 focused tests passed again. Independent review repaired an environment-proxy-agent risk before live execution (`agent:false` plus regression assertion). The subsequent authorized capture and offline extraction below do not implement downstream intelligence or a production historical ledger.

## First dispatch outcome — 2026-12-04 UTC

Executed once from clean `3e4d554a579e16d66ce24123e9444ed24cdfc032`: six fixed GETs,504,112 successful HTML response-body bytes,1,332 ms capture elapsed, zero redirects/retries/payload downloads/remote mutations. All six raw body hashes and lengths were independently checked offline. Raw HTML and normalized declarations stay private under ignored `.local/h0`; portable evidence records hashes, source/parser identities, counts and limitations, not page bodies or upstream description dumps.

Offline parser/reconciler now handles the observed standard release-history and Catalog result-table layouts, with strict body binding, row identities/counts, localized explicit architecture tokens and pagination. It never executes scripts or follows links. Inert comments/raw-text regions and attribute text cannot become results; unknown layouts/encoding yield explicit unsupported outcomes. Catalog `originalSize` is not treated as a package size; `Last Updated` is not a release date. A missing field is not a negative fact.

| Source | Parsed result / limitation |
|---|---|
| Release history | Three selected standard-history assertions:24H2 KB5048667/build26100.2605;25H2 November2026 KB5132057/build26200.10075 andKB5132061/build26200.9974. No selected history row forKB5043080 orKB5045520; no nonexistence inference. Hotpatch calendars excluded. |
| Checkpoint guidance | Captured as context; dependency relationships not automatically extracted. No verified minimal reconstruction path. |
| Each of three KB searches | Three Catalog update entries each, advertised page1of1. Nine entries total, retaining product/architecture variants and unknown upstream revision. No package files or availability established. |
| Broad25H2 query | First25of681 advertised entries, page1of28; all25 observed first-page rows are classified as drivers. Truncated, unsuitable as proof of November x64 quality-update coverage. No pagination/POST/other queries executed. |

Combined private normalized inventory: three release assertions and34 distinct Catalog update identities, including25 broad-query driver matches outside the intended quality-update selection. All34 package file sets and upstream revisions remain unknown; package/artifact counts and historical denominator are not inferred. KB5048667 links to three candidate update identities, not one package or installed state. The two selected contemporary KBs have no matching Catalog rows in this captured first page and remain explicit reconciliation gaps.

**H0 remains partial.** The fixed six-request dispatch is complete, not permission to spend the unused40-request ceiling automatically. No full historical inventory, package identity proof or benchmark gate passed. Parser and normalized-output replay can continue offline without re-fetching the pages. A source-code/compiled-module receipt distinguishes capture revision, executed parser/schema module hashes, Node/lock identity and normalized output digest; a source hash alone is not claimed to prove executed bytes.

[Portable proof](../evidence/h0-metadata-pilot.json) binds the original clean capture to two clean `d40acde82d33ef2674b434414f153805a4f32905` offline replays. Both produce normalized SHA-256 `d794a8ad70b97b41cbc44ae2c7ccadec9e1c8538f28616e7de5f2f15f26faf28` over36,639 private JSON bytes; parser bundle SHA-256 `c55a1c430b07462d37e4af5d4232422dc9c85b3e788f968d4832d0fe5f08730c` binds executed JS modules, Node and lockfile. Full local check passed382/382 tests, zero failures/skips. Independent review verified six body hashes/counts and ran11/11 parser tests. No genuine published-data or full historical-coverage acceptance is inferred.

Offline replay command:

```powershell
node dist/scripts/h0-reconcile.js --offline --capture 3e4d554a579e16d66ce24123e9444ed24cdfc032
```

## Authorized metadata follow-up — four-GET capture complete

Maintainer explicitly answered “Authorized, proceed” to this exact four-GET proposal. Four fixed GETs, at most2MiB each/8MiB aggregate,30seconds per request/15minutes overall; same direct public-IPv4/no-credentials/no-redirect/no-retry policy. Separate profile/opt-in `node dist/scripts/h0-capture.js --live-followup` preserves the completed original six-GET experiment. New private receipt root is `.local/h0-followup/<source-revision>`; existing/uncertain state refuses replay. No package/DownloadDialog/POST or publication:

1. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5132057`
2. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5132061`
3. `https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=8cea1349-3ff8-4482-af64-9db80cb71ffb`
4. `https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=4e985229-0105-412d-b51f-375761b88d42`

Purpose: replace the broad query with exact contemporary KB searches and inspect the two observed Windows11/x64 checkpoint-related update detail records. Search/architecture matching is still provisional source evidence. Detail pages may not expose downloadable file identities; do not promise that four GETs will resolve that gap. Stop and record unsupported/partial evidence rather than adding POSTs or downloads.

Execution: one clean `65886d3a0301bb31692ae3be6c602b17875c63f6` capture made exactly four GETs,253,728 HTML response-body bytes,21,246ms elapsed; no retries, redirects, authentication, POSTs, package download, signing or remote mutation. The requests finished at2026-12-04T06:06:11.954Z. Raw HTML remains private. Independent review checked all four hashes/lengths offline; no packet/account-wide audit is claimed.

| Captured evidence | Outcome and limits |
|---|---|
| KB5132057 search | Four update entries, advertised4of4/page1of1. Links the earlier25H2/build26200.10075 release assertion to four candidates. |
| KB5132061 search | Six update entries, advertised6of6/page1of1. Links the earlier25H2/build26200.9974 release assertion to six candidates. |
| Two selected detail records | Independently observed page GUID, titleKB and structuredKB/product match the requests and prior selection. Structured architecture is `n/a`; title-declared x64 is kept separately. No PE architecture verification. |
| Detail size/date | Displayed509.0MB and1018.0MB are aggregate update declarations; Last Modified remains raw metadata, never package-file size or release date. No download/storage forecast from these numbers. |
| Servicing relationships/files | Supersedence sections present but not normalized as dependencies; no reconstruction path. No downloadable file inventory, file digests, upstream revision or payload availability established. |

Follow-up private inventory has12 update identities (ten search entries plus two detail subjects). Hash-bound comparison with the original proven private inventory yields three release assertions and44 distinct update identities. The two detail subjects already existed in the original capture; they add assertions, not new content/package identities. All44 file sets/revisions/availability remain unresolved. Two raw title differences are retained as variants; localization can explain them, so these are not asserted semantic contradictions.

[Portable follow-up proof](../evidence/h0-metadata-followup.json) binds the clean capture to two clean8759c6e09682de49ccb7685999b2cf045a7bbc19 offline replays. Both normalized outputs are66,174 bytes/SHA256 `9afb9a9f1a63b8161a54d52cc02a33e3c63474fc153c7b56db62bef815309b0a`, with parser bundleSHA256 `5a9f3451e2e196bec19764b057eb1e6711b681f098000933dca4cee6b3e41514`. Full local check passed388/388. Independent review recomputed body/module/source/lock/bundle/capture and exact base/output hashes, confirmed44 identities/three releases/candidate counts4and6, and ran final16/16 parser tests. No network or writes were performed by that review. Rights review and publication approval remain unresolved.

Offline follow-up command (reads the prior proven private baseline as an exact digest-bound input; no re-fetch):

```powershell
node dist/scripts/h0-reconcile.js --offline --followup --capture 65886d3a0301bb31692ae3be6c602b17875c63f6
```

H0 is still partial. The authorized four requests are complete and not replay permission. Package-file discovery/integrity, normalized servicing relationships, representative payload/reconstruction benchmarks and V-HIST-01 remain open. Do not automatically POST to DownloadDialog, follow supersedence links or acquire binaries. Next useful work is to inspect the already captured relationship/source evidence offline and prepare a concrete bounded file-list metadata proof if needed; any new live method/budget requires its own scope.

## Proposed held-out source discovery

The retained Windows 11 release-history body has SHA-256 `8c567d2076814fd777134b971b045f25d805f403413841dadb23495ade99e78d`. Its standard Windows 11 23H2 table has a Windows build `22631.4037` row for KB5041585 dated 2024-08-13. The row selects a pre-checkpoint servicing candidate. The exact x64 Catalog update identity and file declaration remain open.

The `--live-held-out` profile proposes two fixed GETs in order. It stops on the first failure and follows no redirects or links. Each response is limited to 2 MiB and 30 seconds, with 4 MiB and 60 seconds overall.

1. `https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041585` supplies candidate Catalog identities for the selected historical KB. The offline parser records explicit row architecture and title and preserves unknown package files and revision.
2. `https://learn.microsoft.com/en-us/windows/release-health/release-information` supplies authoritative Windows 10 release history for 22H2 candidate selection. The offline parser selects one date-bound 22H2 servicing row when the observed standard history table validates.

Run `node dist/scripts/h0-capture.js --live-held-out` only after separate authorization and verified source integration. `node dist/scripts/h0-reconcile.js --offline --held-out --capture <revision>` replays a complete capture privately. A partial, unexpected-layout, or throttled capture requires review before any follow-up. Package declarations and acquisition remain separately authorized.

The authorized capture on `a3468f22` made two GETs and retained 386,022 bytes privately. The KB5041585 Catalog page yielded four update identities. The explicit Windows 11 23H2 x64 row identifies `303d0d14-506a-4edb-8462-71ef4eb747ca`. Offline parsing of the Windows 10 standard history table identified Windows 10 22H2 build `19045.4780`, KB5041580, dated August 13, 2024. Two offline runs produced the same normalized digest. The Windows 10 Catalog update identity, both file lists, artifact continuity and package acquisition remain separate. This authorization was consumed. [Held-out metadata receipt](../evidence/historical-h3-held-out-sources-2026-12-11.json)
