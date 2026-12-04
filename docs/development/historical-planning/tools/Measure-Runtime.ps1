# Read-only supplemental capability probe; SQLite is transient and in memory.
$ErrorActionPreference = 'Stop'
$sqliteProbe = & node -e "const s=require('node:sqlite'); const d=new s.DatabaseSync(':memory:'); console.log(JSON.stringify({version:d.prepare('select sqlite_version() as version').get().version,journalMode:d.prepare('pragma journal_mode').get().journal_mode})); d.close()"
if ($LASTEXITCODE -ne 0) { throw 'SQLite runtime probe failed' }
[ordered]@{
    observedAt = [DateTime]::UtcNow.ToString('o')
    sourceRevision = (git rev-parse HEAD)
    powershell = $PSVersionTable.PSVersion.ToString()
    node = (& node --version)
    npm = (& npm --version)
    git = (& git --version)
    gh = (@(& gh --version)[0])
    sqlite = ($sqliteProbe | ConvertFrom-Json)
    limitations = @('Capability only; no ingestion throughput measured', 'No package or network operations')
} | ConvertTo-Json -Depth 3
