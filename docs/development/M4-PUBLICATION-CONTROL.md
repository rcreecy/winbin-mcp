# Native publication-control transport

Requirements: DAT-001–003, SEC-001–002, V-SEC-01; ADR-016. Scope is the publisher/developer Git control plane only. Core/MCP synchronization remains disabled. No source/field approval, signing or release permission is inferred.

`createPublicationGitRequest()` supplies an authenticated native transport to `PublicationGitStore`. It defaults to GET only. The explicit internal control-write selection permits the fixed publication Git routes; release APIs and M3 maintenance routes are always rejected. Selecting this capability is not operator authorization to invoke live writes. Credentials come from trusted operator configuration (`GH_TOKEN` or a privately supplied existing credential), never CLI/MCP arguments. The credential is captured before requests, capped at4096 visible ASCII characters and excluded from diagnostics.

The implementation reuses the existing M3 native `githubControlRequest` primitive. Its default GH_TOKEN behavior, headers, M3 store routes and record semantics remain unchanged. This exported internal primitive is not an arbitrary caller interface: each store/wrapper must apply its own route/request policy. The publication wrapper shares the exact store allowlist and captures at most32KiB JSON before DNS. It rejects bodies on GET and defaults to rejecting all writes. Admission caps at four requests across all publication factories and releases on success or error.

Network policy remains fixed api.github.com over verified HTTPS, API2026-03-10, public IPv4 DNS resolution pinned into the connection, no redirects, identity encoding,15-second combined DNS/request deadline, and64KiB declared/streamed response cap. Error bodies are discarded. Typed failures retain stable codes with static sanitized messages. ESC-010 records the repaired adapter error-classification defect. No network retry is implemented; the store's existing exact-own-commit readback after uncertain write acknowledgement is distinct from retrying a write.

## Bounded read-only proof

After build and a clean source commit:

```powershell
node dist/scripts/m4-publication-control.js --live
```

The developer script privately captures the existing `gh auth token --hostname github.com` result with a five-second/8KiB subprocess bound. It never writes the credential to environment, arguments, files or output. Exact opt-in and clean-source checks precede credential access. It invokes only `PublicationGitStore.read()` with an eight-GET maximum: two requests for an absent ref, eight when a current record and its immediate parent exist. Each request has the native limits above. No mutation method is called.

The report includes source revision, clean-tree status, fixed repository/API identity, request count and control absence or commit/phase/digest. It excludes owner identities and private paths. A successful public GET with a supplied credential does not establish write permission. Absence is not hosted durability or CAS evidence. A live control experiment requires a concrete separately authorized scope; do not create a branch, stage a release or use synthetic claims in production control state merely to make a proof pass.

## Verification

Sixteen new tests cover fixed authenticated headers, credential/route/body rejection before DNS, private body capture across DNS delay, private addresses, redirect refusal, declared/streamed/encoding limits, malformed/interrupted responses, DNS/HTTPS deadlines, global admission and release, adapter typed-error preservation and exact opt-in. Existing M3 and Git adapter tests retain their own scope. Wire tests are mocked and explicitly separate from actual native read observations and real local Git object/race tests. No live control-write behavior is claimed.

Clean source44b499f actually passed the native read proof at2026-12-04T01:14:21.330Z: two GETs, control.present=false, mutations=0 ([report](evidence/m4-publication-control-read.json)). Independent fixed CLI ref lookup returned404 at2026-12-04T01:15:01Z/API2026-03-10. This is consistent with absent control state under the observed access, not proof of write permission or an account-wide mutation audit.

## Prepared initialization experiment — not executed

The concrete separately authorized command is:

```powershell
node dist/scripts/m4-publication-control-init.js --live-initialize-control
```

It would create exactly one empty root on refs/heads/publication-state: canonical publication.json with idle phase, controlRevision0, publishedGeneration0 and no claim/source/review/data assertions. The four allowed POST attempts create one small blob, one isolated tree, one root commit and the ref. No PATCH, deletion, existing-state overwrite, claim, package processing, attestation or release operation is permitted. No repository settings would change.

The script refuses existing control state before writes; the journal/store recheck and non-force creation protect against races. It caps reads at24 and creation attempts at4, stops starting requests after60 seconds, and bounds each in-flight request at15 seconds. It accepts success only after exact idle-root validation and same-commit/bytes/parent readback. Failures require inspection; it never automatically repeats a write or resets/removes control history. Intermediate unreferenced Git objects can remain after a failed attempt. A separate fresh process running the existing read proof must then independently observe the same root for that limited durability check.

Implementation/component review and the exact-opt-in regression passed; full local check now passes349/349 with the extra initialization opt-in test. The authorized live initializer path has not run; this is prepared code, not hosted initialization/CAS evidence. Existing source-update permission for origin/main does not by itself authorize this new control ref. AGENTS.md requires authorization before remote pushes; obtain approval for this exact bounded experiment before invoking it.
