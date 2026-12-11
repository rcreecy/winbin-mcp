# Bounded Catalog detail research

## Exact Server Setup DU predecessor proposal

The retained Server KB5045520 update `936e11a3-ab06-481f-83e2-a1a5cfdd5bab` still lacks an exact file declaration. A separate profile prepares one fixed `DownloadDialog.aspx` form POST for this identifier. The form has 159 bytes and SHA-256 `2faee3a87682b976c132d12701bfe9f61276ecca912ccc5b5c2a6735730239eb`. The transport enforces the frozen method, URL and body before DNS. It allows up to 2 MiB and 30 seconds, with no redirects, retries, credentials, cookie use, upstream evaluation or package retrieval.

`node dist/scripts/historical-contract-capture.js --live-catalog-server-baseline` requires separate exact execution authorization. It would retain private evidence under `.local/historical-catalog-server-baseline/<sourceRevision>/`. The response may supply a declared locator and digest for separate review. Package acquisition, installed Server applicability and continuity remain separate gates. Only mocked tests have exercised the proposed profile.

## Exact Server cumulative-update file declaration proposals

The retained KB5043080 Server detail names the exact KB5048667 Server Catalog ID in its replacement section. The retained KB5048667 detail also lists KB5043080 by Server title. Both detail pages lack file declarations. The two profiles below prepare separately authorized one-shot declarations to check whether those Server updates name the exact already retained checkpoint and successor packages.

| Profile | Catalog update ID | 159-byte request body SHA-256 |
|---|---|---|
| `--live-catalog-server-checkpoint-lcu` | `fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef` | `598ee716bcf5a891c32694de4d32267ca8e450d9790ce3f1c8b9bae6b6135ab8` |
| `--live-catalog-server-successor-lcu` | `9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef` | `2d99ddec7a6889bb45c9e60474fd8557119e60b50ac3a63d6a10998a31c73723` |

Each profile accepts one exact form POST to the existing `DownloadDialog.aspx` endpoint with a 2 MiB response cap and 30-second deadline. Each binds its own method, body and private capture root. The profiles use the existing refusal of redirects, retries, credentials, cookies and returned locator dereferences. The CLI accepts one profile per invocation. The separately authorized run of each profile returned HTTP 200. KB5043080 declared its checkpoint MSU. KB5048667 declared both the checkpoint and successor MSUs. All declared digests matched the already retained files, and both captures recorded zero package downloads. [Redacted declarations and reconstruction replay](evidence/historical-h3-server-lcu-declarations-2026-12-11.json)

The bounded response parser accepts an MSU declaration only for these two update IDs under the existing fixed Microsoft delivery origin. Legacy CAB profiles retain their file-shape check. If projection rejects a received body, the capture retains its HTTP status, digest and size separately from the typed projection failure.

## Retained detail GET campaign

Status: executed once and replayed offline. This is a three-request subset of the maintainer-authorized 24-GET Microsoft metadata campaign. It uses the existing fixed HTTPS metadata transport and ordinary `ScopedViewInline.aspx` GETs only; it did not replay any H0 or prior detail location.

## Frozen scope

The selected identities are already present in private primary-source H0 evidence, but their detail pages were not previously requested:

- `fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef` — KB5043080, Microsoft server operating system version 24H2, x64.
- `9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef` — KB5048667, Microsoft server operating system version 24H2, x64.
- `936e11a3-ab06-481f-83e2-a1a5cfdd5bab` — KB5045520, Setup Dynamic Update for Microsoft server operating system version 24H2, x64.

The exact locations are frozen in `historicalCatalogDetailResearchUrls` in `src/historical-source.ts`. The source justification is the existing Microsoft Catalog identity assertion for each update; no filename, revision, package size or file availability is inferred from that assertion.

## Bounds and expected evidence

`--live-catalog-detail-research` permits exactly three serial GETs, at most 2 MiB per response, 6 MiB aggregate, 30 seconds per request and five minutes overall. The transport sends no credentials or cookies, follows no redirects, retries no request, evaluates no upstream code and refuses non-public DNS. Bodies remain private under ignored `.local/historical-catalog-detail-research/<sourceRevision>/`.

The expected result is bounded HTML source evidence that may confirm or reject the selected update identity and expose typed detail-page fields. A detail page is not a package-file assertion: update-level size, a locator, a Catalog GUID or a filename alone cannot establish raw-file identity, digest semantics, prerequisite closure or historical component continuity. No DownloadDialog POST, locator dereference, package download, payload staging, execution or publication is in scope. A failed or ambiguous request stops the profile; no continuation or replay is authorized.

## Observed result

The fixed profile ran once from merged source `5c2912c27ea2488da43ac826bbe7a724e5cf14c5`. All three GETs returned HTTP 200 HTML bodies: 48,985 bytes (`c7d5192191a0764aea39568d00939f7b787ac986d70fc6bb4d744949bc517859`), 48,418 bytes (`1b7555d8f17db618d0f7f51ea310b1c26637ec0c99c5cb0b9b3c8f3ee0851bc1`) and 34,755 bytes (`defa55383921a2cbc3b422c77274babe7f43c9efaa2bc2914e00a6fa0781b77e`), totaling 132,158 application response bytes in 17,518 ms. No failure, redirect, retry, credential, POST, locator or package request occurred.

Offline replay of the private capture on clean parser/reconciler source `60081153365bcabd7a9141d6a303971a3108b10e` parsed three exact update identities and detail fields: title architecture `x64`, dates `11/1/2024`, `12/10/2024`, `11/1/2024`, and update-level declared sizes `509.0 MB`, `1018.0 MB`, `8.9 MB`. The normalized private inventory digest is `d4dc9b694c68a18c3e063ff1469dd8ff7212a446fbe53f9cabcea9e67ead5a54` (6,513 bytes); report SHA-256 is `79a3ac4ec6b25d9bede4e92f6abb48cf3e6afac1a6bfc1b11ed6db123ae123e8`. The detail parser records `revision: null`, `packageFiles: null`, and no package-file assertions. Update-level sizes/dates and title architecture are not raw-file identity, file size, digest, prerequisite or historical component continuity.

## Windows 11 24H2 ARM64 Setup Dynamic Update

The retained H0 Catalog response named Windows 11 24H2 ARM64 Setup Dynamic Update KB5045520 with update ID `dd8a6bc2-a4b4-477e-8b8f-4a7f0c547fd1`. The 57,211-byte response rechecked at SHA-256 `5ed40bce22c1f1cadd2dc0d2e3b75cef6d5f189c9f83dadf7a164b7dd22b9f8f`. The approved capture receipt is `31ec3e18d3cf167e565d3afb2085d73de9b9ecdccc7eb1d20af8ea7ab6fd4ef4`. It identifies one exact Catalog update and leaves its package-file inventory unknown.

The `--live-catalog-arm64-setup-du` profile binds that update ID and the exact 159-byte form SHA-256 `53a84930015bc82adb9b4d759308e823c228338b40efed2a5f9aca38ff575c90`. It permits one metadata POST to the existing Microsoft Catalog endpoint, up to 2 MiB and 30 seconds. The existing CAB declaration projector applies, and each response stays private under `.local/historical-catalog-arm64-setup-du/<sourceRevision>/`. A live invocation requires separate authorization after exact review and CI. Package acquisition and the ARM64 held-out verification require their own evidence.
