# Domain semantics

Normative for IDN-001–003, ACQ-001, SYM-001.

| Entity | Identity and meaning |
|---|---|
| Product/release | Named product family and servicing branch; aliases retained. |
| Build | Product/branch, build and revision; architecture applicability separate. |
| Update | Upstream update ID plus revision where available; KB is an alias, not unique key. |
| Package | Upstream package identity plus digest when observed; URL is a locator. |
| Component | Assembly identity including architecture, version and other manifest identity attributes. |
| Artifact | Verified SHA-256 of exact raw file bytes, or a distinct provisional record. |
| Observation | Evidence-backed association of artifact with component, package, path or build. |
| Locator | Provider, filename and provider-specific lookup attributes; never content identity. |
| Symbol | Format-specific debug identity, including GUID/signature and age where applicable. |
| Evidence | Source locator, source record identity, extraction method/version, time, raw value, evidence classification. |
| Acquisition | Attempt/result, resolved identity, origin, actual digest, verification checks, timestamp. |
| Snapshot | Immutable catalog revision and exact shard digests. |

A build association is not an intrinsic property of file contents. Package membership does not establish installed state or applicability to every edition. Distinguish file version from OS version; preserve raw values. Architecture from a component manifest and PE machine type are different evidence fields. Normalize names for lookup without losing original spelling or paths. Do not infer chronological order from PE timestamp.

## Identity reconciliation
A provisional key is scoped to source and record identity; never pretend it is a hash. Promote or link provisional records only with sufficient verified evidence; preserve prior identifiers and provenance. Same SHA-256 permits content deduplication, not observation deduplication. Preserve contradictory claims and expose them. An expected hash from a manifest may use transformed/canonicalized content or another algorithm: verify its semantics before comparing to raw SHA-256. Unsupported digest semantics remain unresolved.

## Evidence semantics
Declared = upstream assertion; observed = directly parsed bytes/record; verified = a named check passed against an independent expected constraint; inferred = derivation with explicit rule and evidence; unresolved = no sufficient evidence; conflicting = incompatible evidence retained. Verification is per check, not a global truth flag. Use null/unknown distinctly from false. Actual computed hash alone identifies bytes but does not prove upstream authenticity. Time fields use UTC ISO 8601; distinguish upstream release, observation and retrieval time.

## Acquisition identity
PE filename + timestamp field + SizeOfImage may locate a file on a symbol server; collisions and missing files are possible. Validate the returned bytes against all supported expected constraints; do not report exact hash verification if none was available. PDB identity must match debug record format, identifier and age. Record signature checks separately (not checked, unsupported, valid under stated policy, invalid, indeterminate). Catalog signing and embedded signing are separate evidence paths.
