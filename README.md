# winbin-mcp

**Independent Windows binary indexing and acquisition for reproducible systems research.**

winbin-mcp is a local-first research infrastructure project for discovering, resolving, acquiring and verifying historical Microsoft Windows artifacts through the Model Context Protocol (MCP). It is intended for Windows internals research, reverse engineering, detection engineering and automated research workflows.

> Status: M0 and a bounded M1 package-origin slice validated locally. The capabilities below remain design objectives, not available product features. No MCP server, public index or published data yet.

## Design objectives

| Capability | Intended behavior |
|---|---|
| Discovery | Search by filename, architecture, version, hash, build and servicing association. |
| Acquisition | Resolve exact identities and obtain available artifacts from supported Microsoft sources. |
| Symbols | Acquire matching public debugging symbols. |
| Provenance | Distinguish upstream declarations, observed properties and verified identities. |
| Historical research | Track component observations and known gaps across Windows releases. |
| Reproducibility | Pin metadata snapshots and export portable research manifests. |

## Architecture

The independent indexer processes Microsoft-originated release information, update packages and installation media. Validated metadata snapshots are intended to be maintained using GitHub Actions and distributed through GitHub Releases. A local MCP server consumes compatible snapshots and acquires binary content directly from supported upstream sources. The core engine is independent of MCP and accessible through a CLI.

No hosted application server or proprietary binary redistribution is planned. Neither Winbindex nor a commercial threat intelligence API is a runtime dependency.

## Research scope

Windows internals, ETW instrumentation, longitudinal component analysis, detection engineering and reproducible static analysis. This project is not a disassembler or debugger. An indexed file is not necessarily downloadable; an absent record does not establish that a file does not exist.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Index construction methodology](docs/METHODOLOGY.md)
- [Data sources](docs/DATA-SOURCES.md)
- [Coverage](docs/COVERAGE.md)
- [Roadmap](docs/ROADMAP.md)
- [Security policy](SECURITY.md)

Development baseline: Node 24.15.0, `npm ci --ignore-scripts`, then `npm run check`. This runs strict typecheck, build and deterministic tests; it does not download research artifacts. Remote CI and other operating systems have not been verified locally. Installation and product usage examples will follow a validated implementation.

Optional Windows feasibility experiment: `npm run experiment:m1 -- --live`. It downloads at most one fixed 9.3 MB Microsoft KB5045520 package, verifies the Catalog SHA-256, inventories a supported CAB body and extracts one selected PE as data in a bounded read-only parser subprocess. Exact package bytes enter a local SHA-256 cache with provenance and repeat verification. Files remain under ignored `.local/`. Known symbol-server bytes differ from the package's expected raw digest and are rejected; the experiment does not repeat that failed probe. Signatures, manifest semantics and the appended trailer are not verified. See [research evidence](docs/development/RESEARCH.md).

## Attribution and licensing

Acknowledgment: [Winbindex](https://github.com/m417z/winbindex) and the broader Windows internals research community. The project intends to independently construct its index without ingesting Winbindex data or copying its implementation.

Microsoft artifacts remain subject to their respective ownership and licensing terms. This project is independent and is not endorsed by Microsoft. Source licensing is pending maintainer approval; Apache-2.0 is proposed. Metadata redistribution requires separate review. No license grant is implied by this specification archive.
