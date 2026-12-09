# Local operator smoke

This is a synthetic, offline smoke for the supported local entry points. It uses inert metadata records only; it does not acquire, inspect or execute package bytes.

Run from a clean checkout after `npm ci --ignore-scripts`:

```powershell
npm run build
node --test --test-reporter tap dist/test/local-operability.test.js dist/test/mcp.test.js
```

The regression creates an empty local workspace, checks status/search/resolve behavior, inserts two bounded synthetic observations, closes and reopens the SQLite index read-only, then compares CLI and official stdio MCP results for resolved and ambiguous queries. Empty resolution is `NO_MATCH`; two distinct exact content identities are `AMBIGUOUS`. The CLI and MCP structured payloads must match byte-for-byte as parsed JSON, and MCP keeps diagnostics off stdout.

| Area | Evidence | Result | Boundary |
| --- | --- | --- | --- |
| Empty first use | `get_index_status`, `get_index_coverage`, `search_artifacts`, `resolve_artifact` through CLI and MCP | Empty/unknown coverage is explicit; resolve returns `NO_MATCH` | No package or historical corpus is implied |
| Durable reopen | Synthetic `LocalIndex` ingest, close, read-only reopen, exact snapshot comparison | Stored identity and snapshot survive reopen | This is local SQLite durability, not hosted restore |
| Positive lookup | CLI/MCP `search_artifacts` and `resolve_artifact` | Exact candidate resolves consistently | Synthetic metadata only |
| Ambiguous lookup | Two exact content identities with one filename | Both entry points return `AMBIGUOUS` | No filename-based identity selection |

The smoke does not clear M2 package acquisition, M3 hosted maintenance, M5 reconstruction/continuity, V-HIST-01 representative strata, or M6 release/licensing gates. The documented package-backed workflow in the README remains the only native acquisition proof.
