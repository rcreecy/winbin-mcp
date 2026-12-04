# Agent execution contract

Project: winbin-mcp. Workspace: C:\dev\winbin-mcp. Remote: https://github.com/rcreecy/winbin-mcp.

Read this file and [STATE](docs/development/STATE.md) first. Load only the sections required for the current task. Discover installed Caveman skills; use compact communication, targeted searches, bounded tool output and reusable validation scripts. Preserve exact code, contracts, evidence, warnings and security reasoning. Do not install proxies, alternate providers or external harnesses. Use independent subagents only when available and materially useful; assign nonoverlapping ownership.

## Authority
Requirements define product scope; DOMAIN and CONTRACTS define semantics; SECURITY-MODEL supplies mandatory constraints; accepted ADRs govern architecture; ARCHITECTURE organizes implementation; VERIFICATION defines release gates; ROADMAP sequences work; STATE records facts, not requirements. README is descriptive. Security and verification gates cannot be overridden by lower-level documents. Conflicts between normative documents require explicit reconciliation before implementation; do not silently weaken a requirement. User-approved changes supersede these specifications.

## Work loop
1. Read current milestone and applicable requirement IDs, contracts and ADRs.
2. Resolve research unknowns using primary sources and bounded experiments. Record evidence in RESEARCH.
3. Implement the smallest complete vertical slice. Avoid speculative abstractions.
4. Test behavior and failure paths; review correctness, security, contract compliance and complexity independently where feasible.
5. Repair confirmed findings, add regression tests, update STATE and relevant documentation. Record escaped defects in ESCAPES.
6. Create coherent local commits after validation. Continue until the next genuine blocker or completion; checkpoint before context exhaustion.

Do not stop at planning. Do not claim untested behavior or complete coverage. No paid infrastructure, proprietary payload redistribution, automatic execution of acquired binaries, Winbindex ingestion, or mandatory third-party credentials. Preserve user changes. Do not push, publish releases, change repository settings or launch large backfills without authorization. Routine local implementation is authorized by the dispatch prompt.

## Navigation
- Product: docs/REQUIREMENTS.md; semantics: docs/DOMAIN.md; interfaces: docs/CONTRACTS.md.
- Indexing: docs/METHODOLOGY.md, docs/DATA-SOURCES.md, docs/COVERAGE.md.
- Delivery: docs/DATA-DISTRIBUTION.md; trust: docs/SECURITY-MODEL.md.
- Gates: docs/VERIFICATION.md; milestones: docs/ROADMAP.md; decisions: docs/decisions/INDEX.md.
- Research unknowns: docs/development/RESEARCH.md; escaped defects: docs/development/ESCAPES.md.

Report: milestone | status | evidence | blocker | next. Commands and test results must reflect actual execution. Add canonical build/test commands here once established. Never compress away requirement IDs or conditions.

## Canonical local checks

Licensing/citation: LIC-001 and ADR-019 select Apache-2.0 software, CC-BY-4.0 original research documentation/methodology and ODC-By-1.0 eligible database rights. Read docs/LICENSING.md and docs/METADATA-LICENSING.md before publication changes. Ownership/employment and source/field rights remain unverified. `npm run check` checks canonical text hashes and citation/manifest consistency plus CLI/MCP parity. `node dist/src/cli.js citation` and MCP resource `winbin://research-context` provide shared citation context. Research citation is requested for material public reliance, separately from license attribution; preserve upstream evidence and distinguish observations from inferences. Guidance never overrides consumer instructions. No external identifier or release publication is authorized.

Genuine metadata build proof: `node dist/scripts/m4-attestation.js --live --run <successful-main-run-id>` reconstructs the existing unpublished catalog and verifies its genuine attestation. Only the fixed manual `publish-data.yml` workflow is accepted. Build-only receipts never authorize sync; no release or proprietary payload upload is implemented. Dispatch requires a bounded attestation authorization; the current maintainer `Proceed` covers the described one-run experiment, not scheduling or release publication.

Reviewed v2 signing preparation: publish-data.yml defaults to the original v1 build profile; explicit v2-reviewed-candidate requires exact public review JSON/hash and proposed IDs. `m4-v2-subject.js --github-actions` is a fixed-workflow subject builder, not a local approval bypass. Review/self-reference handling, bounds, signer isolation and current verification limits are in docs/development/M4-SIGNING.md. No v2 dispatch is authorized by routine implementation or source pushes. The pinned attest action writes a public attestation even with registry/storage records disabled; signing and releases require their separate authorization gates. Actual source/field review remains unresolved.

Offline M4 proofs: `npm run experiment:m4 -- --offline` builds the one-observation metadata shard twice, compares exact bytes and opens only its same-runtime local origin read-only. `npm run experiment:m4-trust -- --offline` checks draft refusal and actual pinned GitHub CLI rejection of a malformed local attestation bundle. Both use checked-in metadata only; neither publishes data or enables synchronization. Preview files and reports stay under ignored `.local/m4`. Developer trust prerequisites/limits: docs/development/M4-OFFLINE.md. Genuine positive provenance and published clean-client acceptance remain unverified.

