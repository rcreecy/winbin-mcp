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

## Errors
Stable machine-readable codes: INVALID_INPUT, UNSUPPORTED, NO_MATCH, AMBIGUOUS, INCOMPLETE_IDENTITY, UPSTREAM_UNAVAILABLE, RATE_LIMITED, NETWORK_FAILURE, INTEGRITY_FAILURE, RESOURCE_LIMIT, INCOMPATIBLE_SCHEMA, SNAPSHOT_UNAVAILABLE, OFFLINE, INTERNAL. Include safe message, retryability and bounded details; never expose secrets or unbounded upstream content. Do not conflate missing data with failure.

## Tool surface
Initial: search_artifacts, resolve_artifact, acquire_artifact, get_index_status, get_index_coverage. Add get_artifact, history, symbols, inspection, comparison, batch acquisition, provenance, sync and manifest export only when validated. CLI and MCP share core behavior. MCP stdout is protocol only; stderr or local logs for diagnostics. Default proposed page 25, max 100; batch max 20; tune via benchmarks and document changes. No arbitrary URL, SQL, shell or path inputs.
