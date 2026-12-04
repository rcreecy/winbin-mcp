# Read-only, bounded host discovery. Emits sanitized JSON; no addresses, serials,
# account names, command lines, host names, credentials or private paths.
param([switch]$DynamicOnly)
$ErrorActionPreference = 'Stop'
$cpu = Get-CimInstance Win32_Processor
$os = Get-CimInstance Win32_OperatingSystem
$samples = @(1..5 | ForEach-Object {
    $p = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
    $m = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
    [pscustomobject]@{
        at = [DateTime]::UtcNow.ToString('o')
        cpuPercent = $p.PercentProcessorTime
        availableMiB = $m.AvailableMBytes
        committedPercent = $m.PercentCommittedBytesInUse
        pagesPerSecond = $m.PagesPersec
        disk = @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk |
            Where-Object Name -in @('A:', 'C:', 'K:') |
            Select-Object Name, DiskBytesPersec, CurrentDiskQueueLength)
    }
    if ($_ -lt 5) { Start-Sleep -Seconds 2 }
})
if ($DynamicOnly) {
    [ordered]@{
        schemaVersion = 1; scope = 'Dynamic admission snapshot; no throughput or write-suitability claim'
        observedAt = [DateTime]::UtcNow.ToString('o'); sourceRevision = (git rev-parse HEAD)
        samples = $samples
        disks = @(Get-Disk | Select-Object Number, BusType, Size)
        partitions = @(Get-Partition | Where-Object DriveLetter | Select-Object DriveLetter, DiskNumber, Size)
        volumes = @(Get-Volume | Where-Object DriveLetter | Select-Object DriveLetter, FileSystem, SizeRemaining, HealthStatus)
    } | ConvertTo-Json -Depth 6
    return
}
$instructions = [ordered]@{}
@('Sse2', 'Sse42', 'Avx', 'Avx2', 'Aes', 'Bmi2', 'Avx512F') | ForEach-Object {
    $t = "System.Runtime.Intrinsics.X86.$_" -as [type]
    $instructions[$_] = if ($t) { $t.GetProperty('IsSupported').GetValue($null) } else { $null }
}
$tools = @('node', 'npm', 'git', 'gh', 'expand.exe', 'dism.exe', 'tar.exe',
    'makecab.exe', '7z.exe', 'signtool.exe', 'dumpbin.exe', 'coreinfo.exe', 'wsl.exe') |
    ForEach-Object { [pscustomobject]@{ name = $_; onPath = [bool](Get-Command $_ -ErrorAction SilentlyContinue) } }
[ordered]@{
    schemaVersion = 1
    scope = 'Read-only host snapshot, not ingestion benchmark; PATH absence is not installation absence'
    observedAt = [DateTime]::UtcNow.ToString('o')
    sourceRevision = (git rev-parse HEAD)
    cpu = @($cpu | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors,
        MaxClockSpeed, Architecture, AddressWidth, VirtualizationFirmwareEnabled,
        SecondLevelAddressTranslationExtensions, VMMonitorModeExtensions)
    runtimeInstructionSupport = $instructions
    os = $os | Select-Object Caption, Version, BuildNumber, TotalVisibleMemorySize, FreePhysicalMemory
    memory = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity, Speed, ConfiguredClockSpeed, SMBIOSMemoryType)
    disks = @(Get-Disk | Select-Object Number, BusType, Size, PartitionStyle)
    physicalMedia = @(Get-PhysicalDisk | Select-Object MediaType, BusType, Size, HealthStatus)
    partitions = @(Get-Partition | Where-Object DriveLetter | Select-Object DriveLetter, DiskNumber, Type, Size)
    volumes = @(Get-Volume | Where-Object DriveLetter | Select-Object DriveLetter, FileSystem, Size, SizeRemaining, HealthStatus)
    interfaces = @(Get-NetAdapter | Select-Object InterfaceDescription, Status, LinkSpeed, MediaType, PhysicalMediaType)
    connectedIpInterfaces = @(Get-NetIPInterface | Where-Object ConnectionState -eq Connected |
        Select-Object AddressFamily, NlMtu, InterfaceMetric, Dhcp)
    defaultIpv4RouteCount = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Measure-Object).Count
    userProxyEnabled = [bool]((Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Internet Settings').ProxyEnable)
    services = @(Get-Service vmcompute, hns, vmms, WslService -ErrorAction SilentlyContinue | Select-Object Name, Status)
    samples = $samples
    processes = @(Get-Process | Group-Object ProcessName | ForEach-Object {
        [pscustomobject]@{ name = $_.Name; count = $_.Count;
            summedWorkingSetBytes = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum;
            summedPrivateBytes = ($_.Group | Measure-Object PrivateMemorySize64 -Sum).Sum }
    } | Sort-Object summedWorkingSetBytes -Descending | Select-Object -First 10)
    tools = @($tools)
    windowsToolVersions = @('expand.exe', 'dism.exe', 'tar.exe', 'makecab.exe', 'msdelta.dll', 'cabinet.dll') |
        ForEach-Object { $i = Get-Item -LiteralPath (Join-Path $env:WINDIR "System32/$_");
            [pscustomobject]@{ name = $_; version = $i.VersionInfo.FileVersion } }
    limitations = @('No throughput workload', 'No external network probe', 'No isolation enforcement trial',
        'Instruction subset reported through runtime, not exhaustive CPUID',
        'Summed working sets can double-count shared pages', 'No drive ownership or write suitability inferred')
} | ConvertTo-Json -Depth 8
