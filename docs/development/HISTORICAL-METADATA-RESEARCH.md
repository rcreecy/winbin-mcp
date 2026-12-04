# Bounded Microsoft metadata research campaign

Status: prepared before execution at source `f17fb98`. This campaign is a finite Microsoft-origin documentation read, not a Catalog script retry, payload download, or package acquisition.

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

## Explicit exclusions

The campaign does not replay `DownloadDialog.js?7`/`CommonTypes.js?7`, does not fetch Catalog payload locators, does not infer a POST body, and does not use third-party binary indexes. If a documented WUA interface requires local COM/service access rather than a public GET, record that as an operator-assisted procedure instead of widening network scope.
