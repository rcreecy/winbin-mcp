# Coverage semantics

COV-001. Coverage is scoped to product, branch, architecture, time range and snapshot. Unknown denominator remains unknown; do not report percentage. Counts must specify grain and avoid double-counting identical content across observations.

| Metric | Denominator / grain |
|---|---|
| Updates processed | Discovered in scope; update identity/revision |
| Packages processed | Discovered applicable packages; package identity |
| Manifest extraction | Discovered supported manifest records per processed package |
| Artifact identities | Distinct verified content and provisional records reported separately |
| PE identity completeness | Identified PE candidates in scope, not all Windows files |
| Known locators | Identified candidates with supported locator evidence |
| Confirmed acquisition | Attempted candidates, with observation timestamp |
| Baseline availability | Explicitly identified required baselines |

States: unsupported, not discovered (only when expected inventory known), discovered/pending, failed, processed partial, processed complete for declared extraction scope, metadata incomplete, unavailable at time of attempt, verified per check. Do not conflate package extraction completeness with full installed OS inventory. Report failures by reason, unresolved prerequisites and source freshness. Zero results are scoped to searched data; missing shards and unavailable sources are explicit.

Current measured slice: one Microsoft KB5045520 Windows 11 24H2 x64 Setup Dynamic Update package, 57 CAB file records inventoried, one selected PE observed/indexed/acquired from verified package bytes, two manifest names not interpreted. This is processed partial; global denominator and upstream freshness remain unknown. Direct symbol bytes for the selected PE fail raw-digest verification. No percentage, historical completeness or installed-OS inventory is claimed. Runtime coverage counts distinct package hashes, observed content identities, provisional records and retained evidence versions; observation timestamps are not invented when unavailable. See development/RESEARCH.md and portable evidence.
