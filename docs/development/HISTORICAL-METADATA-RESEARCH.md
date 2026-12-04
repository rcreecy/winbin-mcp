# Bounded Microsoft metadata research campaign

Status: prepared before execution at source `f17fb98`; source preparation committed at `fa1c0a1`. This campaign is a finite Microsoft-origin documentation read, not a Catalog script retry, payload download, or package acquisition.

## Envelope

- At most 10 serial HTTPS GETs from the fixed list below; no retries or automatic continuation.
- At most 2 MiB per response, 12 MiB aggregate, 30 seconds per request, 15 minutes overall.
- Public Microsoft-origin HTTPS only; no credentials, cookies, redirects, code evaluation, POST, mutation, installation, or package payload.
- A failed endpoint stops this campaign attempt. No unused capacity is a requirement to issue another request.
- Raw bodies remain private under `.local/historical-research/<source>`. Public evidence contains only fixed URLs, receipts, hashes, and bounded extracted observations.

## Fixed sources and expected evidence

| URL | Primary-source justification | Expected evidence |
|---|---|---|
| `https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdate-properties` | WUA `IUpdate` contract | Whether `DownloadContents`, identity, KB, size and applicability are documented properties |
| `https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatedownloadcontent-properties` | WUA content interface | Documented download-content fields and whether size/digest are exposed |
| `https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatedownloadcontent` | WUA interface overview | Supported interface boundary and client/runtime scope |
| `https://learn.microsoft.com/en-us/windows/desktop/api/Wuapi/nf-wuapi-iupdatedownloadcontent-get_downloadurl` | Microsoft API reference | Exact meaning of `DownloadUrl`; no payload request |
| `https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/1ff68683-b0a6-4c1a-9044-38ad18abf720` | Microsoft Open Specifications | Protocol-level `DownloadContents` result semantics |
| `https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/52da3a07-e6a5-45c4-8d81-2209a52ced6f` | Microsoft Open Specifications abstract model | `MaxDownloadSize` and content metadata semantics |
| `https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatesearcher-properties` | WUA search contract | Search scope/service selection and online/offline behavior |
| `https://learn.microsoft.com/en-us/windows/win32/wua_sdk/interfaces` | Microsoft WUA interface index | Availability of content collections and result interfaces |
| `https://learn.microsoft.com/en-us/windows/deployment/update/psfxwhitepaper` | Microsoft servicing documentation | Package metadata/content-manifest relationship and limits of aggregate package size |
| `https://learn.microsoft.com/en-us/windows/deployment/update/how-windows-update-works` | Microsoft servicing documentation | Where update metadata is used and what it does not establish about file identity |

These sources can establish supported metadata semantics. They are not assumed to expose historical Catalog records, exact file digests, or a permitted file-list request. Any unresolved package identity remains unresolved after the campaign.

The first execution at `fa1c0a1` wrote the first two bodies, then stopped before durable failure reporting at the third location because the new research URL was absent from the existing sanitized receipt allowlist. No body was written for that location; the private lock and partial files are preserved. The allowlist/reporting defect is repaired at the next source checkpoint. A fixed tail profile excludes all three reached locations and is the only remaining campaign execution planned; it is not a retry or continuation of an uncertain URL.

The repaired source `9a08aa2` executed that disjoint tail once. Its first fixed URL, `https://learn.microsoft.com/en-us/windows/desktop/api/Wuapi/nf-wuapi-iupdatedownloadcontent-get_downloadurl`, returned an observed HTTP 301. Redirects are forbidden, so the attempt stopped after one request, zero body bytes and 440 ms; the remaining six locations were not attempted. No retry, credential, cookie, POST, code evaluation or package request occurred. The bounded public receipt is [historical-metadata-research.json](evidence/historical-metadata-research.json); private bodies and dispatch state remain under `.local/historical-research/`. The campaign is intentionally not continued with unused capacity.

The two successful documentation bodies support an operator-assisted WUA research path and document content/download interfaces, but do not establish historical Catalog file identities, locators, sizes, digest semantics or prerequisite closure. No new package-file assertion was obtained; existing 44 Catalog update identities remain unresolved at the package-file level.

## Explicit exclusions

The campaign does not replay `DownloadDialog.js?7`/`CommonTypes.js?7`, does not fetch Catalog payload locators, does not infer a POST body, and does not use third-party binary indexes. If a documented WUA interface requires local COM/service access rather than a public GET, record that as an operator-assisted procedure instead of widening network scope.
