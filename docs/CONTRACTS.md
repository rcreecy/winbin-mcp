# Behavioral contracts

Normative behavior; exact TypeScript schemas are implementation deliverables. Use stable IDs, schema versions and runtime validation. All timestamps UTC; sizes in bytes; hashes lowercase hex with algorithm specified. No large raw data in ordinary responses.

## Query and resolution (API-001, IDN-001)
Inputs: filename, content hash, architecture, file version, product/release/build/revision, KB, component, optional snapshot, bounded limit and opaque cursor. Define supported filters explicitly; reject unsupported ones rather than ignore. Combine supplied filters conjunctively. Return ordered candidates, snapshot ID, coverage scope, pagination and relevant evidence. Deterministic tie-breaker uses stable identity. Cursor binds query and snapshot; expired/mismatched cursor is typed error. Search may return zero candidates without asserting nonexistence. Resolve returns exact candidate, ambiguous candidate set, no match, incomplete identity or unsupported constraints. No implicit latest selection.

## Acquisition (ACQ-001–003)
Input: stable candidate identity and optional snapshot; explicit selection if ambiguous. Check cache against expected constraints before reuse. Download from supported provider, validate redirects and bounds, compute actual digest, compare applicable expected attributes, commit atomically only after required checks. Return local path, actual digest, requested identity, per-check results, provider, snapshot, cache status and acquisition timestamp. If no expected content digest, return limited identity assurance explicitly; do not call it hash-verified. Mismatches fail closed; quarantine or delete temporary bytes. Partial batch results are per item, with bounded count and no implicit unbounded expansion.

## Symbols (SYM-001)
Input: resolved artifact or validated debug identity. Parse debug record, resolve supported symbol locator, verify actual debug identity. Missing/stripped symbols and unsupported formats are distinct outcomes. Do not substitute another version.

## Inspection and comparison
Read only managed artifacts by default. Return bounded structural metadata, not disassembly; differences are observed facts and do not establish semantic equivalence. Import/export availability depends on parser support. Explicit unsupported state for omitted structures.

## Index management (SYN-001–003)
Status returns current/pinned generation, last attempt and success, coverage, installed shards and stale/error state. Sync is bounded, preserves previous generation on failure, and does not override pin/offline policy. Snapshot list and coverage are scoped and paginated. Management never installs executable code from a research request.

## Portable manifests (REP-001)
Include versioned schema, snapshot and shard digests, artifact SHA-256 where known, candidate identity, debug identities, observations, evidence references, acquisition origin and verification results. No machine-specific paths by default. Reacquisition may fail when sources disappear. Deterministic ordering; distinguish manifest creation timestamp from content identity.

The read-only `historical_compare` result includes a versioned comparison receipt. It binds the historical snapshot, exact bounded query and pairs, projection implementation ID, project attribution, software identity and attribution references in one canonical digest. The installed entry point leaves `sourceRevision` null because it has no verified checkout revision. When recorded RSDS identities exist for selected observations, schema 4 also binds each GUID, age and debug-record evidence digest to its exact observation and snapshot. The query returns at most 64 distinct identity records and refuses overflow with RESOURCE_LIMIT. Missing records leave debug identity unknown. Debug paths are omitted. Existing schema-2 and schema-3 receipts remain verifiable using their original bytes. Citation context describes software and attribution. Relationship, build completeness, licensing rights and publication provenance retain their separate evidence requirements.

## Errors
Stable machine-readable codes: INVALID_INPUT, UNSUPPORTED, NO_MATCH, AMBIGUOUS, INCOMPLETE_IDENTITY, UPSTREAM_UNAVAILABLE, RATE_LIMITED, NETWORK_FAILURE, INTEGRITY_FAILURE, RESOURCE_LIMIT, INCOMPATIBLE_SCHEMA, SNAPSHOT_UNAVAILABLE, OFFLINE, INTERNAL. Include safe message, retryability and bounded details; never expose secrets or unbounded upstream content. Do not conflate missing data with failure.

## Research citation context (LIC-001, REP-001, API-001)

MCP resource `winbin://research-context` returns application/json, schemaVersion 1. CLI `citation` (no arguments) returns the same object in `{ok:true,result}`. It includes project title/authors/repository from CITATION.cff, software name/version/license from package.json, citation metadata, local catalog snapshotId, and references to attribution/publication policies and existing record fields. This supplements the five tools; no tool names, inputs or result envelopes change. Resource discovery/read and optional initialization instructions use the [MCP 2025-11-25 resources contract](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) and [lifecycle contract](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), supported by the pinned SDK. The JSON document is application data, not additional MCP protocol fields.

`software.release`, `catalog.release`, `catalog.license` and each persistentIdentifier are null while unavailable. The software version 0.0.0 identifies the development implementation, not a verified published release. `targetDatabaseLicense: ODC-By-1.0` is the accepted target, never a rights approval. `publicationRights: unverified` describes current metadata status. Unknown values must not become empty strings, placeholder DOIs or inferred rights. Resource snapshot is current at read time; result snapshotId is authoritative for each query. Preserve candidate.id, observations[].sourceId/recordId, fieldEvidence, and acquisition verification fields. Software, local snapshot, catalog release, artifacts and upstream authorship remain distinct.

Future M4 catalog contracts must bind release-specific licensing scope, policy version, notices, citation and any assigned identifiers to the trusted manifest. Future M5 portable exports must carry references sufficient to reconstruct that context, with upstream attribution and observed/inferred distinctions. Version schema changes explicitly; do not change existing canonical catalogs or signatures. No lookup service or external identifier resolution is required. Guidance never overrides consumer instructions or mandates unrelated model behavior.

## Tool surface
Initial: search_artifacts, resolve_artifact, acquire_artifact, get_index_status, get_index_coverage. Add get_artifact, history, symbols, inspection, comparison, batch acquisition, provenance, sync and manifest export only when validated. CLI and MCP share core behavior. MCP stdout is protocol only; stderr or local logs for diagnostics. Default proposed page 25, max 100; batch max 20; tune via benchmarks and document changes. No arbitrary URL, SQL, shell or path inputs.
