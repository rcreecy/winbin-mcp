# Read-only collection of four existing private B0 reports; no processing, network or state repair.
param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$SourceRevision)
$ErrorActionPreference = 'Stop'
$prefix = $SourceRevision.Substring(0, 7)
$root = Join-Path (Split-Path $PSScriptRoot -Parent) '.local/historical'
$reports = [ordered]@{}
foreach ($label in @('first', 'repeat', 'k-first', 'k-repeat')) {
    $path = Join-Path $root "b0-$prefix-$label.json"
    $file = Get-Item -LiteralPath $path
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Length -gt 65536) { throw 'Unsafe B0 report.' }
    $value = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    if ($value.experiment -ne 'B0-NATIVE-JOB' -or $value.result.sourceRevision -ne $SourceRevision -or $value.sourceWorkingTreeDirty -ne $false -or
        $value.result.networkRequests -ne 0 -or $value.result.payloadDownloads -ne 0 -or $value.nativeJobMemoryLimit -ne 2GB -or
        $value.nativeActiveProcessLimit -ne 2 -or $value.nativeLimitFlags -ne 8712 -or $value.activeProcessesAtEnd -ne 0 -or $value.limitTerminatedProcesses -ne 0 -or
        $value.familyPeakCommittedBytes -le 0 -or $value.familyPeakCommittedBytes -gt 2GB -or $value.wallMs -le 0 -or $value.wallMs -gt 1800000 -or
        $value.result.summary.packages -ne 1 -or $value.result.summary.artifacts -ne 1 -or $value.result.summary.observations -ne 1 -or
        $value.result.summary.extractions -ne 1 -or $value.result.summary.attempts -ne 1 -or $value.result.databaseBytes -gt 16MB) { throw 'B0 report violates source/scope/resource/outcome constraints.' }
    $repeat = $label.EndsWith('repeat')
    if ($value.result.reused -ne $repeat -or $value.result.workerRuns -ne $(if ($repeat) { 0 } else { 2 })) { throw 'B0 reuse/worker evidence differs.' }
    $reports[$label] = [ordered]@{ sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant(); report = $value }
}
$reference = $reports['first'].report
foreach ($entry in $reports.Values) {
    if ($entry.report.result.extractorSha256 -ne $reference.result.extractorSha256 -or $entry.report.supervisorSha256 -ne $reference.supervisorSha256 -or
        $entry.report.result.packageSha256 -ne $reference.result.packageSha256 -or $entry.report.result.artifactSha256 -ne $reference.result.artifactSha256) { throw 'B0 input/implementation identities differ across placements/reuse.' }
}
$resources = Get-Content -LiteralPath (Join-Path $root 'resources.json') -Raw | ConvertFrom-Json
[ordered]@{
    experiment = 'E-HIST-B0'; sourceRevision = $SourceRevision; collectedAt = [DateTime]::UtcNow.ToString('o')
    reports = $reports; admissionSnapshot = $resources
    actualCoverage = @{ packages = 1; selectedArtifacts = 1; historicalPairs = 0; newPayloadDownloads = 0 }
    limitations = @('Four serial runs reuse one existing small verified package, not four packages or a representative historical corpus.',
        'C: and K: comparisons vary only metadata workspace placement; package input remains on C: with uncontrolled warm OS cache.',
        'One sample per placement does not demonstrate a placement advantage or support corpus forecasts.',
        'Resource interpretation and unverified fault-injection/format/intelligence strata are documented in HISTORICAL-B0.',
        'Failed development attempts are separately described; clean proofs use fresh construction roots without state resets.',
        'No packet/account-wide network audit, reconstruction, historical pair, field-rights approval or publication acceptance.')
} | ConvertTo-Json -Depth 22
