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
    if (-not $item.PSIsContainer -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$Label must not be a reparse point." }
    if ($item.PSIsContainer) { return [IO.Path]::GetFullPath($item.FullName) }
    if (-not $item.PSIsContainer -and $item.LinkType) { throw "$Label must not be a link." }
    return [IO.Path]::GetFullPath($item.FullName)
}

$wim = Full-RegularPath $WimPath 'WIM input'
$out = Full-RegularPath $OutputRoot 'output root'
$reportPath = [IO.Path]::GetFullPath($Report)
$manifestPath = Full-RegularPath $Manifest 'manifest'
$wimItem = Get-Item -LiteralPath $wim
if ($wimItem.PSIsContainer -or $wimItem.Length -le 0 -or $wimItem.Length -gt 2GB) { throw 'WIM input is outside the 2 GiB bound.' }
$raw = [IO.File]::ReadAllBytes($manifestPath)
if ($raw.Length -gt 65536) { throw 'Manifest exceeds the 64 KiB bound.' }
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
            $buffer = New-Object byte[] 1048576; [int64]$written = 0
            while ($written -lt $expected) {
                $want = [uint32][Math]::Min($buffer.Length, $expected - $written); [uint32]$read = 0
                $overlapped = New-Object WinbinWimNative+OVERLAPPED
                if (-not [WinbinWimNative]::WIMReadImageFile($handle, $buffer, $want, [ref]$read, [ref]$overlapped) -or $read -eq 0) { throw "WIM member read failed: $name" }
                $stream.Write($buffer, 0, [int]$read); $written += $read
            }
            if ($written -ne $expected) { throw "WIM member size mismatch: $name" }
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

try {
    $packageSha = (Get-FileHash -LiteralPath $wim -Algorithm SHA256).Hash.ToLowerInvariant()
    $receipt = [ordered]@{ schemaVersion = 1; adapter = 'scripts/extract-wim-members.ps1'; wimPath = $wim; packageBytes = $wimItem.Length; packageSha256 = $packageSha; memberCount = $results.Count; aggregateMemberBytes = $totalExpected; members = $results; networkRequests = 0; payloadExecution = $false; mounted = $false }
    if (Test-Path -LiteralPath $reportPath) { throw 'Report already exists.' }
    Get-ChildItem -LiteralPath $staging -File -Filter '*.cab' | Move-Item -Destination $out -Force
    Remove-Item -LiteralPath $staging -Recurse -Force
    [IO.File]::WriteAllText($reportPath, ($receipt | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
    $receipt | ConvertTo-Json -Depth 8
} catch {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    throw
}
