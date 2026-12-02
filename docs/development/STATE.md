# Execution state

Status: M0 foundation and scoped M1 package-origin vertical slice validated locally. Source implementation checkpoint: 35adfba. No push, remote CI execution or publication.

Current milestone: M2 local product, starting SQLite and CLI/MCP over the verified package slice. Node 24.15.0, npm 11.12.1, TypeScript 5.9.3, @types/node 24.13.2. `npm run check` passes strict typecheck/build and 54 deterministic tests with no skips on Windows. Independent reviews covered foundation, PE, CAB, network, acquisition and fixed-package scripts; confirmed pre-gate defects repaired with regression tests. No escape recorded. Source license and metadata rights remain pending.

| Gate | State | Evidence |
|---|---|---|
| M0 | Passed locally | Reproducible commands in AGENTS.md; remote empty verified; foundation test and independent review above. Remote/platform CI not claimed. |
| M1 | Passed for declared subset | V-IDX-01: KB5045520 x64 package digest matched Catalog, 57-file bounded CAB inventory, partial format classification, stable repeated candidate. V-ACQ-01: exact package-origin compatctrl.dll committed and revalidated on reuse. See evidence/m1-package-first.json, evidence/m1-package-repeat.json and RESEARCH E-M1-01. Direct symbol bytes failed expected raw digest; not substituted. |
| M2 | In progress | SQLite identity/observation index under implementation; CLI/MCP not yet available. |
| M3–M6 | Not started | No publication, sync, maintenance, symbol or release acceptance claimed. |

Open risks: historical package availability; raw hash semantics; differential reconstruction; runner disk/time; catalog automation; metadata redistribution rights; trusted attestation verification. See RESEARCH.

M1 limits: one Setup Dynamic Update package, not a cumulative servicing or installed OS inventory. One selected PE, two unparsed manifest files, unresolved 9,800-byte trailer; signing not checked. Local benchmark records elapsed time, per-process maximum RSS and retained payload bytes, not measured peak disk or hosted-runner viability. Fixed package adapter reuses a digest-verified local download. Fresh acquisition receipt cache uses `.local/m1/package-cache-v1`; older experimental caches without receipts intentionally fail closed. No acquired content executed. Package bytes and cache stay ignored under `.local/`.

Next: finish M2 identity/coverage/typed query contracts, install official MCP SDK after current contract verification, add CLI/MCP parity and actual handshake/tool-call proof with verified local artifact. No historical expansion or failed symbol-probe repetition without a changed hypothesis.

Maintainer decisions pending: source license (Apache-2.0 proposed), metadata publication rights, private reporting channel, authorization to push/publish/backfill. No paid services authorized.

Checkpoint format: milestone / requirement IDs / commit / commands and outcomes / evidence paths / defects / blockers / next action. Keep only current actionable state here; durable history in Git and evidence register. Do not invent results.
