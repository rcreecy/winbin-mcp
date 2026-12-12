# Roadmap

Milestones are gates, not time estimates. Start with M0 then M1; no unrestricted historical backfill until feasibility demonstrated.

| Milestone | Scope | Exit evidence |
|---|---|---|
| M0 Foundation | Git, tooling, CI baseline, contracts review, threat model, licensing review initiation | Reproducible local build/test; remote verified; no unsupported claims; STATE updated. |
| M1 Feasibility | One bounded Microsoft servicing package, independent metadata extraction, exact artifact resolution/acquisition | V-IDX-01 and V-ACQ-01 on real upstream evidence; resource benchmark; no Winbindex/VT. If blocked, record exact gap and next viable experiment. |
| M2 Local product | SQLite, CAS, search/resolve/acquire, CLI/MCP, errors and coverage | V-IDN-01, V-ACQ-02, V-API-01, V-COV-01; real MCP call yields verified local artifact. |
| M3 Maintenance | Autonomous discovery and approved processing, release registry, durable ledger, bounded CI | V-OPS-01 maintenance proof, idempotent processing and measured resource limits on authorized hosted runs. |
| M4 Distribution | Approved recurring metadata releases, immutable shards, trusted catalog, attestations, synchronization | V-DAT-01, V-SYN-01/02 and V-OPS-01 publication proof; clean client uses actual published data after approval. |
| M5 Research expansion | PDBs, history, comparison, portable manifests, validated reconstruction | V-SYM-01, V-REP-01 and representative cross-build workflow; explicit unsupported formats. |
| M6 Release | Cross-platform clean install, security/dependency/licensing audits, documented autonomous operation | V-SEC-01, V-DOC-01 and V-OPS-01 operational acceptance, all applicable earlier gates and maintainer release approval. |

The [autonomous maintenance transition](development/AUTONOMOUS-MAINTENANCE.md) defines production exit evidence for DAT-004 across M3, M4 and M6. The current M4 deferral, KB5041585 one-shot experiment and V-HIST-01 requirements remain in effect.

Historical expansion after M1: Windows 11 x64 branch first, then earlier Windows 11, Windows 10, Server and ARM64/x86 as supported. Legacy/Insider scope deferred. Sequence may change on evidence; record in STATE and superseding ADR when architecture changes. No claims of full coverage.

Maintainer recovery mission (2026-12-04), IDX-004 / ADR-021: after checkpointing the bounded M4 staging-store/read-only observation slice, suspend M4 expansion without claiming its release gates complete. Prioritize local historical construction under M3/M5: offline H0 evidence inspection, B0 instrumentation, exact bounded B1/B2 proposals and the smallest real historical pair. V-HIST-01 gates broad backfill. Existing H0 dispatch approvals are consumed; new live discovery/acquisition requires its own bounded authorization. Publication rights and M4 trust gates remain mandatory for publication, independently of local historical engineering.

LIC-001 / ADR-019 integration: licensing selections, canonical texts, citation metadata, contribution terms and local CLI/MCP citation context are immediate infrastructure. M4 must implement the versioned authenticated catalog licensing/citation manifest and negative release validation described in DATA-DISTRIBUTION before publication. M5 portable exports must retain software/catalog/upstream citations and evidence IDs. M6 requires V-LIC-01 release audit, ownership verification and dependency notices; automated checks alone cannot clear rights.

Development-track methodology publication (after existing implementation gates permit): *Winbin-MCP: Reproducible Windows Binary Intelligence Infrastructure for Agent-Assisted Security Research*. Scope and evidence requirements in [RESEARCH-ATTRIBUTION](RESEARCH-ATTRIBUTION.md). This is future work, not a completed manuscript or prerequisite replacing M4–M6. External archival/DOI integration requires separate maintainer authorization and verified rights; no integration is activated.
