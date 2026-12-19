# Winbin-MCP

Trace a Windows file back to its update and compare the size Microsoft published with the bytes measured inside the package.

**[Documentation](https://creecy.me/projects/winbin-mcp/)** · [Quickstart](#quickstart) · [Architecture](https://creecy.me/projects/winbin-mcp/architecture/) · [Issues](https://github.com/rcreecy/winbin-mcp/issues)

[![Deterministic checks on main](https://github.com/rcreecy/winbin-mcp/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/rcreecy/winbin-mcp/actions/workflows/ci.yml)

Microsoft listed [the ARM64 build](docs/development/H3-GATE-CHECKPOINT.md#declared-and-observed-file-sizes) of `compatctrl.dll` in KB5045520 at 188,208 bytes. The file in the update measured 188,336 bytes. Which size belongs in the index? Both. Winbin-MCP keeps each value with its source so you can investigate the 128-byte difference.

**Current scope** — The CLI and Model Context Protocol (MCP) server query the same local records. Historical coverage is partial. There’s no public catalog release. Only metadata is intended for distribution. Never execute acquired binaries.

The [research charter](RESEARCH-CHARTER.md) describes the evidence behind each record and the limits on redistribution.

## Quickstart

With Node.js 24.24.0 and npm installed, open PowerShell in the repository root.

```powershell
npm ci --ignore-scripts
npm run build
node dist/src/cli.js get_index_status
```

On success, look for `"ok": true` and a `result` object describing your local index. This query reads the index without downloading a Windows update. An empty index tells you what’s available locally. It can’t establish whether Microsoft shipped a file.

## Documentation

| I want to… | Start here |
| --- | --- |
| Query a file or connect an MCP client | [Local operator guide](docs/development/OPERATOR-GUIDE.md) |
| Understand why two sizes can coexist | [Architecture](https://creecy.me/projects/winbin-mcp/architecture/) |
| Check what’s been verified | [Project resources](https://creecy.me/projects/winbin-mcp/resources/) |

## Research scope

Windows internals, ETW instrumentation, longitudinal component analysis, detection engineering and reproducible static analysis. This project is not a disassembler or debugger. An indexed file is not necessarily downloadable; an absent record does not establish that a file does not exist.

Hosted maintenance has been validated for one Windows 11 24H2 package and one selected PE. The CLI and MCP support partial historical observations and comparisons. The `historical_reconstruction` tool reads an exact reconstructed component pair when its receipt has been admitted to the local ledger.

<details>
<summary>Design objectives and implementation references</summary>

## Design objectives

These are design goals. Check [coverage](docs/COVERAGE.md) before relying on a particular file or build.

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

- [Architecture](docs/ARCHITECTURE.md)
- [Index construction methodology](docs/METHODOLOGY.md)
- [Data sources](docs/DATA-SOURCES.md)
- [Coverage](docs/COVERAGE.md)
- [Roadmap](docs/ROADMAP.md)
- [Security policy](SECURITY.md)

</details>

## Contributing

Read the [contribution guidelines](CONTRIBUTING.md) before submitting a change. Report suspected vulnerabilities privately using the [security policy](SECURITY.md).

Run `npm run check` after installing dependencies. It runs linting, strict type checks, the build and deterministic tests without downloading research artifacts. Actual package processing has been verified on Windows only.

<details>
<summary>Development baseline and platform evidence</summary>

Development baseline: Node 24.24.0 (LTS) with bundled npm 11.21.3, `npm ci --ignore-scripts`, then `npm run check`. This runs ESLint, strict typecheck, build and deterministic tests; it does not download research artifacts. The exact runtime pin follows the [official Node.js 24.24.0 release](https://nodejs.org/en/blog/release/v24.24.0). Historical CI at a64980c used Node 24.15.0 and passed 129 tests on Windows, Linux and standard Intel macOS; [platform evidence](docs/development/evidence/m3-ci-platforms.json) records zero failures/skips. The expanded ARM64 macOS attempt was cancelled for runner capacity before any test ran; its earlier 90-test baseline passed. Actual package processing is verified on Windows only.

</details>

<details>
<summary>Optional Windows experiment, local queries and MCP setup</summary>

Optional Windows feasibility experiment: `npm run experiment:m1 -- --live`. It downloads at most one fixed 9.3 MB Microsoft KB5045520 package, verifies the Catalog SHA-256, inventories a supported CAB body and extracts one selected PE as data in a bounded read-only parser subprocess. Exact package bytes enter a local SHA-256 cache with provenance and repeat verification. Files remain under ignored `.local/`. Known symbol-server bytes differ from the package's expected raw digest and are rejected; the experiment does not repeat that failed probe. Signatures, manifest semantics and the appended trailer are not verified. See [research evidence](docs/development/RESEARCH.md).

After preparing that package, seed and query the local SQLite index:

```powershell
node dist/src/cli.js seed
node dist/src/cli.js search_artifacts '{"filename":"compatctrl.dll"}'
node dist/src/cli.js resolve_artifact '{"filename":"compatctrl.dll"}'
node dist/src/cli.js get_index_coverage
npm run experiment:m2 -- --live
```

The M2 experiment performs an actual official-SDK stdio handshake, searches/resolves, acquires the exact package file through MCP and independently checks the returned local artifact. It reads the prepared package; it does not probe symbols or fetch another package. Tools: `search_artifacts`, `resolve_artifact`, `acquire_artifact`, `get_index_status`, `get_index_coverage`. Acquisition accepts the returned stable `candidateId` and optional snapshot, never caller URLs or paths. Signatures remain not checked.

For copy-paste-safe setup, status interpretation and recovery from empty, ambiguous or unavailable local data, see [Operator guide](docs/development/OPERATOR-GUIDE.md). The guide preserves the distinction between no local match, multiple exact identities and an unavailable historical corpus.

Start MCP with `node dist/src/mcp.js`, using the repository as working directory or configuring `WINBIN_DATA_DIR` to the prepared data directory (default `.local/m1`). Use Node directly rather than npm's logging wrapper for stdio. Results are compact objects in MCP `structuredContent`; text contains a short summary. CLI uses `{ok,result}` or `{ok:false,error}` JSON, matching MCP behavior. Search supports exact filename (case-insensitive), lowercase SHA-256, numeric PE machine, bounded page/cursor and current local snapshot; unsupported filters fail explicitly. Build/version searches, automatic synchronization, PDBs, general discovery and remote metadata are not implemented. Coverage denominator/freshness and missing evidence times remain explicitly unknown.

For a package-free operator smoke using inert synthetic records, run `node --test --test-reporter tap dist/test/local-operability.test.js dist/test/mcp.test.js` after `npm run build`. It verifies empty first use, CLI/MCP parity, exact resolution, ambiguous resolution, and a read-only SQLite reopen without network or package bytes. See [the evidence matrix](docs/development/LOCAL-OPERABILITY.md).

</details>

<details>
<summary>Package verification, maintenance and recovery</summary>

For an offline software-package boundary and locked production dependency reconciliation, run `npm run release:evidence`. It builds the runtime, audits `npm pack --dry-run` against the explicit allowlist, and reports exact source hashes, installed-version/license mismatches and direct notice gaps. It does not publish, sign, upload or establish legal clearance. See [release evidence](docs/development/M6-RELEASE-EVIDENCE.md).

The packaged-install proof creates and hashes one real tarball, validates that exact archive's allowlist and notice paths, installs the same archive from an empty cache, and exercises the installed CLI/MCP shims. It also rejects a substituted digest. See [exact packed-artifact proof](docs/development/M6-PACKED-ARTIFACT.md).

Local maintenance: `npm run maintain -- --live` processes the same fixed registry package, records durable local outcomes and skips completed reruns. Failed attempts can be retried; stale worker locks and missing/mismatched output snapshots require manual inspection.

The manual hosted package maintenance path persists bounded control JSON in `maintenance-state`. A trusted claim job records the attempt before a read-only worker processes the package; a trusted reducer validates and appends its result. A second fresh runner restored identical SQLite metadata from that JSON, skipped package processing and kept the same durable head/attempt count. No proprietary bytes or remote SQLite databases are uploaded. See [actual hosted evidence](docs/development/evidence/m3-hosted-maintenance.json) and [trust/recovery design](docs/development/M3-HOSTED.md). The same workflow has a separate, finite scheduled trial for Windows 11 24H2 release-history declarations. The trial writes only reviewed facts and execution records to its dedicated control ref. Broader discovery, releases and automatic metadata sync remain deferred. Only free standard public-repository runners are configured.

For a local-only recovery drill, see [local recovery evidence](docs/development/M3-LOCAL-RECOVERY.md). It rebuilds a fresh SQLite index from a validated checkpoint and checks CLI/MCP exact, empty and ambiguous outcomes plus preservation after a mismatched-destination refusal.

M4 offline preview: `npm run experiment:m4 -- --offline` rebuilds the checked-in one-observation metadata checkpoint into deterministic SQLite/gzip/catalog bytes and reopens its local origin read-only. `npm run experiment:m4-trust -- --offline` exercises the optional pinned developer verifier with a malformed local bundle. Outputs stay in `.local/m4`; no release, remote SQLite import or automatic synchronization is enabled. [Scope and trust limits](docs/development/M4-OFFLINE.md) distinguish these proofs from pending genuine-attestation and published clean-client acceptance.

</details>

## Licensing

Copyright 2026 Ryan Creecy. Original software: [Apache-2.0](LICENSE). Original research documentation and methodology: [CC-BY-4.0](LICENSES/CC-BY-4.0.txt). Eligible databases target [ODC-By-1.0](LICENSES/ODC-By-1.0.txt); no metadata release or redistribution approval is asserted. Commercial and noncommercial adoption are intended, including security vendors. See [scope and ownership prerequisites](docs/LICENSING.md), [field-level publication policy](docs/METADATA-LICENSING.md), [NOTICE](NOTICE), [third-party rights](THIRD-PARTY.md) and [contribution terms](CONTRIBUTING.md). Maintainer employment-related copyright ownership verification remains unresolved.

Microsoft material retains its applicable rights and restrictions. Winbin-MCP is independently maintained; no Microsoft or employer sponsorship, affiliation or endorsement is implied.

## Research citation

When publicly disseminated research materially relies on this project, please cite:

Ryan Creecy — *Winbin-MCP: Windows Binary Research Infrastructure*. https://github.com/rcreecy/winbin-mcp

Use [CITATION.cff](CITATION.cff) and prefer verified versions or exact source commits. Preserve query snapshot and record IDs and upstream evidence citations. Research citation is requested separately from mandatory license attribution; using a tool does not automatically impose a legal obligation to cite every discovery. [Citation formats, agent guidance and future archival identifiers](docs/RESEARCH-ATTRIBUTION.md) explain the distinction.

`node dist/src/cli.js citation` and MCP resource `winbin://research-context` expose shared machine-readable context. Existing tools preserve their evidence contracts and concise responses. No DOI, published software release or published dataset is claimed.

Acknowledgment: [Winbindex](https://github.com/m417z/winbindex) and the broader Windows internals research community. The project intends to independently construct its index without ingesting Winbindex data or copying its implementation.

---

[Ryan Creecy](https://creecy.me/) · [Winbin-MCP documentation](https://creecy.me/projects/winbin-mcp/)
