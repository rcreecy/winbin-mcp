# Held-out Catalog follow-up

The authorized two-GET observation on `a3468f22` produced one explicit x64 Windows 11 23H2 row for KB5041585. Offline replay of the retained release-history response selected the Windows 10 22H2 servicing row for August 13, 2024, KB5041580 and build 19045.4780. The observation authorizes no further requests. [Retained capture and projection](https://github.com/rcreecy/winbin-mcp/pull/195)

| Profile | Fixed input | Expected declaration |
|---|---|---|
| `node dist/scripts/historical-contract-capture.js --live-catalog-client-23h2-lcu` | One POST to the existing Catalog DownloadDialog for update `303d0d14-506a-4edb-8462-71ef4eb747ca` | Package-file declarations under the existing delivery URL and digest policy. The 159-byte form binds SHA-256 `8bc4bd62165c0c714ff1d922479b0e8781357bef2104405b81d7a4a6cc455ab3`. |
| `node dist/scripts/h0-capture.js --live-windows10-search` | One GET of the exact Microsoft Catalog search for `KB5041580` | Update rows with explicitly declared architecture and product. Preserve unknown file inventory and revision. |

Each profile allows at most one request, 2 MiB and 30 seconds. Both require separate authorization on reviewed, verified source. They never retry, follow redirects, evaluate returned code or request package files. A failed or uncertain capture stays private and consumes that attempt.

Replay an existing complete Windows 10 capture with `node dist/scripts/h0-reconcile.js --offline --windows10-search --capture <revision>`. It binds the exact URL, response bytes and selected KB. Any Catalog update ID is a declaration. Installed applicability, payload bytes, and artifact continuity require their own evidence.

The separately authorized KB5041585 POST at `2e76fbb` returned HTTP 200, with one declared x64 MSU in 40,752 response bytes. The body and file locator remain private. No package request was made. Two offline projections matched and refused a substituted response digest or update ID. The earlier retained search row for the same update ID separately declares 768,099,976 bytes. The declaration POST provides no per-file size. Verified package bytes, acquisition authority and an admitted sample remain outstanding. [KB5041585 declaration receipt](../evidence/historical-h3-kb5041585-declaration-2026-12-12.json)
