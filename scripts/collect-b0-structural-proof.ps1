# Read-only collection of four native structural B0 reports. No processing, network or state repair.
param(
    [Parameter(Mandatory)][string]$CFirst,
    [Parameter(Mandatory)][string]$CRepeat,
    [Parameter(Mandatory)][string]$KFirst,
    [Parameter(Mandatory)][string]$KRepeat,
    [switch]$Intelligence,
    [switch]$DebugIntelligence,
    [switch]$VersionIntelligence,
    [switch]$LoadConfiguration,
    [switch]$SignedEnvelope,
    [switch]$Similarity,
    [switch]$Checksum
)
$ErrorActionPreference = 'Stop'
if ((@($Intelligence, $DebugIntelligence, $VersionIntelligence, $LoadConfiguration, $SignedEnvelope, $Similarity, $Checksum) | Where-Object { $_ }).Count -gt 1) { throw 'Choose one intelligence profile.' }
function Require-String([object]$Value, [string]$Pattern, [string]$Label) {
    if ($Value -isnot [string] -or $Value -notmatch $Pattern) { throw "Invalid $Label." }
    [string]$Value
}
function Require-Integer([object]$Value, [string]$Label, [long]$Minimum = 0) {
    if ($Value -isnot [byte] -and $Value -isnot [sbyte] -and $Value -isnot [short] -and $Value -isnot [ushort] -and
        $Value -isnot [int] -and $Value -isnot [uint32] -and $Value -isnot [long] -and $Value -isnot [uint64]) { throw "Invalid $Label." }
    $number = [long]$Value
    if ($number -lt $Minimum) { throw "Invalid $Label." }
    $number
}
function Require-Number([object]$Value, [string]$Label, [double]$Minimum = 0) {
    if ($Value -isnot [single] -and $Value -isnot [double] -and $Value -isnot [decimal] -and $Value -isnot [int] -and $Value -isnot [long]) { throw "Invalid $Label." }
    $number = [double]$Value
    if ([double]::IsNaN($number) -or [double]::IsInfinity($number) -or $number -lt $Minimum) { throw "Invalid $Label." }
    $number
}
function Require-Bool([object]$Value, [string]$Label) {
    if ($Value -isnot [bool]) { throw "Invalid $Label." }
    [bool]$Value
}
function Get-CanonicalSha256([string]$Path) {
    $text = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($Path)).Replace("`r`n", "`n")
    $bytes = [Text.Encoding]::UTF8.GetBytes($text)
    $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
    ([BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
}
function Read-Report([string]$Path) {
    $file = Get-Item -LiteralPath $Path
    $maxReport = if ($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { 4MB } else { 65536 }
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Length -gt $maxReport) { throw 'Unsafe structural B0 report.' }
    $value = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    $sourceRevision = Require-String $value.result.sourceRevision '^[a-f0-9]{40}$' 'source revision'
    $packageSha256 = Require-String $value.result.packageSha256 '^[a-f0-9]{64}$' 'package digest'
    $extractorSha256 = Require-String $value.result.extractorSha256 '^[a-f0-9]{64}$' 'extractor digest'
    $supervisorSha256 = Require-String $value.supervisorSha256 '^[a-f0-9]{64}$' 'supervisor digest'
    $dirty = Require-Bool $value.sourceWorkingTreeDirty 'dirty flag'
    $reused = Require-Bool $value.result.reused 'reuse flag'
    $workerRuns = Require-Integer $value.result.workerRuns 'worker count'
    $familyPeak = Require-Integer $value.familyPeakCommittedBytes 'family peak'
    $wall = Require-Number $value.wallMs 'wall time'
    $databaseBytes = Require-Integer $value.result.databaseBytes 'database size'
    $structuralMembers = Require-Integer $value.result.structuralSummary.structural_members 'member count'
    $structuralSections = Require-Integer $value.result.structuralSummary.structural_sections 'section count'
    $structuralImports = if ($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_imports 'import count' } else { 0 }
    $structuralDelayImports = if ($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_delay_imports 'delay import count' } else { 0 }
    $structuralExports = if ($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_exports 'export count' } else { 0 }
    $structuralDebug = if ($DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_debug 'debug count' } else { 0 }
    $structuralVersions = if ($VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_versions 'version count' } else { 0 }
    $structuralLoadConfiguration = if ($LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_load_configuration 'load configuration count' } else { 0 }
    $structuralCertificates = if ($SignedEnvelope -or $Similarity -or $Checksum) { Require-Integer $value.result.structuralSummary.structural_certificates 'certificate envelope count' } else { 0 }
    $structuralSimilarity = if ($Similarity) { Require-Integer $value.result.structuralSummary.structural_similarity 'similarity fingerprint count' } else { 0 }
    $structuralChecksums = if ($Checksum) { Require-Integer $value.result.structuralSummary.structural_checksums 'checksum count' } else { 0 }
    $structuralExtractions = Require-Integer $value.result.structuralSummary.structural_extractions 'extraction count'
    $expectedMode = if ($Checksum) { 'structural-checksum' } elseif ($Similarity) { 'structural-similarity' } elseif ($SignedEnvelope) { 'structural-signed-envelope' } elseif ($LoadConfiguration) { 'structural-load-configuration' } elseif ($VersionIntelligence) { 'structural-version' } elseif ($DebugIntelligence) { 'structural-debug' } elseif ($Intelligence) { 'structural-intelligence' } else { 'structural' }
    if ($value.experiment -ne 'B0-NATIVE-JOB' -or $value.result.mode -ne $expectedMode -or $value.result.networkRequests -ne 0 -or $value.result.payloadDownloads -ne 0 -or
        $dirty -ne $false -or $value.nativeJobMemoryLimit -ne 2GB -or $value.nativeActiveProcessLimit -ne 2 -or $value.nativeLimitFlags -ne 8712 -or
        $value.activeProcessesAtEnd -ne 0 -or $value.limitTerminatedProcesses -ne 0 -or $value.familyPeakCommittedBytes -le 0 -or $value.familyPeakCommittedBytes -gt 2GB -or
        $value.wallMs -le 0 -or $value.wallMs -gt 1800000 -or $value.result.databaseBytes -gt 16MB -or
        $value.result.summary.packages -ne 1 -or $value.result.summary.artifacts -ne 11 -or $value.result.summary.observations -ne 11 -or
        $structuralMembers -ne 11 -or $structuralSections -le 0 -or $structuralExtractions -ne 11) { throw 'Structural B0 report violates source/scope/resource/outcome constraints.' }
    if (($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) -and ($structuralImports -lt 0 -or $structuralDelayImports -lt 0 -or $structuralExports -lt 0)) { throw 'Structural intelligence B0 report lacks bounded projections.' }
    if ($Similarity -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v7') { throw 'Similarity B0 report lacks the v7 profile.' }
    if ($Checksum -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v8') { throw 'Checksum B0 report lacks the v8 profile.' }
    if ($SignedEnvelope -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v6') { throw 'Signed-envelope B0 report lacks the v6 profile.' }
    if ($LoadConfiguration -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v5') { throw 'Structural load-configuration B0 report lacks the v5 profile.' }
    if ($VersionIntelligence -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v4') { throw 'Structural version B0 report lacks the v4 profile.' }
    if ($DebugIntelligence -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v3') { throw 'Structural debug B0 report lacks the v3 profile.' }
    if ($Intelligence -and -not $value.result.reused -and $value.result.result.profile.id -ne 'cab-structural-v2') { throw 'Structural intelligence B0 report lacks the v2 profile.' }
    if (-not $Intelligence -and -not $DebugIntelligence -and -not $VersionIntelligence -and -not $LoadConfiguration -and -not $SignedEnvelope -and -not $Similarity -and -not $Checksum -and -not $value.result.reused -and ($value.result.result.profile.id -ne 'cab-structural-v1')) { throw 'Structural B0 report lacks the v1 profile.' }
    if (-not $value.result.reused -and ($value.result.result.inventory.files -ne 57 -or $value.result.result.inventory.eligibleMembers -ne 11 -or
        $value.result.result.inventory.unsupportedMembers -ne 0 -or $value.result.result.inventory.malformedMembers -ne 0 -or
        $value.result.result.inventory.uniqueContent -ne 11 -or $value.result.result.inventory.coverage -ne 'partial')) { throw 'Fresh structural B0 report lacks the fixed package inventory.' }
    [ordered]@{ sha256 = Get-CanonicalSha256 $Path; report = $value;
        sourceRevision = $sourceRevision; packageSha256 = $packageSha256; extractorSha256 = $extractorSha256; supervisorSha256 = $supervisorSha256;
        reused = $reused; workerRuns = $workerRuns; familyPeak = $familyPeak; wall = $wall; databaseBytes = $databaseBytes;
            structuralCounts = [ordered]@{ structural_members = $structuralMembers; structural_sections = $structuralSections; structural_imports = $structuralImports;
            structural_delay_imports = $structuralDelayImports; structural_exports = $structuralExports; structural_debug = $structuralDebug; structural_versions = $structuralVersions; structural_load_configuration = $structuralLoadConfiguration; structural_certificates = $structuralCertificates; structural_similarity = $structuralSimilarity; structural_checksums = $structuralChecksums; structural_extractions = $structuralExtractions } }
}
$rawReports = [ordered]@{ cFirst = Read-Report $CFirst; cRepeat = Read-Report $CRepeat; kFirst = Read-Report $KFirst; kRepeat = Read-Report $KRepeat }
$referenceEntry = $rawReports.cFirst
$reference = $referenceEntry.report
foreach ($entry in $rawReports.Values) {
    if ($entry.packageSha256 -ne $referenceEntry.packageSha256 -or $entry.extractorSha256 -ne $referenceEntry.extractorSha256 -or
        $entry.supervisorSha256 -ne $referenceEntry.supervisorSha256) { throw 'Structural B0 identities differ across placements/reuse.' }
    if ($entry.reused -eq $false -and $entry.report.result.result.profile.configurationSha256 -ne $reference.result.result.profile.configurationSha256) { throw 'Fresh structural B0 profiles differ.' }
    if (($Intelligence -or $DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) -and ($entry.structuralCounts.structural_imports -ne $referenceEntry.structuralCounts.structural_imports -or
        $entry.structuralCounts.structural_delay_imports -ne $referenceEntry.structuralCounts.structural_delay_imports -or
        $entry.structuralCounts.structural_exports -ne $referenceEntry.structuralCounts.structural_exports)) { throw 'Structural intelligence projections differ across placements/reuse.' }
    if (($DebugIntelligence -or $VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) -and $entry.structuralCounts.structural_debug -ne $referenceEntry.structuralCounts.structural_debug) { throw 'Structural debug projections differ across placements/reuse.' }
    if (($VersionIntelligence -or $LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) -and $entry.structuralCounts.structural_versions -ne $referenceEntry.structuralCounts.structural_versions) { throw 'Structural version projections differ across placements/reuse.' }
    if (($LoadConfiguration -or $SignedEnvelope -or $Similarity -or $Checksum) -and $entry.structuralCounts.structural_load_configuration -ne $referenceEntry.structuralCounts.structural_load_configuration) { throw 'Structural load-configuration projections differ across placements/reuse.' }
    if (($SignedEnvelope -or $Similarity -or $Checksum) -and $entry.structuralCounts.structural_certificates -ne $referenceEntry.structuralCounts.structural_certificates) { throw 'Signed-envelope projections differ across placements/reuse.' }
    if ($Similarity -and $entry.structuralCounts.structural_similarity -ne $referenceEntry.structuralCounts.structural_similarity) { throw 'Similarity projections differ across placements/reuse.' }
    if ($Checksum -and $entry.structuralCounts.structural_checksums -ne $referenceEntry.structuralCounts.structural_checksums) { throw 'Checksum projections differ across placements/reuse.' }
}
if ($rawReports.cFirst.reused -ne $false -or $rawReports.kFirst.reused -ne $false -or
    $rawReports.cRepeat.reused -ne $true -or $rawReports.kRepeat.reused -ne $true -or
    $rawReports.cFirst.workerRuns -ne 1 -or $rawReports.kFirst.workerRuns -ne 1 -or
    $rawReports.cRepeat.workerRuns -ne 0 -or $rawReports.kRepeat.workerRuns -ne 0) { throw 'Structural B0 reuse evidence differs.' }
function Summarize-Report($entry) {
    $r = $entry.report; $inner = $r.result.result
    [ordered]@{ sha256 = $entry.sha256; sourceRevision = $entry.sourceRevision; reused = $entry.reused; workerRuns = $entry.workerRuns; wallMs = $entry.wall;
        databaseBytes = $entry.databaseBytes; familyPeakCommittedBytes = $entry.familyPeak; structureWallMs = if ($inner) { Require-Number $inner.metrics.structure.wallMs 'structure wall' } else { $null };
        structuralCounts = $entry.structuralCounts;
        nativeJobMemoryLimit = Require-Integer $r.nativeJobMemoryLimit 'job memory limit'; activeProcessesAtEnd = Require-Integer $r.activeProcessesAtEnd 'active process count';
        limitTerminatedProcesses = Require-Integer $r.limitTerminatedProcesses 'terminated process count' }
}
$reports = [ordered]@{ cFirst = Summarize-Report $rawReports.cFirst; cRepeat = Summarize-Report $rawReports.cRepeat; kFirst = Summarize-Report $rawReports.kFirst; kRepeat = Summarize-Report $rawReports.kRepeat }
$profile = [ordered]@{ id = Require-String $reference.result.result.profile.id '^(cab-structural-v1|cab-structural-v2|cab-structural-v3|cab-structural-v4|cab-structural-v5|cab-structural-v6|cab-structural-v7|cab-structural-v8)$' 'profile id'; version = Require-Integer $reference.result.result.profile.version 'profile version'; configurationSha256 = Require-String $reference.result.result.profile.configurationSha256 '^[a-f0-9]{64}$' 'profile configuration digest' }
$counts = $referenceEntry.structuralCounts
[ordered]@{
    experiment = 'E-HIST-B0-STRUCTURAL'; collectedAt = [DateTime]::UtcNow.ToString('o'); sourceRevision = $referenceEntry.sourceRevision
    packageSha256 = $referenceEntry.packageSha256; extractorSha256 = $referenceEntry.extractorSha256
        mode = if ($Checksum) { 'structural-checksum' } elseif ($Similarity) { 'structural-similarity' } elseif ($SignedEnvelope) { 'structural-signed-envelope' } elseif ($LoadConfiguration) { 'structural-load-configuration' } elseif ($VersionIntelligence) { 'structural-version' } elseif ($DebugIntelligence) { 'structural-debug' } elseif ($Intelligence) { 'structural-intelligence' } else { 'structural' }; profile = $profile; inventory = [ordered]@{
        files = Require-Integer $reference.result.result.inventory.files 'inventory files'; eligibleMembers = Require-Integer $reference.result.result.inventory.eligibleMembers 'eligible members';
        observedPe = Require-Integer ($reference.result.result.inventory.eligibleMembers - $reference.result.result.inventory.unsupportedMembers - $reference.result.result.inventory.malformedMembers) 'observed PE members';
        unsupported = Require-Integer $reference.result.result.inventory.unsupportedMembers 'unsupported members'; malformed = Require-Integer $reference.result.result.inventory.malformedMembers 'malformed members';
        uniqueContent = Require-Integer $reference.result.result.inventory.uniqueContent 'unique content'; coverage = Require-String $reference.result.result.inventory.coverage '^partial$' 'coverage' }
    structuralCounts = $counts
    reports = $reports
    actualCoverage = @{ packages = 1; selectedArtifacts = 11; historicalPairs = 0; newPayloadDownloads = 0 }
    limitations = @('One existing Setup Dynamic Update only; not a historical pair or representative corpus.',
        $(if ($Checksum) { 'Section descriptors, raw-section hashes, static imports, exports, bounded RSDS debug identities, fixed version-resource fields, load-configuration metadata, raw certificate-table envelope metadata, executable-section block sketches and weak PE checksum consistency are observed; no signer, trust, Authenticode or ETW claim is made.' } elseif ($Similarity) { 'Section descriptors, raw-section hashes, static imports, exports, bounded RSDS debug identities, fixed version-resource fields, load-configuration metadata, raw certificate-table envelope metadata and an executable-section SHA-256 block sketch are observed; no similarity score, signer, trust or ETW claim is made.' } elseif ($SignedEnvelope) { 'Section descriptors, raw-section hashes, static imports, exports, bounded RSDS debug identities, fixed version-resource fields, load-configuration metadata and raw PE certificate-table envelope metadata are observed; no ASN.1/X.509, Authenticode, signer, timestamp, trust or ETW claim is made.' } elseif ($LoadConfiguration) { 'Section descriptors, raw-section hashes, static imports, exports, bounded RSDS debug identities, fixed version-resource fields and bounded load-configuration metadata are observed; signing and ETW remain deferred.' } elseif ($VersionIntelligence) { 'Section descriptors, raw-section hashes, static imports, exports, bounded RSDS debug identities and fixed version-resource fields are observed; load configuration, signing and ETW remain deferred.' } elseif ($DebugIntelligence) { 'Section descriptors, raw-section hashes, static imports, exports and bounded RSDS debug identities are observed; version, load configuration, signing and ETW remain deferred.' } elseif ($Intelligence) { 'Section descriptors, raw-section hashes, static imports and exports are observed; debug/PDB, version, load configuration, signing and ETW remain deferred.' } else { 'Section descriptors and raw-section hashes are observed; imports, exports, debug/PDB, version, load configuration, signing and ETW remain deferred.' }),
        'All eligible members were unique in this package; duplicate-content behavior is fixture-tested, not observed in this package.',
        'C: and K: compare metadata workspace placement with warm-cache effects uncontrolled; no placement advantage is inferred.',
        'Native job counters distinguish kernel committed memory from resident memory; workspace size is sampled.',
        'No package payload download, acquired-code execution, publication, historical pair or V-HIST-01 acceptance.')
} | ConvertTo-Json -Depth 18
