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
