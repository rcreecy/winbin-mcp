# Read-only collection of four native structural B0 reports. No processing, network or state repair.
param(
    [Parameter(Mandatory)][string]$CFirst,
    [Parameter(Mandatory)][string]$CRepeat,
    [Parameter(Mandatory)][string]$KFirst,
    [Parameter(Mandatory)][string]$KRepeat,
    [switch]$Intelligence
)
$ErrorActionPreference = 'Stop'
function Read-Report([string]$Path) {
    $file = Get-Item -LiteralPath $Path
    $maxReport = if ($Intelligence) { 4MB } else { 65536 }
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Length -gt $maxReport) { throw 'Unsafe structural B0 report.' }
    $value = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    $expectedMode = if ($Intelligence) { 'structural-intelligence' } else { 'structural' }
    if ($value.experiment -ne 'B0-NATIVE-JOB' -or $value.result.mode -ne $expectedMode -or $value.result.networkRequests -ne 0 -or $value.result.payloadDownloads -ne 0 -or
        $value.sourceWorkingTreeDirty -ne $false -or $value.nativeJobMemoryLimit -ne 2GB -or $value.nativeActiveProcessLimit -ne 2 -or $value.nativeLimitFlags -ne 8712 -or
        $value.activeProcessesAtEnd -ne 0 -or $value.limitTerminatedProcesses -ne 0 -or $value.familyPeakCommittedBytes -le 0 -or $value.familyPeakCommittedBytes -gt 2GB -or
        $value.wallMs -le 0 -or $value.wallMs -gt 1800000 -or $value.result.databaseBytes -gt 16MB -or
        $value.result.summary.packages -ne 1 -or $value.result.summary.artifacts -ne 11 -or $value.result.summary.observations -ne 11 -or
        $value.result.structuralSummary.structural_members -ne 11 -or $value.result.structuralSummary.structural_sections -le 0 -or
        $value.result.structuralSummary.structural_extractions -ne 11) { throw 'Structural B0 report violates source/scope/resource/outcome constraints.' }
    if ($Intelligence -and ($value.result.result.profile.id -ne 'cab-structural-v2' -or $value.result.structuralSummary.structural_imports -lt 0 -or
        $value.result.structuralSummary.structural_delay_imports -lt 0 -or $value.result.structuralSummary.structural_exports -lt 0)) { throw 'Structural intelligence B0 report lacks the v2 profile or bounded projections.' }
    if (-not $Intelligence -and ($value.result.result.profile.id -ne 'cab-structural-v1')) { throw 'Structural B0 report lacks the v1 profile.' }
    if (-not $value.result.reused -and ($value.result.result.inventory.eligibleMembers -ne 11 -or $value.result.result.inventory.coverage -ne 'partial')) { throw 'Fresh structural B0 report lacks the fixed package inventory.' }
    [ordered]@{ sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant(); report = $value }
}
$rawReports = [ordered]@{ cFirst = Read-Report $CFirst; cRepeat = Read-Report $CRepeat; kFirst = Read-Report $KFirst; kRepeat = Read-Report $KRepeat }
$reference = $rawReports.cFirst.report
foreach ($entry in $rawReports.Values) {
    if ($entry.report.result.packageSha256 -ne $reference.result.packageSha256 -or $entry.report.result.extractorSha256 -ne $reference.result.extractorSha256 -or
        $entry.report.supervisorSha256 -ne $reference.supervisorSha256) { throw 'Structural B0 identities differ across placements/reuse.' }
    if ($entry.report.result.reused -eq $false -and $entry.report.result.result.profile.configurationSha256 -ne $reference.result.result.profile.configurationSha256) { throw 'Fresh structural B0 profiles differ.' }
}
if ($rawReports.cFirst.report.result.reused -ne $false -or $rawReports.kFirst.report.result.reused -ne $false -or
    $rawReports.cRepeat.report.result.reused -ne $true -or $rawReports.kRepeat.report.result.reused -ne $true -or
    $rawReports.cFirst.report.result.workerRuns -ne 1 -or $rawReports.kFirst.report.result.workerRuns -ne 1 -or
    $rawReports.cRepeat.report.result.workerRuns -ne 0 -or $rawReports.kRepeat.report.result.workerRuns -ne 0) { throw 'Structural B0 reuse evidence differs.' }
function Summarize-Report($entry) {
    $r = $entry.report; $inner = $r.result.result
    [ordered]@{ sha256 = $entry.sha256; sourceRevision = $r.result.sourceRevision; reused = $r.result.reused; workerRuns = $r.result.workerRuns; wallMs = $r.wallMs;
        databaseBytes = $r.result.databaseBytes; familyPeakCommittedBytes = $r.familyPeakCommittedBytes; structureWallMs = if ($inner) { $inner.metrics.structure.wallMs } else { $null };
        structuralCounts = $r.result.structuralSummary;
        nativeJobMemoryLimit = $r.nativeJobMemoryLimit; activeProcessesAtEnd = $r.activeProcessesAtEnd; limitTerminatedProcesses = $r.limitTerminatedProcesses }
}
$reports = [ordered]@{ cFirst = Summarize-Report $rawReports.cFirst; cRepeat = Summarize-Report $rawReports.cRepeat; kFirst = Summarize-Report $rawReports.kFirst; kRepeat = Summarize-Report $rawReports.kRepeat }
$profile = $reference.result.result.profile
[ordered]@{
    experiment = 'E-HIST-B0-STRUCTURAL'; collectedAt = [DateTime]::UtcNow.ToString('o'); sourceRevision = $reference.result.sourceRevision
    packageSha256 = $reference.result.packageSha256; extractorSha256 = $reference.result.extractorSha256
    mode = if ($Intelligence) { 'structural-intelligence' } else { 'structural' }; profile = $profile; inventory = [ordered]@{ files = 57; eligibleMembers = 11; observedPe = 11; unsupported = 0; malformed = 0; uniqueContent = 11; coverage = 'partial' }
    structuralCounts = $reference.result.structuralSummary
    reports = $reports
    actualCoverage = @{ packages = 1; selectedArtifacts = 11; historicalPairs = 0; newPayloadDownloads = 0 }
    limitations = @('One existing Setup Dynamic Update only; not a historical pair or representative corpus.',
        $(if ($Intelligence) { 'Section descriptors, raw-section hashes, static imports and exports are observed; debug/PDB, version, load configuration, signing and ETW remain deferred.' } else { 'Section descriptors and raw-section hashes are observed; imports, exports, debug/PDB, version, load configuration, signing and ETW remain deferred.' }),
        'All eligible members were unique in this package; duplicate-content behavior is fixture-tested, not observed in this package.',
        'C: and K: compare metadata workspace placement with warm-cache effects uncontrolled; no placement advantage is inferred.',
        'Native job counters distinguish kernel committed memory from resident memory; workspace size is sampled.',
        'No package payload download, acquired-code execution, publication, historical pair or V-HIST-01 acceptance.')
} | ConvertTo-Json -Depth 18
