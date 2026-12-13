# Verification and acceptance

VER-001. Each gate records command/experiment, revision, expected vs actual, outcome and limitations. Fixtures are synthetic or legally redistributable; never commit Microsoft binaries. Live tests separately opt-in and bounded. Test failures cannot be hidden by changing expected results without evidence.

| Test ID | Requirements | Acceptance evidence |
|---|---|---|
| V-IDN-01 | IDN-001–003 | Same content across builds retains observations; provisional collision and conflicting evidence not merged incorrectly. |
| V-IDX-01 | IDX-001–003 | Real Microsoft package trace, idempotent rerun, partial/unsupported format classification. |
| V-HIST-01 | IDX-004, IDX-002–003, IDN-001–003, SEC-001–002, COV-001, VER-001 | Before broad historical backfill: representative real package/dependency strata, two exact artifact versions with qualified continuity and source/build context, durable replay/reuse/cleanup and bounded relational queries. Record versioned extraction choices, deferred fields and reacquisition consequences, exact code/config/input identities, per-group CPU/memory/transient/storage/query measurements and failures. Validate selected limits on remaining representative samples and skewed fixtures; fixtures or one small Setup DU cannot pass this gate. Follow the integrated gate in historical-planning/RESOURCES-BENCHMARKS; local research acceptance does not approve publication. |
| V-ACQ-01 | ACQ-001–003 | Exact candidate acquisition; actual digest and expected checks; repeat cache reuse. |
| V-ACQ-02 | ACQ-001–003 | Ambiguity, mismatch, unavailable, interrupted transfer, oversized response distinguished; no cache commit on failure. |
| V-SYM-01 | SYM-001 | A schema-3 receipt under [ADR-024](decisions/ADR-024.md) for a matching bounded live PDB, plus accepted GUID/Info/DBI fixtures and wrong GUID, signature, age and invalid layout refusals. Preserve legacy strict receipts. |
| V-API-01 | API-001–002 | MCP handshake and tool call, CLI parity, stdout isolation, pagination and response bounds. |
| V-DAT-01 | DAT-001–003 | Deterministic shard build, manifest binding, trusted publication and verified clean-client retrieval. |
| V-OPS-01 | DAT-002, DAT-004, IDX-002, SEC-001–002, COV-001, DOC-001 | Prove authorized autonomous maintenance and publication on the protected workflow, with exact revocable policy and claim identities, bounded reservations and retries, idempotent recovery and scoped fail-closed exceptions. Verify freshness and absence of routine operator or workstation dependence over the [production observation period](development/AUTONOMOUS-MAINTENANCE.md#milestone-transition-and-proof). Preserve all historical, source/field, trust and release gates. |
| V-SYN-01 | SYN-001–003 | Corrupt/incompatible/unsigned data rejected; interrupted update retains old index; pin/offline honored. |
| V-SYN-02 | SYN-002 | Concurrent readers/writers, coherent generation and safe rollback/GC. |
| V-SEC-01 | SEC-001–002 | Adversarial archive/XML/path/redirect/SQLite/resource cases; no secrets or payloads in outputs. |
| V-COV-01 | COV-001 | Defined denominators, unknown coverage, partial queries and missing data distinguished. |
| V-REP-01 | REP-001 | Portable manifest roundtrip binds exact identities and snapshot; no private paths. |
| V-DOC-01 | DOC-001 | Clean install and example validation, accurate capabilities and licensing review. |
| V-LIC-01 | LIC-001, DOC-001, DAT-001–003 | Exact canonical legal-text hashes; package/lock/CFF consistency; authoritative CFF schema validation; CLI/MCP citation parity and null unavailable identities. Before release: verified ownership, field/source rights, bundled dependency notices and authenticated licensing/citation manifest; missing/inconsistent/unapproved fields rejected. Local consistency tests are not publication approval. |

Normal CI: build, lint, typecheck, deterministic unit/contract/integration tests, supported platform matrix. Include migration tests and property tests for identity rules where beneficial. Live CI opt-in with limits. Review gates: correctness, security, contract compliance, unnecessary complexity. Record escapes only when a defect passed a prior gate; ordinary defects remain in STATE. No milestone pass based solely on code existence.
