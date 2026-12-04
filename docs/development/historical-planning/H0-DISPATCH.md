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

Prepared locally before the intelligence planning amendment; live capture has **not** run. `historical-inventory.ts` validates/reconciles bounded declarative records but is not a production historical schema or HTML parser. The capture command stores private entities/receipts only; it does not populate the schema or establish H0 completeness. `npm run check` passed371/371 including22 preparation tests; after the final direct-agent hardening, build and all22 focused tests passed again. Independent read-only review found an environment-proxy-agent risk before any commit/live execution; explicit `agent:false` plus its regression assertion repaired it. No outstanding blocker was reported within this prepared slice; actual native endpoint behavior and offline HTML extraction remain unverified. This preparation does not implement any downstream intelligence capability.
