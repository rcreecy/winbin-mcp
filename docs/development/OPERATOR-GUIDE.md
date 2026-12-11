# Local operator guide

This guide covers the supported local CLI/MCP slice. It does not download data by itself, start hosted maintenance, publish a catalog or execute acquired binaries.

## Build and start

Use Node 24.24.0 (the repository engine range is `>=24.24.0 <25`) and the locked install:

```powershell
npm ci --ignore-scripts
npm run build
$env:WINBIN_DATA_DIR = '.local/m1'
node dist/src/cli.js get_index_status
node dist/src/mcp.js
```

`WINBIN_DATA_DIR` is operator configuration, not a CLI/MCP argument. If it is unset, the default is `.local/m1`. MCP uses stdout for protocol traffic only; run it directly with Node and read diagnostics from stderr.

After the fixed local package has been prepared, the supported seed/query path is:

```powershell
node dist/src/cli.js seed
node dist/src/cli.js get_index_status
node dist/src/cli.js get_index_coverage
node dist/src/cli.js search_artifacts '{"filename":"compatctrl.dll"}'
node dist/src/cli.js resolve_artifact '{"filename":"compatctrl.dll"}'
```

The CLI returns one JSON object: `{ "ok": true, "result": ... }` on success or `{ "ok": false, "error": { "code": ... } }` on a bounded failure. The MCP tool returns the same object in `structuredContent` and a short text summary.

## Troubleshooting states

| State | Observable result | Correct action | Do not infer |
| --- | --- | --- | --- |
| No match / unknown coverage | `resolve_artifact` exits nonzero with `error.code: "NO_MATCH"`; status/coverage show `denominator: null` and explicit gaps | Check `WINBIN_DATA_DIR`, seed the supported fixed package if authorized, or report the exact missing local observation | No-match is not proof that the Windows file does not exist; unknown denominator is not zero coverage |
| Ambiguous identity | `resolve_artifact` exits nonzero with `error.code: "AMBIGUOUS"` and candidate IDs/snapshot | Use the returned lowercase `sha256:<64 hex>` candidate and optional exact `local:<64 hex>` snapshot: `node dist/src/cli.js resolve_artifact '{"sha256":"<64 hex>","snapshot":"local:<64 hex>"}'` | A filename, nearby build, or package ordering does not select an identity |
| Historical data unavailable | `historical_compare` exits nonzero with `error.code: "UNSUPPORTED"` and `No local historical corpus is available.` when no `historical.sqlite` is installed | Preserve the empty/unavailable state; use the ordinary local status tools or an approved historical workflow | Unavailable local history is not a failed comparison, an empty corpus, or permission to acquire data |

For malformed or mismatched local SQLite state, preserve the directory for inspection and report the bounded error. Do not delete `index.sqlite`, reset snapshots, or retry a stale maintenance worker blindly. Coverage, acquisition, historical, symbol and release claims remain separate gates; this guide does not establish any of them.

## Supported tool map

| Tool | Input | Success / bounded failure |
| --- | --- | --- |
| `search_artifacts` | Optional filename, lowercase SHA-256, numeric PE machine, limit/cursor/snapshot | Bounded page and coverage; unsupported filters are explicit |
| `resolve_artifact` | Same filters, without a cursor | One complete candidate, `NO_MATCH`, `AMBIGUOUS`, or `INCOMPLETE_IDENTITY` |
| `acquire_artifact` | Returned stable `candidateId`, optional snapshot | Verified local cache reference; no caller URL/path/shell input |
| `get_index_status` | No input | Snapshot, counts, sync unsupported, and coverage gaps |
| `get_index_coverage` | No input | Partial local scope and unknown denominator |
| `historical_compare` | Exact filename/product/architecture and explicit branch | Partial unresolved comparison only when a local historical ledger exists; otherwise `UNSUPPORTED` |
| `historical_reconstruction` | Exact admitted `pairId` from the offline ledger receipt | One baseline-to-descendant component record with a versioned snapshot, digest and citation. Unknown IDs return `NO_MATCH`. |
