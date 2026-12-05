# Fixed, local-only WUA feasibility observer. No network, downloads, installs or service writes.
[CmdletBinding()]
param(
    [switch]$Child,
    [ValidateSet('discover', 'observe')][string]$Mode,
    [string]$UpdateId,
    [int]$ExpectedRevision,
    [string]$Output
)
$ErrorActionPreference = 'Stop'
$MaxRequestsPerGuid = 2
$MaxGuidCount = 3
$MaxContentRecords = 16
$MaxOutputBytes = 65536
$ChildDeadlineMs = 60000
$repo = Split-Path $PSScriptRoot -Parent
$sourceRevision = (& git -C $repo rev-parse HEAD).Trim()
$targets = @(
    [ordered]@{ updateId = '8cea1349-3ff8-4482-af64-9db80cb71ffb'; kb = 'KB5043080'; sourceEvidenceRef = 'h0-followup-source-2'; architecture = 'x64' },
    [ordered]@{ updateId = '4e985229-0105-412d-b51f-375761b88d42'; kb = 'KB5048667'; sourceEvidenceRef = 'h0-followup-source-3'; architecture = 'x64' },
    [ordered]@{ updateId = '7e7e5118-da98-4337-bd58-690d91d98c12'; kb = 'KB5045520'; sourceEvidenceRef = 'h0-source-4'; architecture = 'x64' }
)
$knownTargetIds = @($targets | ForEach-Object { $_.updateId })
function Write-BoundedJson([object]$value) {
    $json = $value | ConvertTo-Json -Depth 12 -Compress
    if ([Text.Encoding]::UTF8.GetByteCount($json) -gt $MaxOutputBytes) {
        @{ schemaVersion = 1; outcome = 'resource-limited'; reason = 'output-bytes'; payloadRequests = 0; networkActivity = 'not-measured' } | ConvertTo-Json -Compress
        exit 0
    }
    $json
}
function Hash-Text([string]$value) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { ([Convert]::ToHexString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($value)))).ToLowerInvariant() } finally { $sha.Dispose() }
}
function Read-Locator([string]$value, [int]$ordinal) {
    try {
        $uri = [Uri]$value
        if (-not $uri.IsAbsoluteUri -or [string]::IsNullOrEmpty($uri.Scheme) -or [string]::IsNullOrEmpty($uri.Host) -or -not [string]::IsNullOrEmpty($uri.UserInfo)) { throw 'unsafe-locator' }
        [ordered]@{
            ordinal = $ordinal
            scheme = $uri.Scheme.ToLowerInvariant()
            host = $uri.Host.ToLowerInvariant()
            pathLength = $uri.AbsolutePath.Length
            queryPresent = -not [string]::IsNullOrEmpty($uri.Query)
            normalizedLocatorSha256 = Hash-Text $uri.AbsoluteUri
        }
    } catch {
        throw 'unsafe-locator'
    }
}
function Invoke-ChildObservation {
    param([string]$ChildMode, [string]$TargetId, [int]$Revision)
    $session = $null; $searcher = $null
    try {
        if ($TargetId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { return @{ schemaVersion = 1; outcome = 'invalid-input'; payloadRequests = 0; networkActivity = 'not-measured' } }
        $session = New-Object -ComObject Microsoft.Update.Session
        $searcher = $session.CreateUpdateSearcher()
        $searcher.Online = $false
        $searcher.CanAutomaticallyUpgradeService = $false
        if ($searcher.Online -ne $false -or $searcher.CanAutomaticallyUpgradeService -ne $false) { return @{ schemaVersion = 1; outcome = 'unsupported'; reason = 'wua-safety-options'; payloadRequests = 0; networkActivity = 'not-measured' } }
        $result = $searcher.Search("UpdateID='$TargetId'")
        $count = [int]$result.Updates.Count
        if ($count -gt $MaxContentRecords) { return @{ schemaVersion = 1; outcome = 'resource-limited'; reason = 'update-results'; resultCount = $count; payloadRequests = 0; networkActivity = 'not-measured' } }
        $matches = @()
        for ($i = 0; $i -lt $count; $i++) {
            $update = $result.Updates.Item($i)
            $identity = $update.Identity
            if ($identity.UpdateID -ine $TargetId) { continue }
            $revisionValue = [int]$identity.RevisionNumber
            if ($revisionValue -lt 0) { return @{ schemaVersion = 1; outcome = 'failed'; reason = 'invalid-revision'; payloadRequests = 0; networkActivity = 'not-measured' } }
            $matches += [ordered]@{ updateId = $identity.UpdateID.ToLowerInvariant(); revisionNumber = $revisionValue }
        }
        if ($ChildMode -eq 'discover') {
            $outcome = if ($matches.Count -eq 0) { 'not-found' } elseif (($matches | ForEach-Object revisionNumber | Sort-Object -Unique).Count -eq 1) { 'revision-discovered' } else { 'ambiguous' }
            return [ordered]@{ schemaVersion = 1; outcome = $outcome; requestedUpdateId = $TargetId.ToLowerInvariant(); revisions = @($matches | ForEach-Object revisionNumber | Sort-Object -Unique); exactMatches = $matches.Count; payloadRequests = 0; networkActivity = 'not-measured' }
        }
        $exact = @($matches | Where-Object { $_.revisionNumber -eq $Revision })
        if ($exact.Count -eq 0) { return [ordered]@{ schemaVersion = 1; outcome = 'revision-mismatch'; requestedUpdateId = $TargetId.ToLowerInvariant(); requestedRevisionNumber = $Revision; observedRevisions = @($matches | ForEach-Object revisionNumber | Sort-Object -Unique); payloadRequests = 0; networkActivity = 'not-measured' } }
        if ($exact.Count -ne 1) { return [ordered]@{ schemaVersion = 1; outcome = 'ambiguous'; requestedUpdateId = $TargetId.ToLowerInvariant(); requestedRevisionNumber = $Revision; exactMatches = $exact.Count; payloadRequests = 0; networkActivity = 'not-measured' } }
        $update = $result.Updates | Where-Object { $_.Identity.UpdateID -ieq $TargetId -and [int]$_.Identity.RevisionNumber -eq $Revision }
        $contents = $update.DownloadContents
        $contentCount = [int]$contents.Count
        if ($contentCount -gt $MaxContentRecords) { return @{ schemaVersion = 1; outcome = 'resource-limited'; reason = 'download-content-records'; contentCount = $contentCount; payloadRequests = 0; networkActivity = 'not-measured' } }
        $locators = @()
        for ($i = 0; $i -lt $contentCount; $i++) { $locators += Read-Locator ([string]$contents.Item($i).DownloadUrl) $i }
        [ordered]@{
            schemaVersion = 1; outcome = 'exact-match'; requestedUpdateId = $TargetId.ToLowerInvariant(); requestedRevisionNumber = $Revision
            observedUpdateId = $update.Identity.UpdateID.ToLowerInvariant(); observedRevisionNumber = [int]$update.Identity.RevisionNumber
            minDownloadSizeBytes = [int64]$update.MinDownloadSize; maxDownloadSizeBytes = [int64]$update.MaxDownloadSize
            contentCount = $contentCount; locators = $locators; payloadRequests = 0; networkActivity = 'not-measured'
            packageFileAssertions = 0; fileSpecificSize = 'unknown'; fileDigest = 'unknown'; prerequisiteClosure = 'unknown'
        }
    } catch {
        @{ schemaVersion = 1; outcome = 'failed'; reason = $_.Exception.GetType().Name; payloadRequests = 0; networkActivity = 'not-measured' }
    } finally {
        if ($searcher) { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($searcher) | Out-Null }
        if ($session) { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($session) | Out-Null }
    }
}
if ($Child) {
    if ($Mode -notin @('discover', 'observe') -or [string]::IsNullOrEmpty($UpdateId) -or $knownTargetIds -notcontains $UpdateId.ToLowerInvariant() -or ($Mode -eq 'observe' -and $ExpectedRevision -lt 0)) { Write-BoundedJson @{ schemaVersion = 1; outcome = 'invalid-input'; payloadRequests = 0; networkActivity = 'not-measured' }; exit 0 }
    Write-BoundedJson (Invoke-ChildObservation $Mode $UpdateId $ExpectedRevision)
    exit 0
}

if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'WUA offline observer requires 64-bit Windows.' }
if ($targets.Count -ne $MaxGuidCount) { throw 'Fixed target scope changed.' }
$defaultOutput = Join-Path $repo (Join-Path '.local/historical-wua-offline' $sourceRevision)
$outputPath = if ($Output) { [IO.Path]::GetFullPath($Output) } else { Join-Path $defaultOutput 'report.json' }
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $repo '.local/historical-wua-offline'))
if (-not $outputPath.StartsWith($allowedRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must remain under the ignored historical WUA root.' }
if (Test-Path -LiteralPath $outputPath) { throw 'Refusing to overwrite an existing WUA report.' }
function Assert-NoReparseAncestors([string]$path) {
    $full = [IO.Path]::GetFullPath($path)
    $root = [IO.Path]::GetPathRoot($full)
    $relative = $full.Substring($root.Length)
    $current = $root
    foreach ($segment in ($relative -split '[\\/]')) {
        if ([string]::IsNullOrEmpty($segment)) { continue }
        $current = Join-Path $current $segment
        if (Test-Path -LiteralPath $current) {
            $item = Get-Item -LiteralPath $current -Force
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Output path contains a reparse-point ancestor.' }
        }
    }
}
Assert-NoReparseAncestors (Split-Path $outputPath -Parent)
New-Item -ItemType Directory -Force -Path (Split-Path $outputPath -Parent) | Out-Null
Assert-NoReparseAncestors (Split-Path $outputPath -Parent)
$pwsh = (Get-Command pwsh -ErrorAction Stop).Source
function Invoke-SupervisedChild {
    param([ValidateSet('discover', 'observe')][string]$ChildMode, [string]$TargetId, [int]$Revision)
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $pwsh
    $psi.ArgumentList.Add('-NoProfile')
    $psi.ArgumentList.Add('-File')
    $psi.ArgumentList.Add($PSCommandPath)
    $psi.ArgumentList.Add('-Child')
    $psi.ArgumentList.Add('-Mode')
    $psi.ArgumentList.Add($ChildMode)
    $psi.ArgumentList.Add('-UpdateId')
    $psi.ArgumentList.Add($TargetId)
    if ($ChildMode -eq 'observe') { $psi.ArgumentList.Add('-ExpectedRevision'); $psi.ArgumentList.Add([string]$Revision) }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $psi
    $started = [DateTime]::UtcNow
    if (-not $process.Start()) { throw 'Unable to start WUA child.' }
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    $finished = $process.WaitForExit($ChildDeadlineMs)
    $timedOut = -not $finished
    if ($timedOut) {
        try { $process.Kill() } catch { }
        $process.WaitForExit(5000) | Out-Null
        $elapsed = [int]([DateTime]::UtcNow - $started).TotalMilliseconds
        $process.Dispose()
        return [ordered]@{ schemaVersion = 1; outcome = 'child-only-timeout'; elapsedMs = $elapsed; payloadRequests = 0; networkActivity = 'not-measured'; serviceCancellation = 'not-claimed' }
    }
    $stdout = $stdoutTask.GetAwaiter().GetResult()
    $stderr = $stderrTask.GetAwaiter().GetResult()
    $elapsed = [int]([DateTime]::UtcNow - $started).TotalMilliseconds
    if ([Text.Encoding]::UTF8.GetByteCount($stdout) -gt $MaxOutputBytes) {
        return [ordered]@{ schemaVersion = 1; outcome = 'resource-limited'; reason = 'child-output-bytes'; elapsedMs = $elapsed; payloadRequests = 0; networkActivity = 'not-measured' }
    }
    try {
        $parsed = $stdout | ConvertFrom-Json -Depth 12
        if ($null -eq $parsed) { throw 'empty-child-output' }
        $parsed | Add-Member -NotePropertyName elapsedMs -NotePropertyValue $elapsed -Force
        $parsed | Add-Member -NotePropertyName childExitCode -NotePropertyValue $process.ExitCode -Force
        if (-not [string]::IsNullOrWhiteSpace($stderr)) { $parsed | Add-Member -NotePropertyName stderrObserved -NotePropertyValue $true -Force }
        return $parsed
    } catch {
        return [ordered]@{ schemaVersion = 1; outcome = 'failed'; reason = 'invalid-child-output'; elapsedMs = $elapsed; childExitCode = $process.ExitCode; payloadRequests = 0; networkActivity = 'not-measured' }
    } finally { $process.Dispose() }
}
$startedAt = [DateTime]::UtcNow
$observations = @()
$searchCount = 0
foreach ($target in $targets) {
    $discover = Invoke-SupervisedChild 'discover' $target.updateId -1
    $searchCount++
    $observations += [ordered]@{ target = $target; phase = 'discover'; result = $discover }
    $revisions = @($discover.revisions)
    if ($discover.outcome -eq 'revision-discovered' -and $revisions.Count -eq 1) {
        $observe = Invoke-SupervisedChild 'observe' $target.updateId ([int]$revisions[0])
        $searchCount++
        $observations += [ordered]@{ target = $target; phase = 'observe'; expectedRevisionNumber = [int]$revisions[0]; result = $observe }
    }
}
$report = [ordered]@{
    schemaVersion = 1
    experiment = 'historical-wua-offline'
    sourceRevision = $sourceRevision
    startedAt = $startedAt.ToString('O')
    completedAt = [DateTime]::UtcNow.ToString('O')
    targetCount = $targets.Count
    maxSearchesPerTarget = $MaxRequestsPerGuid
    searchCount = $searchCount
    observations = $observations
    limits = [ordered]@{ maxContentRecords = $MaxContentRecords; maxOutputBytes = $MaxOutputBytes; childDeadlineMs = $ChildDeadlineMs }
    networkActivity = 'not-measured'
    locatorRequests = 0
    packageRequests = 0
    packageFileAssertions = 0
    limitations = @('Revision values are locally observed and not independently corroborated.', 'WUA service cancellation is not claimed when a child is terminated.', 'No network activity was intentionally requested, but this observer does not measure service-level network activity.', 'Download locators and update-level sizes are not package-file identities or file sizes.')
}
$json = $report | ConvertTo-Json -Depth 20
$bytes = [Text.Encoding]::UTF8.GetBytes($json)
if ($bytes.Length -gt $MaxOutputBytes) { throw 'Bounded report exceeds output limit.' }
$stream = [IO.File]::Open($outputPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
$report | ConvertTo-Json -Depth 20
