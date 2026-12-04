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

## Authorized initialization experiment — completed once

The maintainer explicitly authorized this one command after reviewing commit96a8d3e:

```powershell
node dist/scripts/m4-publication-control-init.js --live-initialize-control
```

It would create exactly one empty root on refs/heads/publication-state: canonical publication.json with idle phase, controlRevision0, publishedGeneration0 and no claim/source/review/data assertions. The four allowed POST attempts create one small blob, one isolated tree, one root commit and the ref. No PATCH, deletion, existing-state overwrite, claim, package processing, attestation or release operation is permitted. No repository settings would change.

The script refuses existing control state before writes; the journal/store recheck and non-force creation protect against races. It caps reads at24 and creation attempts at4, stops starting requests after60 seconds, and bounds each in-flight request at15 seconds. It accepts success only after exact idle-root validation and same-commit/bytes/parent readback. Failures require inspection; it never automatically repeats a write or resets/removes control history. Intermediate unreferenced Git objects can remain after a failed attempt. A separate fresh process running the existing read proof must then independently observe the same root for that limited durability check.

Implementation/component review and the exact-opt-in regression passed; full local check passed349/349 with the extra initialization opt-in test. The maintainer answered “Authorize one bounded initialization”. Exactly one initializer invocation ran from clean96a8d3e at2026-12-04T01:22:04.416Z:14 reads/four creation requests and empty root4d4e4c001c84cded0a0e8adf3f5f51006e54aa9e. A separate fresh process read the same root/digest at01:22:14.721Z using five GETs. [Initializer report](evidence/m4-publication-control-init.json), [fresh read](evidence/m4-publication-control-fresh-read.json), [authorization and independent audit](evidence/m4-publication-control-bootstrap.json).

Independent read-only API verification at01:23:19.450Z confirmed zero physical parents, a sole100644 publication.json with230 canonical bytes, exact blob/tree identities and SHA256a40bfb50ef4235a14dec100430088b03303b033d79c3870688ae9d301c4964e1. State remains idle/control0/publishedGeneration0/no claim. Invocation/write counts rely on execution reports/history; GETs cannot reconstruct them. This is bounded initialization and current persistence evidence, not concurrent hosted CAS, protected history or publication authority.

The one-write experiment is complete. Do not rerun initialization or interpret it as authorization for further writes. Existing state must be preserved; actual publication claims require separately reviewed/authorized work and a real eligible staged candidate. No metadata rights approval, attestation, release or repository-setting change occurred.

Source96a8d3e passed local `npm run check` and CI [47242841021](https://github.com/rcreecy/winbin-mcp/actions/runs/47242841021):349/349 tests on Windows, Ubuntu and Intel macOS, zero failures/skips ([portable counters](evidence/m4-publication-control-ci.json)). Expanded ARM64 and pinned action-runtime warnings remain outside acceptance.