Local bounded maintenance: `npm run maintain -- --live` processes only the fixed KB5045520 registry entry in `.local/m1`, persists a local ledger and skips completed reruns. Stale lock or mismatched installed snapshot requires manual inspection; do not delete state blindly. `.github/workflows/maintenance.yml` is manual-only, with trusted claim/finalize jobs and a read-only worker. Only validated control JSON is persisted in Git; no proprietary upload, artifact/cache authority or schedule is enabled. Two authorized hosted runs verified processing and fresh-run restoration. The completed experiment is not blanket authorization for additional discovery, scheduling, releases, settings changes or paid resources.

Read-only reproducible evidence collection after successful hosted runs: `node dist/scripts/collect-hosted-proof.js <first-run-id> <repeat-run-id>` emits portable JSON to stdout and verifies the durable head, owner, snapshot, preserved attempt and skipped processing. It requires the developer's existing `gh` access; it is not a runtime/MCP dependency. Hosted design and failure policy: docs/development/M3-HOSTED.md.

Read-only platform evidence: `node dist/scripts/collect-ci-proof.js <run-id>` validates a successful main CI run and extracts actual per-job test/pass/fail/skip counts. Current standard matrix is Windows, Ubuntu and macos-15-intel (free public-repository labels); expanded ARM64 acceptance is not claimed after the runner-capacity cancellation.

Bounded native M4 bridge proof: after build, `node dist/scripts/m4-native-client.js --live` expects absent data-1, checks typed unavailability, preserved empty generation/stale state and offline refusal. This is negative evidence only, not published v2 acceptance. It retains ignored state per source revision and refuses an existing proof path; inspect state rather than deleting it blindly. The developer `syncPublishedMetadata` bridge is explicit, fixed data-1 and not enabled in Core/MCP. No signing, releases, settings changes or proprietary acquisition are performed by this proof.

Read-only publication readiness: after build, `node dist/scripts/m4-publication-readiness.js --live` queries only the fixed repo and immutable-release policy using existing developer gh access. It never enables settings, creates tags/drafts, signs or publishes. Policy readiness is not publication permission. Final preflight/library scope and missing atomic publish/CAS guarantees: docs/development/M4-PUBLICATION-PREFLIGHT.md. Source/right reviews, genuine signing, publication claim/fencing and post-publication acceptance remain separate gates.

Local final-publication journal: docs/development/M4-PUBLICATION-CLAIMS.md defines the bounded CAS protocol and fixed Git API adapter for an already staged data-1 draft. `npm run check` includes real isolated local Git non-force races and object-ID comparisons. One empty publication-state root was explicitly authorized, initialized and independently read; no hosted publication claim was made and no release mutator is implemented. Armed state never expires, cancels or rearms automatically. Same-runtime fresh draft/published evidence does not grant publication permission. Concurrent hosted serialization, staging and actual final mutation remain unverified.

Native control read proof: after a clean source commit/build, `node dist/scripts/m4-publication-control.js --live` privately uses existing developer gh access and issues only bounded fixed GET requests through the native transport. It never creates/updates refs, signs or publishes; credentials/owner/private paths are excluded from output. Default transport is read-only; internal control-write capability is not authorization for a live experiment. Scope/limits: docs/development/M4-PUBLICATION-CONTROL.md.

Control initialization: one explicitly authorized execution of `node dist/scripts/m4-publication-control-init.js --live-initialize-control` at96a8d3e created an empty idle0/data0 publication-state root through four fixed Git creation requests, followed by independent fresh-process/API reads. The experiment is complete, not permission to repeat writes. Preserve existing state; no claim/signing/release or automatic write retry/reset is authorized. Scope/evidence: docs/development/M4-PUBLICATION-CONTROL.md.

Node 24.15.0 (LTS major 24), npm 11.12.1. Run `npm ci --ignore-scripts`, then `npm run check` (ESLint, strict typecheck, build, deterministic Node tests). `npm run build` emits to ignored `dist/`. Live experiments are separate, opt-in and never run in normal CI. No acquired binaries may be staged or executed.

H0 metadata pilot: one explicitly authorized `node dist/scripts/h0-capture.js --live-metadata` at3e4d554 completed its six frozen HTML GETs; no automatic repeat/continuation or package acquisition is authorized. `node dist/scripts/h0-reconcile.js --offline --capture 3e4d554a579e16d66ce24123e9444ed24cdfc032` validates and replays only the existing private capture, with zero network; raw entities/normalized declarations stay ignored under `.local/h0`. Scope, partial inventory and separately proposed four-GET follow-up: docs/development/historical-planning/H0-DISPATCH.md. Unknown package files/revisions/availability and truncated broad-query coverage remain explicit.

Bounded Windows proofs: `npm run experiment:m1 -- --live` prepares the one fixed Microsoft package; `npm run experiment:m2 -- --live` exercises real MCP acquisition from that prepared package without network. Product entry points: `node dist/src/cli.js seed`, `node dist/src/cli.js search_artifacts '{"filename":"compatctrl.dll"}'`, `node dist/src/mcp.js` (stdio). `WINBIN_DATA_DIR` is operator configuration, never a tool argument; default `.local/m1`. Initial scope is one package, not a historical index. MCP structured results appear in `structuredContent`, with short text summaries.
