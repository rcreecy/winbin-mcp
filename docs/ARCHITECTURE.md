# Architecture

The core engine is independent of transports. Start with a cohesive TypeScript project using Node LTS, strict types, SQLite and official MCP SDK; choose versions after feasibility checks. Avoid a monorepo until justified. Native Windows workers may handle formats requiring Windows APIs; communicate through a validated bounded request/result contract. No network server required.

| Boundary | Owns | Does not own |
|---|---|---|
| Source adapters | Discovery and source evidence | Canonical identity policy |
| Indexer | Package extraction, normalization, processing ledger | MCP transport |
| Core | Identity, resolution, queries, acquisition orchestration | UI, provider-specific parsing |
| Storage | SQLite transactions, immutable snapshots, local CAS | Source interpretation |
| Verification | Hash, structural/debug identity, provenance checks | Claims of execution safety |
| Distribution | Shard build, validation, attestations, catalog publication | Proprietary payload delivery |
| Synchronizer | Trusted catalog, download, validation, activation | Software replacement |
| MCP/CLI | Input validation, bounded serialization, errors | Independent domain rules |

## Data flows
1. Discover releases and update identities; persist ledger before costly work.
2. Fetch and inspect packages in isolated temporary directories; retain normalized evidence and processing results.
3. Reconcile observations deterministically; validate and publish immutable metadata.
4. Client resolves a compatible catalog, loads required shards and pins query generation.
5. Search returns candidate identities; acquisition resolves candidate, downloads into temporary storage, verifies, commits CAS object, records provenance.

Separate mutable local acquisition records from read-only published databases. Use explicit transactions for normalized ingestion and snapshot activation. Index workers emit independent results; one trusted reducer merges and publishes. Use a persistent queue/ledger rather than CI caches as authority.

## Implementation organization
Suggested modules: contracts, core, providers, indexer, servicing, storage, acquisition, verification, distribution, mcp, cli. Tests and docs adjacent at repository root. Exact package layout is delegated to implementation. Do not invent abstractions for unsupported providers.

See DOMAIN, CONTRACTS, DATA-DISTRIBUTION and accepted ADRs for normative behavior.
