# Research backlog

All experiments pending. Record source URLs, package/build identifiers, tool versions, elapsed time, peak disk, byte counts, actual results, limitations and safe evidence paths. No proprietary payloads committed. Use bounded experiments; stop on resource or policy limit.

| ID | Question / hypothesis | Experiment and success criterion |
|---|---|---|
| R-01 | Historical discovery is possible independently | Resolve one release/KB to actual Microsoft package identity; preserve source evidence and ambiguity. |
| R-02 | Manifests provide useful file metadata | Inspect bounded package; quantify extracted fields and digest semantics; verify at least one against bytes or documented transformation. |
| R-03 | PE locators can be recovered without VT | Derive locator from actual PE evidence; acquire exact binary from Microsoft and validate expected identity; record missing constraints. |
| R-04 | Differential reconstruction is feasible | Identify actual baseline/checkpoint chain; reconstruct one supported target and verify against independently known identity. |
| R-05 | Hosted runner resources suffice | Measure peak disk/time/network and metadata yield for representative packages; define worker limits and local fallback. |
| R-06 | Historical baselines remain available | Sample releases and architectures; record authorized source availability, missing packages and selection bias. |
| R-07 | Publication trust is verifiable | Validate current GitHub immutable release/attestation APIs; test clean-client verification of expected workflow/repo identity and tampered catalog rejection. |
| R-08 | Metadata distribution is permitted | Review Microsoft/source terms and derived metadata fields; document unresolved questions for maintainer/legal review before publication. |
| R-09 | Sharding meets local requirements | Benchmark compressed/expanded sizes, lookup latency, sync bytes and disk use; refine partition limits. |
| R-10 | Symbols match independently | Acquire one public PDB from parsed debug identity, validate actual identity; test wrong age and unavailable cases. |
| R-11 | Catalog discovery automation is sustainable | Verify endpoints, rate limits, terms, failure behavior, update identity and historical completeness. |
| R-12 | Parser dependencies meet trust/platform requirements | Evaluate supported versions, licensing, malformed inputs and Windows/Linux/macOS compatibility; select minimal dependencies. |

Prioritize R-01–03, R-05, R-08, R-11 for M1. Do not treat hypotheses as facts. Record failed experiments as evidence; do not repeat without a changed hypothesis.
