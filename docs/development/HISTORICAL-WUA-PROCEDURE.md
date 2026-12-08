# Operator-assisted WUA metadata procedure

Status: prepared, not executed. This document describes a bounded local observation for a Windows operator. It is not a runtime dependency, a hosted worker, a Catalog automation contract or permission to acquire package bytes.

## Purpose and evidence boundary

The Microsoft Open Specifications evidence captured by E-HIST-19 establishes that `IUpdate::DownloadContents` exposes a collection of download-content URLs and that `MaxDownloadSize` is an update-level size value. The Microsoft WUA interfaces also expose an update identity and revision and an `IUpdateDownloadContent::DownloadUrl` property. Those contracts justify a local, operator-assisted metadata observation, but they do not establish historical Catalog availability, individual package-file identity, file-specific size, a raw-file digest or prerequisite closure.

Primary references:

- [IUpdate properties](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdate-properties)
- [IUpdateDownloadContent properties](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatedownloadcontent-properties)
- [IUpdateDownloadContent::DownloadUrl](https://learn.microsoft.com/en-us/windows/desktop/api/Wuapi/nf-wuapi-iupdatedownloadcontent-get_downloadurl)
- [IUpdateSearcher properties](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatesearcher-properties)
- [WUA interfaces](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/interfaces)
- [MS-UAMG `DownloadContents`](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/1ff68683-b0a6-4c1a-9044-38ad18abf720)
- [MS-UAMG update content size semantics](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/52da3a07-e6a5-45c4-8d81-2209a52ced6f)

The procedure must start with an exact Microsoft update identity (`UpdateID`, a GUID) and `RevisionNumber` supplied by an already reviewed primary-source record. A KB title, filename, timestamp, URL or guessed revision is not an acceptable substitute. If no exact pair is available, record `no-authorized-input` and stop.

## Bounded read-only operation

Run once on a Windows host with the installed Windows Update Agent COM interfaces. The operator must use the default local WUA session, set and read back the documented `IUpdateSearcher::Online` and `CanAutomaticallyUpgradeService` properties as `false`, and use the documented `IUpdateSearcher::Search` criteria for the exact supplied update ID. This pins the observation to the local/offline WUA source, prevents automatic service-upgrade behavior and gives it a zero-network budget; do not fall back to an online search when the exact criteria or offline source are unsupported. Record the selected search scope/service without changing service configuration.

1. Start a dedicated child process under an operator supervisor. The supervisor must be able to terminate only that child process tree at 60 seconds; if it cannot establish this boundary, record `unsupported` before creating the COM session.
2. Create one `Microsoft.Update.Session` and one `IUpdateSearcher`; set and read back `Online=false` and `CanAutomaticallyUpgradeService=false` before the search. If either property cannot be set/read back exactly, record `unsupported` and do not call `Search`. A child-process timeout is a supervisor boundary, not a claim that WUA exposes cancellable `Search` semantics or that the WUA service stopped. Terminating the child must not terminate or reconfigure the WUA service.
3. Issue one exact offline search for the supplied update ID. Do not enumerate a broad history, change service selection, or retry a failed search.
4. For each returned update, compare `Identity.UpdateID` and `Identity.RevisionNumber` to the supplied pair. Accept at most one exact match. A missing exact match, a revision mismatch or multiple exact matches is a terminal outcome.
5. For the exact match only, read `DownloadContents`, `MinDownloadSize` and `MaxDownloadSize`. Read no other collection beyond the bounds below.
6. For each returned content object, read `DownloadUrl` and retain the full locator only in the operator-private output. Public or repository evidence must redact query values and credentials; it may retain the URL scheme/host and a digest of the normalized locator.
7. Stop and write the bounded result. Do not dereference a locator or invoke `Download`, `Install`, `AcceptEula`, servicing, update approval, cache mutation or any other state-changing operation.

The observer supervisor drains child stdout and stderr concurrently in fixed 4 KiB chunks. It retains at most 64 KiB of stdout, retains no diagnostic text, counts stderr to an independent 8 KiB cap, and enforces a 68 KiB aggregate child-output cap. It kills the child tree when a cap is exceeded. At the 60-second deadline it kills and waits for the child before waiting for stream completion; cleanup failure stops the observer before another child is started. This bounded collection is separate from the unchanged 64 KiB serialized report cap.

The operation is bounded to one search session, one exact identity/revision pair, one accepted update, at most 16 content records, at most 64 KiB of serialized result and a 60-second supervised child-process lifetime. On a supervisor timeout or property/COM error, stop without retry and record the corresponding terminal outcome. With both properties false, the procedure performs zero network, locator or package requests by design; it must not be used to execute or stage acquired content.

## Portable result shape

The operator-private result should include only the following typed fields:

```text
procedureVersion: "wua-read-v1"
outcome: exact-match | no-authorized-input | not-found | revision-mismatch |
         ambiguous | unsupported | resource-limited | failed
requested: { updateId, revisionNumber, sourceEvidenceRef }
observed: { updateId?, revisionNumber?, minDownloadSizeBytes?, maxDownloadSizeBytes?,
            contentCount?, locators[] }
locators[]: { ordinal, scheme, host, normalizedLocatorSha256, queryPresent }
limits: { maxContentRecords: 16, maxOutputBytes: 65536, maxStderrBytes: 8192,
          maxAggregateChildOutputBytes: 69632, childDeadlineMs: 60000 }
payloadRequests: 0
packageFileAssertions: 0
fileSpecificSize: unknown
fileDigest: unknown
prerequisiteClosure: unknown
serviceScope: recorded, not changed
```

`MaxDownloadSize` and `MinDownloadSize` are update-level values. They must not be copied into a package-file size field. A `DownloadUrl` is a locator, not proof that a package exists, is historically available, has a particular filename, or has a particular digest. The procedure therefore cannot by itself create a package-file assertion or a B1 input.

## Refusal and evidence handling

Refuse the observation when the input pair is incomplete, the WUA interface is unavailable, the search result cannot be bound exactly, the content count exceeds 16, output would exceed 64 KiB, or a caller requests URL dereferencing, package download, service changes, credentials, retries or broader enumeration. Preserve the private operator result and its timestamp; publish only the bounded fields and hashes needed for reproducibility. Treat all other fields as unknown rather than inferring them from names, URLs, KB chronology or aggregate sizes.

The original single-pair procedure remains unexecuted because no reviewed exact identity/revision pair was available. It does not alter the existing 44 Catalog update identities, which still have zero resolved package-file assertions.

## Reviewed two-stage local observer profile

The implementation branch prepares `scripts/historical-wua-offline.ps1` as a fixed-scope operator observer for the current campaign. It uses only three previously evidenced update IDs (`8cea1349-3ff8-4482-af64-9db80cb71ffb`, `4e985229-0105-412d-b51f-375761b88d42` and `7e7e5118-da98-4337-bd58-690d91d98c12`). For each ID it first performs one bounded offline discovery search and, only when exactly one local revision is observed, performs one exact revision-bound observation. The parent supervisor permits at most two searches per ID and terminates only the child after 60 seconds; it does not claim WUA service cancellation.

Revision values observed by this profile are local evidence, not independently corroborated Microsoft assertions. The observer never dereferences a locator, downloads or installs content, changes WUA service state, or emits package-file identities. Its report records `networkActivity: not-measured`, bounded locator metadata, update-level size values, explicit unknown file size/digest/prerequisite fields and zero package requests/assertions. Reports are create-new private files under ignored `.local/historical-wua-offline/<sourceRevision>/`. The reviewed profile executed once on merged source `cd62bb19d8819ae48244d3c5e44ccc0827e5725c`; all three fixed offline searches returned `not-found`, so no revision-bound observation ran. The private report is retained by SHA-256 in E-HIST-22; this result is terminal for the available local WUA cache and does not establish package absence or historical unavailability.
