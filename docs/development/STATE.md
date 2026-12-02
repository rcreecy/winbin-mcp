# Execution state

Status: M0–M2 validated locally for the declared one-package subset. Source checkpoints: 35adfba (M1), b2b528c (M2). No push, remote CI execution or publication.

Current milestone: M3 bounded maintenance preparation. Node 24.15.0, npm 11.12.1, TypeScript 5.9.3, official MCP server/client 2.4.0, built-in SQLite 3.51.3. Latest `npm run check` passed ESLint, strict typecheck/build and 88 deterministic tests with no skips on Windows (78 M2 tests plus ten pending M3 ledger tests). Independent reviews covered all implemented boundaries; confirmed defects repaired with regressions. ESC-001 closed after repair. Source license and metadata rights remain pending.

| Gate | State | Evidence |
|---|---|---|
| M0 | Passed locally | Reproducible commands in AGENTS.md; remote empty verified; foundation test and independent review above. Remote/platform CI not claimed. |
| M1 | Passed for declared subset | V-IDX-01: KB5045520 x64 package digest matched Catalog, 57-file bounded CAB inventory, partial format classification, stable repeated candidate. V-ACQ-01: exact package-origin compatctrl.dll committed and revalidated on reuse. See evidence/m1-package-first.json, evidence/m1-package-repeat.json and RESEARCH E-M1-01. Direct symbol bytes failed expected raw digest; not substituted. |
| M2 | Passed for declared subset | V-IDN-01, V-ACQ-02, V-API-01, V-COV-01: identity/conflict/provisional tests, failure/cache bounds, official SDK handshake + CLI parity, scoped unknown coverage. Real MCP call returned verified local artifact with repeat reuse. See evidence/m2-artifact-first.json and evidence/m2-artifact-repeat.json (committed generator b2b528c). |
| M3 | In progress | Fixed registry, durable local ledger and dispatch-only workflow authored; local live/retry proof and review underway. Remote workflow not run; hosted durable ledger/publishing not implemented. |
| M4–M6 | Not started | No publication, sync, symbols or release acceptance claimed. |

Open risks: historical package availability; raw hash semantics; differential reconstruction; runner disk/time; catalog automation; metadata redistribution rights; trusted attestation verification. See RESEARCH.

M1 limits: one Setup Dynamic Update package, not a cumulative servicing or installed OS inventory. One selected PE, two unparsed manifest files, unresolved 9,800-byte trailer; signing not checked. Local benchmark records elapsed time, per-process maximum RSS and retained payload bytes, not measured peak disk or hosted-runner viability. Fixed package adapter reuses a digest-verified local download. Fresh acquisition receipt cache uses `.local/m1/package-cache-v1`; older experimental caches without receipts intentionally fail closed. No acquired content executed. Package bytes and cache stay ignored under `.local/`.

Next: finish bounded local M3 proof and independent review, checkpoint cleanly. Full M3 exit needs authorized remote validation and durable hosted-state design; no push or paid services authorized. No historical expansion or failed symbol-probe repetition without a changed hypothesis.

Maintainer decisions pending: source license (Apache-2.0 proposed), metadata publication rights, private reporting channel, authorization to push/publish/backfill. No paid services authorized.

Checkpoint format: milestone / requirement IDs / commit / commands and outcomes / evidence paths / defects / blockers / next action. Keep only current actionable state here; durable history in Git and evidence register. Do not invent results.
