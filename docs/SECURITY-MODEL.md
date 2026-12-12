# Security model

Mandatory SEC-001–002, ACQ-002. Trust boundaries: MCP caller → validated core; network → download staging; archive/XML/PE/PDB → isolated parser; CI worker → reducer → publication; remote catalog/shards → local read-only index; local cache → consumer.

| Threat | Required control |
|---|---|
| SSRF/redirect abuse | HTTPS, explicit provider host/path rules, validate each redirect, reject local/private destinations; no caller-supplied URL. |
| Resource exhaustion | Limits on bytes, expansion ratio, file count, nesting, time, concurrency and cache size; enforce during streaming. |
| Archive traversal/reparse points | Reject absolute/parent paths, links and unsafe extraction targets; isolate temporary directory. |
| XML/parser attacks | Disable external entities/network resolution; bounded parsing; isolate native workers with minimal permissions. |
| Identity substitution | Compare all supported expected constraints; fail closed on mismatch; retain per-check evidence. |
| Cache poisoning/races | Atomic writes, locks, immutable content keys, revalidate on reuse, prevent symlink/reparse escapes. |
| Malicious SQLite | Verify provenance before opening; read-only, no extensions, trusted schema disabled where supported, bounded queries and schema allowlist. |
| Publication compromise | Verify repository/workflow identity, attestation, digest and compatibility; reject rollback unless explicit trusted pin. |
| CI privilege escalation | Separate untrusted PRs from publication, minimum token scopes, pin external actions by reviewed SHA, never interpolate untrusted data into shell. |
| Command injection | Argument arrays and fixed executables; no arbitrary command interface. |
| Privacy/licensing | Enforce [metadata-only distribution](DATA-DISTRIBUTION.md#metadata-only-distribution-boundary). Exclude source bytes, proprietary reconstruction material, secrets and private paths from all public outputs. |
| Accidental execution | Never load or execute downloaded binaries as code; parse as data. |

Threat model includes compromised upstream content, malicious callers, compromised dependencies and untrusted contributions. A fully compromised trusted publisher or local administrator is not defeated by hashes alone; document residual risk. No assertion of artifact safety from signing or hash match. Define concrete limits before enabling live workflows and test each limit. Publication disabled until metadata redistribution and trust bootstrap are approved. Security-sensitive failures must be visible, not silently downgraded.
