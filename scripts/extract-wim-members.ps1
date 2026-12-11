# Bounded Windows WIM member extractor. No mount, install, network or payload execution.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WimPath,
    [Parameter(Mandatory)][string]$Manifest,
    [Parameter(Mandatory)][string]$OutputRoot,
    [Parameter(Mandatory)][string]$Report
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'WIM extraction requires 64-bit Windows.' }

function Full-RegularPath([string]$Path, [string]$Label) {
    $item = Get-Item -LiteralPath $Path -ErrorAction Stop
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$Label must not be a reparse point." }
    if ($item.PSIsContainer) { return [IO.Path]::GetFullPath($item.FullName) }
    if (-not $item.PSIsContainer -and $item.LinkType) { throw "$Label must not be a link." }
    return [IO.Path]::GetFullPath($item.FullName)
}

$wim = Full-RegularPath $WimPath 'WIM input'
$out = Full-RegularPath $OutputRoot 'output root'
$reportPath = [IO.Path]::GetFullPath($Report)
$reportParent = Full-RegularPath ([IO.Path]::GetDirectoryName($reportPath)) 'report parent'
if (-not [IO.Directory]::Exists($out) -or -not [IO.Directory]::Exists($reportParent)) { throw 'WIM output and report parent must be directories.' }
if (Test-Path -LiteralPath $reportPath) { throw 'WIM extraction report already exists.' }
$manifestPath = Full-RegularPath $Manifest 'manifest'
$wimItem = Get-Item -LiteralPath $wim
if ($wimItem.PSIsContainer -or $wimItem.Length -le 0 -or $wimItem.Length -gt 2GB) { throw 'WIM input is outside the 2 GiB bound.' }
$manifestStream = [IO.File]::Open($manifestPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
    $manifestLength = $manifestStream.Length
    if ($manifestLength -gt 64KB) { throw 'Manifest exceeds the 64 KiB bound.' }
    $raw = [byte[]]::new([int]$manifestLength)
    $manifestStream.ReadExactly($raw, 0, $raw.Length)
    if ($manifestStream.ReadByte() -ne -1) { throw 'Manifest length changed during read.' }
} finally { $manifestStream.Dispose() }
$text = [Text.UTF8Encoding]::new($false, $true).GetString($raw)
$plan = $text | ConvertFrom-Json -AsHashtable
if ($plan.Keys.Count -ne 2 -or -not $plan.ContainsKey('schemaVersion') -or -not $plan.ContainsKey('members') -or [int]$plan.schemaVersion -ne 1) { throw 'Manifest schema is unsupported.' }
$members = @($plan.members)
if ($members.Count -lt 1 -or $members.Count -gt 16) { throw 'Manifest member count is outside the bound.' }
$seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$totalExpected = [int64]0
foreach ($member in $members) {
    if ($member.Keys.Count -ne 2 -or -not $member.ContainsKey('name') -or -not $member.ContainsKey('bytes')) { throw 'Manifest member schema is unsupported.' }
    $name = [string]$member.name
    if ($name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.cab$' -or -not $seen.Add($name)) { throw 'Manifest member name is unsafe or duplicated.' }
    $memberDestination = Join-Path $out $name
    if ([StringComparer]::OrdinalIgnoreCase.Equals($memberDestination, $reportPath)) { throw 'WIM report path cannot be a member destination.' }
    if (Test-Path -LiteralPath $memberDestination) { throw 'WIM member destination already exists.' }
    $bytes = [int64]$member.bytes
    if ($bytes -le 0 -or $bytes -gt 512MB) { throw 'Manifest member size is outside the bound.' }
    $totalExpected += $bytes
    if ($totalExpected -gt 2GB) { throw 'Manifest aggregate member size exceeds the bound.' }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WinbinWimNative {
  [StructLayout(LayoutKind.Sequential)] public struct OVERLAPPED { public IntPtr Internal; public IntPtr InternalHigh; public uint Offset; public uint OffsetHigh; public IntPtr hEvent; }
  [DllImport("wimgapi.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr WIMCreateFile(string path, uint access, uint creation, uint flags, uint compression, out uint result);
  [DllImport("wimgapi.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool WIMSetTemporaryPath(IntPtr handle, string path);
  [DllImport("wimgapi.dll", SetLastError=true)] public static extern IntPtr WIMLoadImage(IntPtr handle, uint index);
  [DllImport("wimgapi.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr WIMCreateImageFile(IntPtr image, string path, uint access, uint creation, uint flags);
  [DllImport("wimgapi.dll", SetLastError=true)] public static extern bool WIMReadImageFile(IntPtr file, byte[] buffer, uint count, out uint read, ref OVERLAPPED overlapped);
  [DllImport("wimgapi.dll", SetLastError=true)] public static extern bool WIMCloseHandle(IntPtr handle);
}
'@

$staging = Join-Path $out ('.wim-staging-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging -Force | Out-Null
$temp = Join-Path $staging 'wim-temp'
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$results = [Collections.Generic.List[object]]::new()
$wimHandle = [IntPtr]::Zero; $imageHandle = [IntPtr]::Zero
try {
    [uint32]$creation = 0
    $wimHandle = [WinbinWimNative]::WIMCreateFile($wim, [uint32]2147483648, 3, 0, 0, [ref]$creation)
    if ($wimHandle -eq [IntPtr]::Zero) { throw "WIMCreateFile failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
    if (-not [WinbinWimNative]::WIMSetTemporaryPath($wimHandle, $temp)) { throw "WIMSetTemporaryPath failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
    $imageHandle = [WinbinWimNative]::WIMLoadImage($wimHandle, 1)
    if ($imageHandle -eq [IntPtr]::Zero) { throw "WIMLoadImage failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
    foreach ($member in $members) {
        $name = [string]$member.name; $expected = [int64]$member.bytes
        $handle = [WinbinWimNative]::WIMCreateImageFile($imageHandle, $name, [uint32]2147483648, 3, 0)
        if ($handle -eq [IntPtr]::Zero) { throw "WIM member open failed: $name" }
        $destination = Join-Path $staging $name
        $stream = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try {
            $buffer = New-Object byte[] ([int]$expected); [uint32]$read = 0
            $overlapped = New-Object WinbinWimNative+OVERLAPPED
            if (-not [WinbinWimNative]::WIMReadImageFile($handle, $buffer, [uint32]$expected, [ref]$read, [ref]$overlapped) -or $read -ne $expected) { throw "WIM member size/read mismatch: $name" }
            $stream.Write($buffer, 0, [int]$read)
        } finally { $stream.Dispose(); [WinbinWimNative]::WIMCloseHandle($handle) | Out-Null }
        $digest = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
        $results.Add([ordered]@{ name = $name; bytes = $expected; sha256 = $digest })
    }
} catch {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    throw
} finally {
    if ($imageHandle -ne [IntPtr]::Zero) { [WinbinWimNative]::WIMCloseHandle($imageHandle) | Out-Null }
    if ($wimHandle -ne [IntPtr]::Zero) { [WinbinWimNative]::WIMCloseHandle($wimHandle) | Out-Null }
}

$pendingReport = $null
try {
    $packageSha = (Get-FileHash -LiteralPath $wim -Algorithm SHA256).Hash.ToLowerInvariant()
    $receipt = [ordered]@{ schemaVersion = 1; adapter = 'scripts/extract-wim-members.ps1'; wimPath = $wim; packageBytes = $wimItem.Length; packageSha256 = $packageSha; memberCount = $results.Count; aggregateMemberBytes = $totalExpected; members = $results; networkRequests = 0; payloadExecution = $false; mounted = $false }
    foreach ($member in $results) {
        [IO.File]::Move((Join-Path $staging $member.name), (Join-Path $out $member.name), $false)
    }
    Remove-Item -LiteralPath $staging -Recurse -Force
    $temporaryReport = Join-Path $reportParent ('.wim-report-' + [Guid]::NewGuid().ToString('N') + '.part')
    $reportStream = [IO.File]::Open($temporaryReport, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $pendingReport = $temporaryReport
    try {
        $reportBytes = [Text.UTF8Encoding]::new($false).GetBytes(($receipt | ConvertTo-Json -Depth 8))
        $reportStream.Write($reportBytes, 0, $reportBytes.Length)
    } finally { $reportStream.Dispose() }
    [IO.File]::Move($temporaryReport, $reportPath, $false)
    $pendingReport = $null
    $receipt | ConvertTo-Json -Depth 8
} catch {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    throw
} finally {
    if ($pendingReport -and (Test-Path -LiteralPath $pendingReport)) { Remove-Item -LiteralPath $pendingReport -Force }
}
