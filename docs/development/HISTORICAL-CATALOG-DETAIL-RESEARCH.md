# Bounded Catalog detail research

Status: prepared, not executed. This is a three-request subset of the maintainer-authorized 24-GET Microsoft metadata campaign. It uses the existing fixed HTTPS metadata transport and ordinary `ScopedViewInline.aspx` GETs only; it does not replay any H0 or prior detail location.

## Frozen scope

The selected identities are already present in private primary-source H0 evidence, but their detail pages were not previously requested:

- `fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef` — KB5043080, Microsoft server operating system version 24H2, x64.
- `9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef` — KB5048667, Microsoft server operating system version 24H2, x64.
- `936e11a3-ab06-481f-83e2-a1a5cfdd5bab` — KB5045520, Setup Dynamic Update for Microsoft server operating system version 24H2, x64.

The exact locations are frozen in `historicalCatalogDetailResearchUrls` in `src/historical-source.ts`. The source justification is the existing Microsoft Catalog identity assertion for each update; no filename, revision, package size or file availability is inferred from that assertion.

## Bounds and expected evidence

`--live-catalog-detail-research` permits exactly three serial GETs, at most 2 MiB per response, 6 MiB aggregate, 30 seconds per request and five minutes overall. The transport sends no credentials or cookies, follows no redirects, retries no request, evaluates no upstream code and refuses non-public DNS. Bodies remain private under ignored `.local/historical-catalog-detail-research/<sourceRevision>/`.

The expected result is bounded HTML source evidence that may confirm or reject the selected update identity and expose typed detail-page fields. A detail page is not a package-file assertion: update-level size, a locator, a Catalog GUID or a filename alone cannot establish raw-file identity, digest semantics, prerequisite closure or historical component continuity. No DownloadDialog POST, locator dereference, package download, payload staging, execution or publication is in scope. A failed or ambiguous request stops the profile; no continuation or replay is authorized.
