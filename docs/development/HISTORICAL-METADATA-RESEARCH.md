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

## WUA/Open Specifications follow-up

After the earlier campaign stopped at its disjoint tail, the reviewed fixed WUA profile made exactly two serial Microsoft-origin GETs at clean source `eed41fc9eaf86ff9c0ce9c0c95e6781f93de76c6`. Both returned HTTP 200 HTML bodies: 36,845 bytes (`daed7978542c51b018161af1c1653fa0846079d04c3a7e46b7cc971cca5814a5`) and 45,310 bytes (`41990de3bb0d40f7aeff0b107635ec9b232b27ff02ed99cccb93bae237ddbb36`). The bounded transfer totaled 82,155 bytes in 618 ms under the two-request/2 MiB/90-second envelope. No redirect, retry, credential, cookie, POST, evaluation, package request or mutation occurred. Portable receipts and limitations are in [historical-wua-research.json](evidence/historical-wua-research.json); raw bodies remain private under the revision-bound ignored journal.

The captured Open Specifications describe `IUpdate::DownloadContents` as returning a collection of download content URLs for an update and describe `MaxDownloadSize` as the maximum download size of the update in bytes. This supports an operator-assisted WUA path for update-level content locators and aggregate size semantics, but does not provide an individual package-file identity, file-specific size or digest, prerequisite closure, historical availability or Catalog assertion. Package-file assertions remain zero across the 44 discovered update identities.

The two successful documentation bodies support an operator-assisted WUA research path and document content/download interfaces, but do not establish historical Catalog file identities, locators, sizes, digest semantics or prerequisite closure. No new package-file assertion was obtained; existing 44 Catalog update identities remain unresolved at the package-file level.

## Operator-assisted follow-up (prepared, not executed)

The next legitimate alternative is a local, read-only Windows Update Agent observation rather than another Catalog HTTP probe. [HISTORICAL-WUA-PROCEDURE.md](HISTORICAL-WUA-PROCEDURE.md) fixes the input to a reviewed `UpdateID`/`RevisionNumber` pair, bounds one search session and one exact match, reads only `DownloadContents`, `DownloadUrl`, `MinDownloadSize` and `MaxDownloadSize`, and forbids URL dereferencing, package acquisition, service changes, retries and execution. It records full locators only in a private operator result and emits redacted locator metadata for public evidence.

The procedure is not executed in this checkpoint. It cannot establish individual package-file identity, file-specific size or digest, prerequisite closure or historical availability; `MaxDownloadSize` remains update-level metadata. A future run requires an exact reviewed identity/revision input and separate operator evidence handling. Until then, the 44 discovered Catalog identities retain zero package-file assertions.

## Explicit exclusions

The campaign does not replay `DownloadDialog.js?7`/`CommonTypes.js?7`, does not fetch Catalog payload locators, does not infer a POST body, and does not use third-party binary indexes. If a documented WUA interface requires local COM/service access rather than a public GET, record that as an operator-assisted procedure instead of widening network scope.
