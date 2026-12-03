# Schema-v2 local client integration

Requirements: DAT-003, LIC-001, SEC-001–002, SYN-001–002, V-DAT-01, V-LIC-01. This is local implementation and synthetic integration testing, not release activation. The actual ownership/source-field review remains absent. The maintainer authorized source checkpoint pushes on 2026-12-03. No publisher workflow, signing dispatch, repository setting or live data release is authorized by this checkpoint.

## Trust ordering and review authority

Publisher-side `validatePublicationCandidate` still requires an operator-approved rights-review digest supplied out of band. It must never infer publishing approval from its own candidate manifest. No unresolved draft is promoted to approved and no human certification is generated.

The consumer has a different trust boundary: it authenticates the complete canonical schema-v2 envelope against the pinned root, repository, workflow and exact source revision **before** using any review digest declared in that envelope. Only after that signature check can the declared document digest be treated as an authenticated publisher assertion and passed to the licensing consistency validator. The trusted publisher must enforce actual LIC-001 review before signing/publication. Signature authentication is not independent legal-rights proof and cannot supply the missing real review. This ordering implements the authenticated-manifest contract; it does not change the publishing candidate's default-deny API.

The read-only client must also check actual immutable release state, all seven assets and the actual tag commit. Documents must match their authenticated descriptors, licensing/citation/expiry checks must pass, and compressed/expanded shard bytes must match before SQLite is opened. Existing schema-v1 APIs, receipts and `GenerationStore` persistence are preserved. A distinct v2 receipt cannot be inserted into the v1 receipt contract. No Core/MCP remote synchronization is enabled.

Synthetic certificate/process and release fixtures exercise these boundaries; they do not establish a genuine v2 signature, actual review approval, an immutable release or clean-client live acceptance. The existing genuine v1 unpublished-build evidence remains separate.

## Bounded lifecycle and validation

`openPublishedMetadata` supports only fixed repository 1480954989, generation `data-1` and a direct commit tag. It uses the existing credential-free native transport and pinned GitHub CLI offline verifier; test callbacks are internal developer seams, never CLI/MCP arguments. The outer envelope is capped at 64 KiB, bundle set at 1 MiB, shard gzip at 2 MiB and expanded SQLite at 8 MiB. Five documents have authenticated sizes/digests and a 128 KiB aggregate policy cap. Read methods provide defensive context/document copies; SQLite is opened read-only after digest, format, snapshot, row-count and reviewed source/record checks.

At most two readers are admitted per process and eight retained session directories per scratch root. A short cross-process exclusive `.session.lock` serializes directory counting and creation; no network runs under that lock. Stale/foreign locks require inspection. Cleanup checks owned directory identity and parent/path before recursive removal. Unknown directory identity is retained with an explicit manual-inspection error. Closing is idempotent and cleanup can be retried. These ephemeral readers do not provide v2 persistence, rollback, crash recovery or generation leases.

Final local `npm run check` passed lint, strict typecheck, build and 271/271 tests, zero failures/skips; focused client/provenance tests passed 20/20. Eleven client tests and five added release-policy tests use synthetic fixtures. Independent review reproduced a quota race before repair; the regression now passes with serialized admission. Main review reproduced missing source/record binding before repair and added an identity-establishment failure regression. Independent final re-review was unavailable after reviewer usage limits; no alternate provider was used.

Read-only native API probing returned `UPSTREAM_UNAVAILABLE` for the absent `data-1` release before scratch-directory creation. This proves the negative path only. No genuine v2 envelope, release asset redirect or published clean-client acceptance is claimed. Next: persistent v2 authenticated context and publisher integration, with actual signing/publication deferred until ownership/source-field review and publication authorization are recorded.
