# Source register

Initial research pointers; exact endpoint contracts and current terms must be verified by Codex. No live package or binary acquisition has been performed in this specification phase.

| Source | Intended role | Validation required |
|---|---|---|
| [Windows release health](https://learn.microsoft.com/en-us/windows/release-health/) | Release/build registry | Historical gaps, architecture mapping |
| [Microsoft Update Catalog](https://www.catalog.update.microsoft.com/) | Package discovery | Availability, identifiers, automation terms, endpoint stability |
| [Windows update documentation](https://learn.microsoft.com/en-us/windows/deployment/update/) | Servicing formats and dependencies | Actual package variants, checkpoint applicability |
| [PE format](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format) | Binary field semantics | Parser fixtures and actual PE comparisons |
| [Symbol storage format](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/symbol-storage-format) | Locator semantics | Exact URL construction, compression, identity collisions |
| [SymStore](https://learn.microsoft.com/en-us/windows/win32/debug/using-symstore) | Symbol identity | PDB variants and verification |
| [Microsoft public symbols](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/microsoft-public-symbols) | Acquisition | Actual supported hosts, redirects and availability |
| Microsoft installation media | Baseline evidence | Authorized access, formats and coverage |
| Windows offline scan catalog | Supplementary discovery | Classification coverage, not historical completeness |
| [Winbindex methodology](https://m417z.com/Introducing-Winbindex-the-Windows-Binaries-Index/) | Prior art only | Attribution; no code/data ingestion |
| [GitHub Actions](https://docs.github.com/en/actions) | CI | Current free limits, scheduling, acceptable use |
| [GitHub releases](https://docs.github.com/en/repositories/releasing-projects-on-github) | Distribution | Asset limits, immutable release and attestation support |
| [MCP](https://modelcontextprotocol.io/) | Protocol | Current SDK and transport compatibility |

For each verified external contract append source URL, access date, relevant documented statement, observed behavior, experiment ID, limitations and terms review status. Do not confuse undocumented observations with supported APIs. No credentials or proprietary payloads in evidence logs.

## Verified bounded contracts — 2026-12-02

- E-M1-01: Microsoft KB5045520 and live Update Catalog supplied one Windows 11 24H2 x64 package identity/digest; exact download verified. Website search/DownloadDialog automation remains empirical, without a documented stable API guarantee. MS-CAB and Microsoft PE specifications informed bounded parsing, supported by synthetic/native comparisons and actual package bytes. Actual symbol-server response did not match the package's raw digest and was rejected. Detailed URLs, fields, byte counts, trailer nuance and failed probes are in development/RESEARCH.md.
- E-M2-01: official MCP TypeScript SDK repository and npm contracts verified split stable v2 packages (2.4.0); actual stdio handshake/tool calls and CLI parity passed. Node 24.15.0's versioned SQLite documentation matched bounded local experiments; SQLite API release-candidate status is disclosed. No remote database trust contract is claimed.
- E-M3-01: fixed registry retains KB release date/branch/architecture from those Microsoft sources, with unknown upstream revision/historical denominator. Only local durable state/retry behavior is validated. Current GitHub free-runner terms, hosted durability and live workflow behavior remain unverified before remote approval. Metadata redistribution rights remain unresolved for all publication paths.
