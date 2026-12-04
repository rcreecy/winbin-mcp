# Proposed minimal Catalog contract probe

Status: reviewable proposal only, not executed or authorized. Supports IDX-001–004 / ADR-021. Existing H0 six-GET and four-GET approvals are complete and consumed. Do not rerun them.

Offline inspection on2026-12-04 verified all ten existing entities against capture hashes/lengths and replayed existing reconciliation. There are44 distinct update identities, zero package-file assertions, unknown file revisions/digests/availability and unresolved prerequisites. The two captured x64-title subjects8cea1349-3ff8-4482-af64-9db80cb71ffb (KB5043080) and4e985229-0105-412d-b51f-375761b88d42 (KB5048667) remain candidate checkpoint roles; displayed509/1018MB are not file sizes or reservations. They are not yet an approved historical pair or payload dispatch.

Captured search HTML directly references Script/CommonTypes.js?7 and populates opener basketForm.updateIDs with a serialized new Microsoft.UpdateServices.Catalog.Update(updates), then opens DownloadDialog. Constructor/receiver behavior is unknown. Do not guess request bodies or execute upstream JavaScript. Read those primary response bytes as data first.

Proposed authorization envelope: exactly two serial unauthenticated HTTPS GETs, no POST, credentials, cookies, redirects, retries, payload acquisition, linked-script following, staging or publication:

1. https://www.catalog.update.microsoft.com/Script/CommonTypes.js?7
2. https://www.catalog.update.microsoft.com/DownloadDialog.aspx

Bounds: at most512KiB each/1MiB total response bytes,30seconds per request including DNS and two minutes overall. Fixed host/path, validated public IPv4 and TLS; identity encoding only. Accept only expected200 JavaScript/text/HTML, retain raw bodies and receipts privately, record hash/size/time/status. Count attempted requests even on failure. No continuation from unused budget. Stop on any cap, unexpected status/type/encoding/redirect, access/terms ambiguity, unsupported constructor/layout or identity discrepancy. No external script is evaluated.

Expected evidence: constructor property names and popup's form/file-list receiver contract if present. An empty dialog may be unsupported; record that honestly rather than adding requests. This probe does not itself promise package-file identities. Only after review of returned primary bytes may a separate exact-subject file-list read proposal freeze method/body/subjects/bounds. That proposal must distinguish aggregate update size, actual file size/digest semantics, source locator and availability.

Prepared entry point: after build, `node dist/scripts/historical-contract-capture.js --live-contract`. It requires clean committed source, creates a new private `.local/historical-contract/<source>` journal before requests and refuses existing/uncertain state. Raw JavaScript/HTML is inert `.txt` data. Separate createHistoricalContractCapture leaves H0 defaults unchanged: baseline15/15 source tests passed before edit; expanded32/32 source tests and full525/525 local check passed, zero failures/skips. CLI tests deny absent, legacy-profile or widened opt-ins. Independent source review found no confirmed defect. This is reviewed preparation, not execution permission; no two-GET run has occurred.

B1 stays at most four exact packages,4GiB new downloads,2GiB each,20GiB transient,8GiB dependency cache,8GiB processing memory,two hours,serial. B2 remains separately approved and bounded as specified in the recovery mission. Missing package identity/prerequisite evidence blocks payload selection, not unrelated local implementation. Neither proposal authorizes broad discovery, backfill, acquired-code execution or proprietary redistribution.

Implementation1702d741d57794ada6c995c98ff1dbf7f1e2e8c2 passed [CI47404271455](https://github.com/rcreecy/winbin-mcp/actions/runs/47404271455):525/525 on Windows, Ubuntu and Intel macOS, zero failures/skips ([counters](evidence/historical-contract-ci.json)). Separate probe approval was requested after this concrete code/test checkpoint; no execution is recorded. Expanded ARM64/action-runtime limitations remain unchanged.
