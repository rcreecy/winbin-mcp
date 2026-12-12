# Product requirements

Normative. MUST applies to implemented scope; roadmap gates determine when a capability is required. Deferred features must be labeled unsupported. No implicit promise of all historical Windows builds.

| ID | Requirement |
|---|---|
| IDX-001 | Construct metadata independently from Microsoft-originated evidence; no Winbindex dataset/code ingestion or mandatory VirusTotal dependency. |
| IDX-002 | Ingestion is bounded, resumable and idempotent; retain source package identities, processing outcomes and evidence. |
| IDX-003 | Represent unsupported formats and missing reconstruction prerequisites explicitly; never fabricate metadata. |
| IDX-004 | Before historical bulk processing, define and validate a measured, versioned, resource-bounded first-pass capture profile that preserves evidence-backed historical relationships and compact projections needed for selective downstream enrichment. Reuse extraction by canonical content identity and all output-relevant context, extractor/version and configuration inputs; checkpoint outcomes durably before payload cleanup. Use typed relational projections in independently versioned domains with coherent snapshot composition and explicit extraction outcomes/coverage. Select individual extractors and budgets through cost/coverage measurements, not assumed mandatory coverage. See ADR-021 and V-HIST-01. |
| IDN-001 | Separate verified content identity from component/build/package observations and acquisition locators. |
| IDN-002 | Support provisional identity and conflicting evidence; never merge on filename/version or PE locator alone. |
| IDN-003 | Record field-level evidence and distinguish declaration, observation, verification, inference and unresolved values. |
| ACQ-001 | Resolve exact identity or return ambiguity; acquire only from supported documented providers and verify available expected identity constraints. |
| ACQ-002 | Never execute acquired content; no arbitrary URL download or arbitrary shell/filesystem access through MCP. |
| ACQ-003 | Persist verified content by SHA-256 with atomic writes, deduplication, and provenance; distinguish unavailable and failed verification. |
| SYM-001 | Resolve symbols using applicable debug identifier and age, not filename alone; validate matching identity. |
| API-001 | Expose a compact structured MCP stdio and CLI interface over an independent core; bounded output, pagination and typed errors. |
| API-002 | Return local references rather than binary payloads; keep MCP stdout protocol clean. |
| DAT-001 | Distribute independently versioned immutable metadata shards, not proprietary binaries; use GitHub Releases and a trusted catalog. |
| DAT-002 | Use GitHub Actions for bounded maintenance, targeting zero recurring hosted cost; allow local workers when required. |
| DAT-003 | Publish evidence of generator revision, coverage, digests, schema compatibility and verifiable publication provenance. |
| DAT-004 | Routine repository and approved metadata freshness must operate deterministically under protected, versioned, revocable standing policies without continuous maintainer intervention, a development agent, Codex or a specific workstation. Separate policy, bounded execution claims and reservations, and publication authority. Measure freshness independently of historical completeness. Escalate scoped exceptions with evidence and an actionable owner. See [production acceptance](development/AUTONOMOUS-MAINTENANCE.md). |
| SYN-001 | Automatically check compatible metadata by default; verify and atomically activate coherent generations. |
| SYN-002 | Retain last known-good generation; support lazy, selective, full, pinned and offline modes; handle concurrent readers/writers. |
| SYN-003 | Software updates are separate and notify-only by default; installation is explicit or opt-in. |
| SEC-001 | Enforce trust boundaries, resource limits and safe parsing; fail closed on identity or publication verification failure. |
| SEC-002 | No mandatory user credentials or hosted service; no Microsoft payload hosting, mirroring, proxying or public redistribution through any project surface. See the [distribution boundary](DATA-DISTRIBUTION.md#metadata-only-distribution-boundary). |
| COV-001 | Expose coverage with defined denominators, processing state, freshness and gaps; absence is not nonexistence. |
| REP-001 | Export portable manifests binding content, debug identity, evidence and snapshot; exclude private paths by default. |
| VER-001 | Require real upstream vertical-slice evidence before historical expansion; distinguish fixtures from live validation. |
| DOC-001 | Public documentation describes only verified capabilities as available; disclose limitations, attribution and licensing. |
| LIC-001 | Apply Apache-2.0 to original software, CC-BY-4.0 to original research documentation/methodology, and ODC-By-1.0 only to eligible database rights. Verify ownership and field/source redistribution rights before publication; preserve third-party rights, required notices, voluntary research citation and reproducible provenance as distinct obligations. See LICENSING and METADATA-LICENSING. |

## Non-goals
A general-purpose built-in disassembler, exploitation, arbitrary execution, hosted research API, complete historical coverage at launch, mandatory commercial APIs, and external defensive-intelligence aggregation such as LOLBAS, LOLDrivers or Sigma overlays.

ADR-021 accepts future bounded, on-demand interoperability with external analysis engines for function research. It does not implement downstream tools, authorize automatic execution of acquired content, or expose an arbitrary shell/engine interface. ACQ-002 and SEC-001–002 remain mandatory.

## Change control
Stable IDs are never reused. Record changes and rationale; user approval is required for material scope or accepted ADR changes. Security constraints remain mandatory.

2026-12-04 maintainer mission amendment: IDX-004 and ADR-021 accept evidence-preserving historical extraction and the named future intelligence scope. The former blanket disassembly non-goal is narrowed only as stated above. Local historical implementation is not conditional on completing M4 publication; applicable evidence/resource/security gates still apply. Neither this amendment nor architectural acceptance grants new live acquisition, backfill, publication, signing, settings or control-write permission, or changes existing signed schemas/API behavior.
