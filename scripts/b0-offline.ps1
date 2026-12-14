# Fixed B0 native supervisor. No network, acquisition, acquired-code execution or remote writes.
[CmdletBinding(DefaultParameterSetName='Process')]
param(
    [Parameter(Mandatory, ParameterSetName='Process')][string]$PackageRoot,
    [Parameter(Mandatory, ParameterSetName='Process')]
    [Parameter(Mandatory, ParameterSetName='ObserveCab')][string]$Workspace,
    [Parameter(Mandatory, ParameterSetName='Process')]
    [Parameter(Mandatory, ParameterSetName='ObserveCab')][string]$Report,
    [Parameter(Mandatory, ParameterSetName='ObserveCab')][string]$CabObservationInput,
    [Parameter(Mandatory, ParameterSetName='ObserveCab')][string]$CabObservationPlan,
    [Parameter(Mandatory, ParameterSetName='ObserveCab')][string]$CabObservationPlanSha256,
    [Parameter(ParameterSetName='Process')][string]$Manifest,
    [Parameter(ParameterSetName='Process')][switch]$Structural,
    [Parameter(ParameterSetName='Process')][switch]$StructuralIntelligence,
    [Parameter(ParameterSetName='Process')][switch]$StructuralDebug,
    [Parameter(ParameterSetName='Process')][switch]$StructuralVersion,
    [Parameter(ParameterSetName='Process')][switch]$StructuralLoadConfiguration,
    [Parameter(ParameterSetName='Process')][switch]$StructuralSignedEnvelope,
    [Parameter(ParameterSetName='Process')][switch]$StructuralSimilarity,
    [Parameter(ParameterSetName='Process')][switch]$StructuralChecksum,
    [Parameter(Mandatory, ParameterSetName='AssignmentFailure')][switch]$SelfTestAssignmentFailure,
    [Parameter(Mandatory, ParameterSetName='TimeoutRecovery')][switch]$SelfTestTimeoutRecovery,
    [Parameter(Mandatory, ParameterSetName='ResourcePlan')][switch]$SelfTestResourcePlan,
    [Parameter(Mandatory, ParameterSetName='ResourceExecution')][switch]$SelfTestResourceExecution,
    [Parameter(Mandatory, ParameterSetName='OutputBounds')][switch]$SelfTestOutputBounds,
    [Parameter(Mandatory, ParameterSetName='CabObservationFixture')][switch]$SelfTestCabObservation,
    [Parameter(Mandatory, ParameterSetName='Environment')][switch]$SelfTestEnvironment,
    [Parameter(Mandatory, ParameterSetName='ResourceExecution')][string]$ResourceManifest
)
$ErrorActionPreference = 'Stop'
if ((@($StructuralIntelligence, $StructuralDebug, $StructuralVersion, $StructuralLoadConfiguration, $StructuralSignedEnvelope, $StructuralSimilarity, $StructuralChecksum) | Where-Object { $_ }).Count -gt 1) { throw 'Choose one structural intelligence profile.' }
$repo = Split-Path $PSScriptRoot -Parent
$b0EnvironmentAllowlist = @('PATH', 'SystemRoot', 'WINDIR', 'SystemDrive', 'TEMP', 'TMP')
function Set-B0ChildEnvironment([Diagnostics.ProcessStartInfo]$StartInfo, [string]$TemporaryDirectory, [string]$SourceRevision) {
    $StartInfo.Environment.Clear()
    foreach ($name in $b0EnvironmentAllowlist) {
        $value = [Environment]::GetEnvironmentVariable($name)
        if ($null -ne $value) { $StartInfo.Environment[$name] = $value }
    }
    $StartInfo.Environment['NODE_OPTIONS'] = ''
    if ($TemporaryDirectory) {
        $StartInfo.Environment['TEMP'] = $TemporaryDirectory
        $StartInfo.Environment['TMP'] = $TemporaryDirectory
    }
    if ($SourceRevision) { $StartInfo.Environment['B0_SOURCE_REVISION'] = $SourceRevision }
}
$plan = {
    [ordered]@{
        experiment = 'B0-NATIVE-SELFTEST'; schemaVersion = 1; case = 'resource-exhaustion-plan'; execution = 'not-run'; reviewRequired = $true;
        target = @('assignment-success resource exhaustion', 'forced-allocation handling'); worker = 'inert Node child';
        networkRequests = 0; payloadDownloads = 0; payloadExecution = $false; packageRead = $false;
        limits = @{ memoryBytes = 2GB; transientBytes = 2GB; activeProcesses = 2; killOnClose = $true; deadlineSeconds = 1800 };
        safety = @{ noAllocationAttempted = $true; noPackageRead = $true; noNetwork = $true; noAutomaticRetry = $true; cleanupRequired = @('child exit', 'job disposal', 'fresh-job recovery') };
        evidencePredicate = @('assignment to the native job succeeds before the probe', 'the child allocation outcome is observed without trusting exit code alone', 'native job accounting records the bounded resource-limit outcome', 'kill-on-close leaves no child and disposal permits a fresh inert-child admission', 'the result reports the exact test cap and distinguishes test-only caps from the production 2 GiB limit');
        limitations = @('This mode only emits the reviewed scope; it does not allocate memory, start a child, read a package or exercise the native limit.', 'A separate independent review must approve the child allocation mechanism, exact safety cap and evidence predicate before any resource-exhaustion execution.')
    } | ConvertTo-Json -Depth 12
}
if ($SelfTestResourcePlan) { & $plan; exit 0 }
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'B0 requires 64-bit Windows PowerShell 7.' }
function Resolve-B0DrivePath([string]$Path) {
    if ($Path -match '^[\\/]{2}') { throw 'B0 requires a drive-qualified Windows path.' }
    $fullPath = [IO.Path]::GetFullPath($Path)
    if ($fullPath -notmatch '^[A-Za-z]:\\') { throw 'B0 requires a drive-qualified Windows path.' }
    return $fullPath
}
function Read-B0ResourceManifest([string]$Path) {
    $manifestPath = Resolve-B0DrivePath $Path
    $item = Get-Item -LiteralPath $manifestPath -ErrorAction SilentlyContinue
    if ($item -isnot [IO.FileInfo] -or ($item.Attributes -band ([IO.FileAttributes]::ReparsePoint -bor [IO.FileAttributes]::Device))) {
        throw 'Resource execution manifest must be an existing regular file.'
    }
    $manifestStream = [IO.File]::Open($manifestPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $manifestLength = $manifestStream.Length
        if ($manifestLength -gt 64KB) { throw 'Resource execution manifest exceeds its 64 KiB bound.' }
        $raw = [byte[]]::new([int]$manifestLength)
        $manifestStream.ReadExactly($raw, 0, $raw.Length)
        if ($manifestStream.ReadByte() -ne -1) { throw 'Resource execution manifest length changed during read.' }
    } finally { $manifestStream.Dispose() }
    try { $json = [Text.UTF8Encoding]::new($false, $true).GetString($raw) } catch { throw 'Resource execution manifest must be strict UTF-8.' }
    try { $manifest = $json | ConvertFrom-Json -AsHashtable } catch { throw 'Resource execution manifest is not valid JSON.' }
    $topLevel = @('manifestVersion','experiment','sourceRevision','supervisor','supervisorSha256','manifestSha256','execution','reviewStatus','worker','productionLimits','testCaps','hostAdmission','strategy','stopConditions','evidencePredicate','limitations')
    if ((@($manifest.Keys | ForEach-Object { [string]$_ } | Sort-Object) -join '|') -ne (($topLevel | Sort-Object) -join '|')) { throw 'Resource execution manifest schema is not exact.' }
    if ([int]$manifest.manifestVersion -ne 1 -or $manifest.experiment -ne 'E-HIST-B0-NATIVE-RESOURCE-EXECUTION-MANIFEST') { throw 'Resource execution manifest identity is unsupported.' }
    if ($manifest.execution -ne 'not-run' -or $manifest.reviewStatus -ne 'accepted') { throw 'Resource execution manifest must be reviewed and not previously run.' }
    if ($manifest.supervisor -ne 'scripts/b0-offline.ps1') { throw 'Resource execution manifest executable identity is unsupported.' }
    foreach ($field in @('sourceRevision','supervisorSha256','manifestSha256')) { if ([string]$manifest[$field] -notmatch '^[a-f0-9]{40,64}$') { throw "Resource execution manifest $field is malformed." } }
    $sourceRevision = (& git -C $repo rev-parse HEAD).Trim()
    if ($manifest.sourceRevision -ne $sourceRevision) { throw 'Resource execution manifest source revision is stale or mismatched.' }
    $supervisorSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($manifest.supervisorSha256 -ne $supervisorSha256) { throw 'Resource execution manifest supervisor digest is stale or mismatched.' }
    function Assert-ExactKeys($value, [string[]]$expected, [string]$name) {
        if ($null -eq $value -or -not ($value -is [hashtable])) { throw "Resource execution manifest $name must be an object." }
        if ((@($value.Keys | ForEach-Object { [string]$_ } | Sort-Object) -join '|') -ne (($expected | Sort-Object) -join '|')) { throw "Resource execution manifest $name schema is not exact." }
    }
    $limits = $manifest.productionLimits; $caps = $manifest.testCaps; $worker = $manifest.worker; $host = $manifest.hostAdmission; $strategy = $manifest.strategy
    Assert-ExactKeys $worker @('kind','script','packageRead','payloadExecution','networkRequests') 'worker'
    Assert-ExactKeys $limits @('memoryBytes','transientBytes','activeProcesses','deadlineSeconds','killOnClose') 'productionLimits'
    Assert-ExactKeys $caps @('jobMemoryBytes','allocationAttemptBytes','childTimeoutMs','cleanupWaitMs','outputBytes') 'testCaps'
    Assert-ExactKeys $host @('cpuPercentLessThan','freePhysicalMemoryBytesAtLeast','driveCFreeBytesAtLeast') 'hostAdmission'
    Assert-ExactKeys $strategy @('jobMemoryCapIsTestOnly','preserveProductionLimitAssertion','allocation','assignment','outcome','recovery') 'strategy'
    if ($limits.memoryBytes -ne 2147483648 -or $limits.transientBytes -ne 2147483648 -or $limits.activeProcesses -ne 2 -or $limits.deadlineSeconds -ne 1800 -or $limits.killOnClose -ne $true) { throw 'Resource execution manifest production limits are not exact.' }
    if ($caps.jobMemoryBytes -ne 67108864 -or $caps.allocationAttemptBytes -ne 100663296 -or $caps.childTimeoutMs -ne 2000 -or $caps.cleanupWaitMs -ne 5000 -or $caps.outputBytes -ne 65536) { throw 'Resource execution manifest test caps are not exact.' }
    if ($worker.kind -ne 'inert-node-child' -or $worker.packageRead -ne $false -or $worker.payloadExecution -ne $false -or $worker.networkRequests -ne 0) { throw 'Resource execution manifest worker scope is not exact.' }
    if ($host.cpuPercentLessThan -ne 80 -or $host.freePhysicalMemoryBytesAtLeast -ne 27917287424 -or $host.driveCFreeBytesAtLeast -ne 21474836480) { throw 'Resource execution manifest host admission is not exact.' }
    if ($strategy.jobMemoryCapIsTestOnly -ne $true -or $strategy.preserveProductionLimitAssertion -ne $true -or $strategy.allocation -ne 'Buffer.alloc followed by page-touching writes; no file or package input' -or $strategy.assignment -ne 'assign the inert child before allocation and record native assignment success' -or $strategy.outcome -ne 'observe child termination, native job terminated-process accounting and peak job memory; do not infer resource exhaustion from exit code alone' -or $strategy.recovery -ne 'dispose the kill-on-close job, confirm child exit, then admit and clean up a fresh inert child in a new job') { throw 'Resource execution manifest strategy is not exact.' }
    $expectedStops = @('host admission or existing B0 resource floor is not satisfied','native test cap does not round-trip exactly before child start','allocation request would exceed 100663296 bytes','child or job count would exceed the two-process bound','the child does not terminate within 5000 ms after job disposal','any network, package read, payload execution, cache mutation or automatic retry is observed')
    if (@($manifest.stopConditions).Count -ne $expectedStops.Count -or (Compare-Object @($manifest.stopConditions) $expectedStops)) { throw 'Resource execution manifest stop conditions are not exact.' }
    $expectedEvidence = @('assignment succeeds before the allocation attempt','test-only 64 MiB job cap and 96 MiB allocation request are recorded distinctly from the production 2 GiB limit','native accounting records a bounded terminated-process/resource-limit outcome','kill-on-close disposal leaves no child and a fresh inert-child admission succeeds','private create-new evidence binds source revision, supervisor digest, exact caps, counters and cleanup results')
    if (@($manifest.evidencePredicate).Count -ne $expectedEvidence.Count -or (Compare-Object @($manifest.evidencePredicate) $expectedEvidence)) { throw 'Resource execution manifest evidence predicate is not exact.' }
    $expectedLimitations = @('This manifest is a review-gated execution scope, not a run or resource-exhaustion result.','The lowered 64 MiB job cap is test-only; a future run must not claim that it measures exhaustion at the production 2 GiB threshold.','No execution is admissible until independent review accepts this exact manifest and its implementation path.')
    if (@($manifest.limitations).Count -ne $expectedLimitations.Count -or (Compare-Object @($manifest.limitations) $expectedLimitations)) { throw 'Resource execution manifest limitations are not exact.' }
    $canonical = [ordered]@{
        manifestVersion = [int]$manifest.manifestVersion; experiment = [string]$manifest.experiment; sourceRevision = [string]$manifest.sourceRevision; supervisor = [string]$manifest.supervisor; supervisorSha256 = [string]$manifest.supervisorSha256; execution = [string]$manifest.execution; reviewStatus = [string]$manifest.reviewStatus;
        worker = [ordered]@{ kind = [string]$worker.kind; script = [string]$worker.script; packageRead = [bool]$worker.packageRead; payloadExecution = [bool]$worker.payloadExecution; networkRequests = [int]$worker.networkRequests };
        productionLimits = [ordered]@{ memoryBytes = [int64]$limits.memoryBytes; transientBytes = [int64]$limits.transientBytes; activeProcesses = [int]$limits.activeProcesses; deadlineSeconds = [int]$limits.deadlineSeconds; killOnClose = [bool]$limits.killOnClose };
        testCaps = [ordered]@{ jobMemoryBytes = [int64]$caps.jobMemoryBytes; allocationAttemptBytes = [int64]$caps.allocationAttemptBytes; childTimeoutMs = [int]$caps.childTimeoutMs; cleanupWaitMs = [int]$caps.cleanupWaitMs; outputBytes = [int]$caps.outputBytes };
        hostAdmission = [ordered]@{ cpuPercentLessThan = [int]$host.cpuPercentLessThan; freePhysicalMemoryBytesAtLeast = [int64]$host.freePhysicalMemoryBytesAtLeast; driveCFreeBytesAtLeast = [int64]$host.driveCFreeBytesAtLeast };
        strategy = [ordered]@{ jobMemoryCapIsTestOnly = [bool]$strategy.jobMemoryCapIsTestOnly; preserveProductionLimitAssertion = [bool]$strategy.preserveProductionLimitAssertion; allocation = [string]$strategy.allocation; assignment = [string]$strategy.assignment; outcome = [string]$strategy.outcome; recovery = [string]$strategy.recovery }; stopConditions = @($manifest.stopConditions); evidencePredicate = @($manifest.evidencePredicate); limitations = @($manifest.limitations)
    }
    $canonicalBytes = [Text.Encoding]::UTF8.GetBytes(($canonical | ConvertTo-Json -Depth 20 -Compress)); $sha = [Security.Cryptography.SHA256]::Create(); try { $computed = ([Convert]::ToHexString($sha.ComputeHash($canonicalBytes))).ToLowerInvariant() } finally { $sha.Dispose() }
    if ($manifest.manifestSha256 -ne $computed) { throw 'Resource execution manifest canonical metadata digest is mismatched.' }
    [ordered]@{ manifestVersion = [int]$manifest.manifestVersion; manifestSha256 = [string]$manifest.manifestSha256; sourceRevision = [string]$manifest.sourceRevision; supervisor = [string]$manifest.supervisor; supervisorSha256 = [string]$manifest.supervisorSha256; productionLimits = $limits; testCaps = $caps }
}
# Kernel enforces aggregate committed memory/process count and closes the entire family on failure.
# Primary contracts: JOBOBJECT_EXTENDED_LIMIT_INFORMATION; BASIC_AND_IO_ACCOUNTING_INFORMATION.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
public sealed class B0Job : IDisposable {
  [StructLayout(LayoutKind.Sequential)] public struct BasicLimit {
    public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinWorkingSet, MaxWorkingSet;
    public uint ActiveProcesses; public UIntPtr Affinity; public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] public struct Io {
    public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
  }
  [StructLayout(LayoutKind.Sequential)] public struct Extended {
    public BasicLimit Basic; public Io Io; public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)] public struct BasicAccounting {
    public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
    public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
  }
  [StructLayout(LayoutKind.Sequential)] public struct Accounting { public BasicAccounting Basic; public Io Io; }
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Extended info, uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Extended info, uint size, IntPtr length);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, uint size, IntPtr length);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  IntPtr handle;
  public const ulong ProductionJobMemoryBytes = 2UL * 1024 * 1024 * 1024;
  public B0Job() : this(ProductionJobMemoryBytes) { }
  public B0Job(ulong jobMemoryBytes) {
    if (jobMemoryBytes == 0) throw new ArgumentOutOfRangeException(nameof(jobMemoryBytes));
    handle = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero); if (handle == IntPtr.Zero) throw new Win32Exception();
    var limits = new Extended();
    limits.Basic.Flags = 0x2000 | 0x200 | 0x8; // kill-on-close, aggregate commit, active process bound
    limits.Basic.ActiveProcesses = 2; limits.JobMemory = (UIntPtr)jobMemoryBytes;
    if (!SetInformationJobObject(handle, 9, ref limits, (uint)Marshal.SizeOf<Extended>())) { Dispose(); throw new Win32Exception(); }
    var actual = Limits();
    if (actual.Basic.Flags != limits.Basic.Flags || actual.Basic.ActiveProcesses != 2 || actual.JobMemory.ToUInt64() != jobMemoryBytes) { Dispose(); throw new InvalidOperationException("Native B0 limits did not round-trip."); }
  }
  public void Assign(IntPtr process) { if (!AssignProcessToJobObject(handle, process)) throw new Win32Exception(); }
  public Extended Limits() { Extended value; if (!QueryInformationJobObject(handle, 9, out value, (uint)Marshal.SizeOf<Extended>(), IntPtr.Zero)) throw new Win32Exception(); return value; }
  public Accounting Counters() { Accounting value; if (!QueryInformationJobObject(handle, 8, out value, (uint)Marshal.SizeOf<Accounting>(), IntPtr.Zero)) throw new Win32Exception(); return value; }
  public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
}
public sealed class B0OutputBudget {
  readonly long aggregateLimit;
  long bytesRead;
  int exceeded;
  public B0OutputBudget(long limit) { if (limit <= 0) throw new ArgumentOutOfRangeException(nameof(limit)); aggregateLimit = limit; }
  public long AggregateLimit { get { return aggregateLimit; } }
  public long BytesRead { get { return Interlocked.Read(ref bytesRead); } }
  public bool Exceeded { get { return Volatile.Read(ref exceeded) != 0; } }
  public long AddBytes(int count) {
    long total = Interlocked.Add(ref bytesRead, count);
    if (total > aggregateLimit) Interlocked.Exchange(ref exceeded, 1);
    return total;
  }
}
public sealed class B0BoundedOutput : IDisposable {
  readonly Process owner;
  readonly Stream source;
  readonly long streamLimit;
  readonly B0OutputBudget budget;
  readonly object retainedLock = new object();
  readonly byte[] retained;
  readonly Task completion;
  long bytesRead;
  int retainedCount;
  int exceeded;
  public B0BoundedOutput(Process process, Stream input, long perStreamLimit, B0OutputBudget sharedBudget) {
    if (process == null || input == null || perStreamLimit <= 0 || perStreamLimit > int.MaxValue || sharedBudget == null) throw new ArgumentOutOfRangeException();
    owner = process; source = input; streamLimit = perStreamLimit; budget = sharedBudget;
    retained = new byte[(int)perStreamLimit];
    completion = Task.Run((Func<Task>)DrainAsync);
  }
  async Task DrainAsync() {
    byte[] chunk = new byte[4096];
    while (true) {
      int read;
      try { read = await source.ReadAsync(chunk, 0, chunk.Length, CancellationToken.None).ConfigureAwait(false); }
      catch (IOException) { if (owner.HasExited) return; throw; }
      if (read == 0) return;
      long streamBytes = Interlocked.Add(ref bytesRead, read);
      long aggregateBytes = budget.AddBytes(read);
      if (streamBytes > streamLimit || aggregateBytes > budget.AggregateLimit) {
        if (Interlocked.Exchange(ref exceeded, 1) == 0) {
          try { if (!owner.HasExited) owner.Kill(true); } catch { }
        }
        continue;
      }
      lock (retainedLock) { Buffer.BlockCopy(chunk, 0, retained, retainedCount, read); retainedCount += read; }
    }
  }
  public Task Completion { get { return completion; } }
  public long BytesRead { get { return Interlocked.Read(ref bytesRead); } }
  public int RetainedBytes { get { return Volatile.Read(ref retainedCount); } }
  public bool Exceeded { get { return Volatile.Read(ref exceeded) != 0 || budget.Exceeded; } }
  public string GetText() {
    completion.GetAwaiter().GetResult();
    int count = Volatile.Read(ref retainedCount);
    using (var input = new MemoryStream(retained, 0, count, false, true))
    using (var reader = new StreamReader(input, Encoding.UTF8, true)) return reader.ReadToEnd();
  }
  public void Dispose() { Array.Clear(retained, 0, retained.Length); }
}
'@
function Start-B0BoundedOutput([Diagnostics.Process]$Process, [long]$StdoutLimit, [long]$StderrLimit, [long]$AggregateLimit) {
    $budget = [B0OutputBudget]::new($AggregateLimit)
    [pscustomobject]@{
        Budget = $budget
        Stdout = [B0BoundedOutput]::new($Process, $Process.StandardOutput.BaseStream, $StdoutLimit, $budget)
        Stderr = [B0BoundedOutput]::new($Process, $Process.StandardError.BaseStream, $StderrLimit, $budget)
    }
}
function Complete-B0BoundedOutput($Capture) {
    $captureError = $null
    try { $Capture.Stdout.Completion.GetAwaiter().GetResult() | Out-Null } catch { $captureError = $_ }
    try { $Capture.Stderr.Completion.GetAwaiter().GetResult() | Out-Null } catch { if (-not $captureError) { $captureError = $_ } }
    if ($captureError) { throw $captureError }
}
function Assert-B0OutputWithinBounds($Capture) {
    if ($Capture.Stdout.Exceeded -or $Capture.Stderr.Exceeded -or $Capture.Budget.Exceeded) { throw 'B0 child output exceeded collection-time byte limits; child termination and retained state require inspection.' }
}
function Set-B0CabObservationArguments([Diagnostics.ProcessStartInfo]$StartInfo, [string]$Worker, [string]$InputPath, [string]$PlanPath, [string]$PlanSha256) {
    $compiled = Join-Path $repo 'dist'
    @( '--permission', "--allow-fs-read=$compiled", "--allow-fs-read=$InputPath", "--allow-fs-read=$PlanPath",
        '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings',
        $Worker, $InputPath, $PlanPath, $PlanSha256) | ForEach-Object { $StartInfo.ArgumentList.Add($_) }
}
function Get-B0CabObservationRuntimeHashes {
    $paths = @(
        'scripts/b0-cab-observe.js',
        'src/cab.js',
        'src/errors.js',
        'src/historical-streaming-identity.js',
        'src/retained-evidence-file.js'
    )
    $hashes = [ordered]@{}
    foreach ($path in $paths) {
        $hashes[$path] = (Get-FileHash -LiteralPath (Join-Path $repo "dist/$path") -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    return $hashes
}
function Confirm-B0CabObservationRuntime($Expected) {
    $observed = Get-B0CabObservationRuntimeHashes
    foreach ($path in $Expected.Keys) {
        if ($observed[$path] -cne $Expected[$path]) { throw 'A compiled CAB observation module changed during measurement.' }
    }
}
function Start-B0AssignedInput([B0Job]$Job, [Diagnostics.Process]$Process) {
    $Job.Assign($Process.Handle)
    $Process.StandardInput.WriteLine('B0-JOB-ASSIGNED')
    $Process.StandardInput.Close()
}

function Invoke-B0BoundedOutputFixture([string]$Code, [long]$PerStreamLimit, [long]$AggregateLimit, [int]$DeadlineMs = 2000) {
    $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $start.WorkingDirectory = $repo; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    Set-B0ChildEnvironment $start '' ''
    $start.ArgumentList.Add('-e'); $start.ArgumentList.Add($Code)
    $process = [Diagnostics.Process]::new(); $process.StartInfo = $start; $capture = $null; $timedOut = $false; $childExited = $false; $started = $false
    try {
        if (-not $process.Start()) { throw 'Could not start B0 output-bounds fixture child.' }
        $started = $true
        $capture = Start-B0BoundedOutput $process $PerStreamLimit $PerStreamLimit $AggregateLimit
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (-not $process.HasExited -and -not $capture.Stdout.Exceeded -and -not $capture.Stderr.Exceeded -and $timer.ElapsedMilliseconds -lt $DeadlineMs) { $process.WaitForExit(20) | Out-Null }
        $timedOut = -not $process.HasExited -and $timer.ElapsedMilliseconds -ge $DeadlineMs
        if (($timedOut -or $capture.Stdout.Exceeded -or $capture.Stderr.Exceeded) -and -not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(5000)) { throw 'B0 output-bounds fixture child did not terminate.' }
        }
        $childExited = $process.HasExited
        Complete-B0BoundedOutput $capture
        [pscustomobject]@{
            Stdout = $capture.Stdout.GetText(); Stderr = $capture.Stderr.GetText();
            StdoutBytes = $capture.Stdout.BytesRead; StderrBytes = $capture.Stderr.BytesRead; AggregateBytes = $capture.Budget.BytesRead;
            StdoutRetainedBytes = $capture.Stdout.RetainedBytes; StderrRetainedBytes = $capture.Stderr.RetainedBytes;
            OutputExceeded = $capture.Stdout.Exceeded -or $capture.Stderr.Exceeded -or $capture.Budget.Exceeded;
            TimedOut = $timedOut; ChildExited = $childExited; ExitCode = $process.ExitCode
        }
    } finally {
        try {
            if ($started -and -not $process.HasExited) { $process.Kill($true); if (-not $process.WaitForExit(5000)) { throw 'B0 output-bounds fixture cleanup failed.' } }
            if ($capture) { Complete-B0BoundedOutput $capture }
        } finally {
            try { if ($capture) { $capture.Stdout.Dispose(); $capture.Stderr.Dispose() } }
            finally { $process.Dispose() }
        }
    }
}
$resourceTestMemoryBytes = [UInt64](64MB)
if ($SelfTestEnvironment) {
    $env:WINBIN_TEST_SENTINEL = 'must-not-reach-child'
    $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $start.WorkingDirectory = $repo; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    Set-B0ChildEnvironment $start '' ''
    $start.ArgumentList.Add('-e')
    $start.ArgumentList.Add('process.stdout.write(JSON.stringify({keys:Object.keys(process.env).sort(),nodeOptions:process.env.NODE_OPTIONS,sentinel:process.env.WINBIN_TEST_SENTINEL}))')
    $expectedKeys = @($b0EnvironmentAllowlist | Where-Object { $null -ne [Environment]::GetEnvironmentVariable($_) }) + 'NODE_OPTIONS'
    $process = [Diagnostics.Process]::new(); $process.StartInfo = $start; $capture = $null; $started = $false
    try {
        if (-not $process.Start()) { throw 'Could not start B0 environment self-test child.' }
        $started = $true
        $capture = Start-B0BoundedOutput $process 4096 4096 8192
        if (-not $process.WaitForExit(5000)) { $process.Kill($true); if (-not $process.WaitForExit(5000)) { throw 'B0 environment self-test child did not terminate.' }; throw 'B0 environment self-test child exceeded its deadline.' }
        Complete-B0BoundedOutput $capture; Assert-B0OutputWithinBounds $capture
        if ($process.ExitCode -ne 0) { throw 'B0 environment self-test child failed.' }
        $result = $capture.Stdout.GetText() | ConvertFrom-Json
        if ($result.sentinel -or $result.nodeOptions -ne '' -or (Compare-Object @($result.keys) @($expectedKeys | Sort-Object))) { throw 'B0 child environment differs from the explicit allowlist.' }
        [ordered]@{ experiment = 'B0-NATIVE-SELFTEST'; case = 'environment-allowlist'; environmentKeys = @($result.keys); sentinelAbsent = $true; nodeOptionsEmpty = $true; networkRequests = 0; packageRead = $false; payloadExecution = $false } | ConvertTo-Json -Depth 4
    } finally {
        try {
            if ($started -and -not $process.HasExited) { $process.Kill($true); if (-not $process.WaitForExit(5000)) { throw 'B0 environment self-test child cleanup failed.' } }
            if ($capture) { Complete-B0BoundedOutput $capture }
        } finally {
            try { if ($capture) { $capture.Stdout.Dispose(); $capture.Stderr.Dispose() } }
            finally { $process.Dispose() }
        }
    }
    exit 0
}
if ($SelfTestOutputBounds) {
    $exact = Invoke-B0BoundedOutputFixture 'const a=Buffer.alloc(16384,65),b=Buffer.alloc(16384,66);let n=2;function done(){if(--n===0)process.exit(7)}process.stdout.write(a,done);process.stderr.write(b,done)' 16384 32768
    $perStream = Invoke-B0BoundedOutputFixture 'process.stdout.write("X".repeat(65))' 64 128
    $aggregate = Invoke-B0BoundedOutputFixture 'process.stdout.write("O".repeat(48));process.stderr.write("E".repeat(33))' 64 80
    $timeout = Invoke-B0BoundedOutputFixture 'setInterval(()=>{},1000)' 64 128 100
    $recovery = Invoke-B0BoundedOutputFixture 'process.stdout.write("recovered")' 64 128
    if ($exact.OutputExceeded -or $exact.StdoutBytes -ne 16384 -or $exact.StderrBytes -ne 16384 -or $exact.AggregateBytes -ne 32768 -or $exact.StdoutRetainedBytes -ne 16384 -or $exact.StderrRetainedBytes -ne 16384) { throw 'B0 output self-test exact-limit case failed.' }
    if ($exact.ExitCode -ne 7 -or $exact.Stdout -cnotmatch '^A{16384}$' -or $exact.Stderr -cnotmatch '^B{16384}$') { throw 'B0 output self-test child-failure case failed.' }
    if (-not $perStream.OutputExceeded -or -not $perStream.ChildExited -or $perStream.StdoutBytes -le 64 -or $perStream.StdoutRetainedBytes -gt 64) { throw 'B0 output self-test one-byte-over case failed.' }
    if ($exact.OutputExceeded -or $exact.StdoutBytes -eq 0 -or $exact.StderrBytes -eq 0) { throw 'B0 output self-test simultaneous-stream case failed.' }
    if (-not $aggregate.OutputExceeded -or -not $aggregate.ChildExited -or $aggregate.AggregateBytes -le 80 -or ($aggregate.StdoutRetainedBytes + $aggregate.StderrRetainedBytes) -gt 80) { throw 'B0 output self-test aggregate-limit case failed.' }
    if (-not $timeout.TimedOut -or -not $timeout.ChildExited) { throw 'B0 output self-test timeout cleanup case failed.' }
    if ($recovery.OutputExceeded -or $recovery.Stdout -ne 'recovered' -or $recovery.ExitCode -ne 0) { throw 'B0 output self-test fresh-child recovery case failed.' }
    [ordered]@{ experiment = 'B0-NATIVE-SELFTEST'; case = 'streaming-output-bounds'; perStreamLimitBytes = 64; aggregateLimitBytes = 128; normalOutput = $true; exactLimit = $true; oneByteBeyondRejected = $true; simultaneousStreamsDrained = $true; aggregateExceededRejected = $true; timeoutChildExited = $true; childFailureRetainedWithinBounds = $true; freshChildRecovery = $true; networkRequests = 0; packageRead = $false; payloadExecution = $false } | ConvertTo-Json -Depth 4
    exit 0
}
if ($SelfTestResourceExecution) {
    $validatedManifest = Read-B0ResourceManifest $ResourceManifest
    $resourceManifestSha256 = $validatedManifest.manifestSha256
    $allocationBytes = 96MB; $childTimeoutMs = 2000; $cleanupWaitMs = 5000; $outputBytes = 64KB
    # Host admission remains mandatory even for this opt-in test-only path.
    $memory = Get-CimInstance Win32_OperatingSystem
    $pressure = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
    if ($memory.FreePhysicalMemory * 1KB -lt 26GB) { throw 'B0 requires 2 GiB plus 24 GiB available physical memory.' }
    if ($pressure.PercentProcessorTime -ge 80) { throw 'B0 admission deferred while CPU pressure is at least 80 percent.' }
    if ((Get-Volume -DriveLetter C).SizeRemaining -lt 20GB) { throw 'C: safety floor not met.' }
    $admission = [ordered]@{
        cpuPercent = $pressure.PercentProcessorTime
        availableMiB = [Math]::Floor($memory.FreePhysicalMemory / 1024)
        driveFreeBytes = (Get-Volume -DriveLetter C).SizeRemaining
    }
    $allocationCode = 'process.stdin.setEncoding("utf8");let input="";process.stdin.on("data",d=>{input+=d;if(input.includes("B0-RESOURCE-ASSIGNED")){process.stdout.write("ALLOCATE-START\n");const b=Buffer.alloc(100663296);for(let i=0;i<b.length;i+=4096)b[i]=1;process.stdout.write("ALLOCATED\n");setInterval(()=>{},1000)}})'
    $recoveryCode = 'process.stdin.setEncoding("utf8");process.stdin.on("data",d=>{if(d.includes("B0-RESOURCE-ASSIGNED"))setInterval(()=>{},1000)})'
    function Start-B0ResourceChild([string]$code) {
        $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
        $start.WorkingDirectory = $repo; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
        $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
        Set-B0ChildEnvironment $start '' ''
        $start.ArgumentList.Add('-e'); $start.ArgumentList.Add($code)
        $process = [Diagnostics.Process]::new(); $process.StartInfo = $start
        if (-not $process.Start()) { throw 'Could not start native resource self-test child.' }
        return $process
    }
    $job = $null; $process = $null; $outputCapture = $null; $assignmentSucceeded = $false; $allocationAttempted = $false; $fallbackUsed = $false; $timeoutObserved = $false; $jobDisposed = $false; $childExited = $false; $childExitCode = $null; $counters = $null; $limits = $null; $stdout = ''; $stderr = ''
    try {
        $job = [B0Job]::new($resourceTestMemoryBytes); $limits = $job.Limits()
        if ($limits.JobMemory.ToUInt64() -ne $resourceTestMemoryBytes) { throw 'Native resource self-test memory cap did not round-trip.' }
        $process = Start-B0ResourceChild $allocationCode
        $outputCapture = Start-B0BoundedOutput $process $outputBytes $outputBytes (2 * $outputBytes)
        $job.Assign($process.Handle); $assignmentSucceeded = $true; $process.StandardInput.WriteLine('B0-RESOURCE-ASSIGNED'); $process.StandardInput.Close()
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (-not $process.HasExited -and $timer.ElapsedMilliseconds -lt $childTimeoutMs) { Assert-B0OutputWithinBounds $outputCapture; Start-Sleep -Milliseconds 25 }
        $timeoutObserved = $timer.ElapsedMilliseconds -ge $childTimeoutMs -and -not $process.HasExited
        if ($timeoutObserved) {
            try { $process.Kill($true) } catch {
                if (-not $process.HasExited) { throw }
            }
            if (-not $process.WaitForExit($cleanupWaitMs)) {
                $fallbackUsed = $true
                try { if (-not $process.HasExited) { $process.Kill($true) } } catch {
                    if (-not $process.HasExited) { throw }
                }
                if (-not $process.WaitForExit($cleanupWaitMs)) { throw 'Native resource self-test child did not terminate after bounded kill fallback.' }
            }
        }
        Complete-B0BoundedOutput $outputCapture; Assert-B0OutputWithinBounds $outputCapture
        $counters = $job.Counters(); $limits = $job.Limits()
    } finally {
        if ($job) { $job.Dispose(); $jobDisposed = $true }
        if ($process) {
            if (-not $process.HasExited -and -not $process.WaitForExit($cleanupWaitMs)) {
                $fallbackUsed = $true
                try { if (-not $process.HasExited) { $process.Kill($true) } } catch {
                    if (-not $process.HasExited) { throw }
                }
                if (-not $process.WaitForExit($cleanupWaitMs)) { throw 'Native resource self-test child did not terminate after bounded kill fallback.' }
            }
            $childExited = $process.HasExited; if ($childExited) { $childExitCode = $process.ExitCode }
            try {
                if ($outputCapture) {
                    try { Complete-B0BoundedOutput $outputCapture; $stdout = $outputCapture.Stdout.GetText(); $stderr = $outputCapture.Stderr.GetText() }
                    finally { $outputCapture.Stdout.Dispose(); $outputCapture.Stderr.Dispose() }
                }
            } finally { $process.Dispose() }
        }
    }
    $allocationAttempted = $stdout -match '(?m)^ALLOCATE-START\s*$'
    $terminatedProcesses = if ($counters) { [int]$counters.Basic.TerminatedProcesses } else { 0 }
    $peakJobMemoryBytes = if ($limits) { [UInt64]$limits.PeakJobMemory.ToUInt64() } else { 0 }
    $resourceOutcome = if (-not $allocationAttempted) { 'incomplete' } elseif ($terminatedProcesses -gt 0 -and $peakJobMemoryBytes -ge $resourceTestMemoryBytes) { 'resource-limited' } elseif ($timeoutObserved) { 'timeout' } elseif ($childExited) { 'child-exited-before-bound' } else { 'unknown' }
    $recoveryJob = $null; $recovery = $null; $recoveryCapture = $null; $recoveryAssignmentSucceeded = $false; $recoveryFallbackUsed = $false; $recoveryJobDisposed = $false; $recoveryChildExited = $false
    try {
        $recoveryJob = [B0Job]::new($resourceTestMemoryBytes); $recovery = Start-B0ResourceChild $recoveryCode
        $recoveryCapture = Start-B0BoundedOutput $recovery $outputBytes $outputBytes (2 * $outputBytes)
        $recoveryJob.Assign($recovery.Handle); $recoveryAssignmentSucceeded = $true; $recovery.StandardInput.WriteLine('B0-RESOURCE-ASSIGNED'); $recovery.StandardInput.Close()
    } finally {
        if ($recoveryJob) { $recoveryJob.Dispose(); $recoveryJobDisposed = $true }
        if ($recovery) {
            if (-not $recovery.HasExited -and -not $recovery.WaitForExit($cleanupWaitMs)) {
                $recoveryFallbackUsed = $true
                try { if (-not $recovery.HasExited) { $recovery.Kill($true) } } catch {
                    if (-not $recovery.HasExited) { throw }
                }
                if (-not $recovery.WaitForExit($cleanupWaitMs)) { throw 'Native resource self-test recovery child did not terminate after bounded kill fallback.' }
            }
            $recoveryChildExited = $recovery.HasExited
            try {
                if ($recoveryCapture) {
                    try { Complete-B0BoundedOutput $recoveryCapture; $recoveryStdout = $recoveryCapture.Stdout.GetText(); $recoveryStderr = $recoveryCapture.Stderr.GetText() }
                    finally { $recoveryCapture.Stdout.Dispose(); $recoveryCapture.Stderr.Dispose() }
                }
            } finally { $recovery.Dispose() }
        }
    }
    if (-not $assignmentSucceeded -or -not $allocationAttempted -or $fallbackUsed -or -not $childExited -or -not $jobDisposed -or $resourceOutcome -notin @('resource-limited', 'timeout') -or -not $recoveryAssignmentSucceeded -or $recoveryFallbackUsed -or -not $recoveryJobDisposed -or -not $recoveryChildExited) { throw 'Native resource self-test did not satisfy its timeout/allocation accounting predicate.' }
    [ordered]@{
        experiment = 'B0-NATIVE-SELFTEST'; schemaVersion = 1; case = 'resource-execution';
        manifestVersion = $validatedManifest.manifestVersion; manifestSha256 = $validatedManifest.manifestSha256; sourceRevision = $validatedManifest.sourceRevision; supervisor = $validatedManifest.supervisor; supervisorSha256 = $validatedManifest.supervisorSha256; hashSemantics = @{ manifest = 'canonical-metadata-utf8'; supervisor = 'raw-executable-bytes' };
        assignmentSucceeded = $assignmentSucceeded; allocationAttempted = $allocationAttempted; fallbackUsed = $fallbackUsed; resourceOutcome = $resourceOutcome; timeoutObserved = $timeoutObserved; childExited = $childExited; childExitCode = $childExitCode; jobDisposed = $jobDisposed;
        terminatedProcesses = $terminatedProcesses; peakJobMemoryBytes = $peakJobMemoryBytes; recoveryAssignmentSucceeded = $recoveryAssignmentSucceeded; recoveryFallbackUsed = $recoveryFallbackUsed; recoveryChildExited = $recoveryChildExited; recoveryJobDisposed = $recoveryJobDisposed;
        testCapBytes = $resourceTestMemoryBytes; allocationAttemptBytes = $allocationBytes; childTimeoutMs = $childTimeoutMs; cleanupWaitMs = $cleanupWaitMs; outputBytes = $outputBytes;
        stdout = $stdout; stderr = $stderr; recoveryStdout = $recoveryStdout; recoveryStderr = $recoveryStderr; admission = $admission;
        networkRequests = 0; packageRead = $false; payloadDownloads = 0; payloadExecution = $false;
        productionLimits = @{ memoryBytes = 2GB; transientBytes = 2GB; activeProcesses = 2; killOnClose = $true; deadlineSeconds = 1800 };
        limitations = @('The child is an inert Node self-test, not an acquired binary or package worker.', 'The test-only cap is not production-threshold exhaustion; production B0 retains its hard-coded 2 GiB default.', 'No package, network, payload or cache operation is permitted.')
    } | ConvertTo-Json -Depth 12
    exit 0
}
if ($SelfTestCabObservation) {
    $fixtureWorker = Join-Path $repo 'dist/scripts/b0-cab-observe.js'
    if (-not (Test-Path -LiteralPath $fixtureWorker -PathType Leaf)) { throw 'Build the CAB observation worker before running its fixture.' }
    $fixtureRoot = [IO.Directory]::CreateTempSubdirectory('winbin-b0-observe-').FullName
    $inputFile = Join-Path $fixtureRoot 'authored.cab'
    $planFile = Join-Path $fixtureRoot 'observation.json'
    $fixtureProcess = $null; $fixtureJob = $null; $capture = $null; $started = $false
    try {
        # One authored, uncompressed CAB member with one nonzero block checksum.
        $cab = [byte[]]::new(81)
        [Text.Encoding]::ASCII.GetBytes('MSCF').CopyTo($cab, 0)
        [BitConverter]::GetBytes([uint32]81).CopyTo($cab, 8)
        [BitConverter]::GetBytes([uint32]44).CopyTo($cab, 16)
        $cab[24] = 3; $cab[25] = 1; $cab[26] = 1; $cab[28] = 1
        [BitConverter]::GetBytes([uint32]72).CopyTo($cab, 36)
        $cab[40] = 1; $cab[44] = 1
        [Text.Encoding]::ASCII.GetBytes('fixture.bin').CopyTo($cab, 60)
        [BitConverter]::GetBytes([uint32](0x00010001 -bxor 42)).CopyTo($cab, 72)
        $cab[76] = 1; $cab[78] = 1; $cab[80] = 42
        [IO.File]::WriteAllBytes($inputFile, $cab)
        $packageSha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($cab)).ToLowerInvariant()
        $expectedMember = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([byte[]]@(42))).ToLowerInvariant()
        $plan = @{
            schemaVersion = 1; operation = 'member'; inputPath = $inputFile; packageBytes = $cab.Length
            packageSha256 = $packageSha; sourceEvidenceSha256 = ('b' * 64); memberOrdinal = 0
        } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($planFile, $plan, [Text.UTF8Encoding]::new($false))
        $planSha = (Get-FileHash -LiteralPath $planFile -Algorithm SHA256).Hash.ToLowerInvariant()
        $runtimeHashes = Get-B0CabObservationRuntimeHashes
        $fixtureStart = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
        $fixtureStart.WorkingDirectory = $repo; $fixtureStart.UseShellExecute = $false; $fixtureStart.CreateNoWindow = $true
        $fixtureStart.RedirectStandardInput = $true; $fixtureStart.RedirectStandardOutput = $true; $fixtureStart.RedirectStandardError = $true
        Set-B0ChildEnvironment $fixtureStart $fixtureRoot ('a' * 40)
        Set-B0CabObservationArguments $fixtureStart $fixtureWorker $inputFile $planFile $planSha
        $fixtureJob = [B0Job]::new(); $fixtureProcess = [Diagnostics.Process]::new(); $fixtureProcess.StartInfo = $fixtureStart
        if (-not $fixtureProcess.Start()) { throw 'Could not start the authored CAB observation fixture.' }
        $started = $true
        $capture = Start-B0BoundedOutput $fixtureProcess 8192 8192 16384
        Start-B0AssignedInput $fixtureJob $fixtureProcess
        if (-not $fixtureProcess.WaitForExit(15000)) { throw 'Authored CAB observation fixture exceeded its deadline.' }
        Complete-B0BoundedOutput $capture; Assert-B0OutputWithinBounds $capture
        if ($fixtureProcess.ExitCode -ne 0 -or $capture.Stderr.BytesRead -ne 0) { throw 'Authored CAB observation worker failed.' }
        $result = $capture.Stdout.GetText() | ConvertFrom-Json
        if ($result.experiment -cne 'B0-CAB-OBSERVATION' -or $result.planSha256 -cne $planSha -or $result.sha256 -cne $packageSha -or
            $result.member.sha256 -cne $expectedMember -or $result.member.bytes -ne 1 -or $result.member.checksummedBlocks -ne 1) {
            throw 'Authored CAB observation did not reproduce the expected measurement.'
        }
        Confirm-B0CabObservationRuntime $runtimeHashes
        $counters = $fixtureJob.Counters(); $jobLimits = $fixtureJob.Limits()
        $fixtureResult = [ordered]@{
            experiment = 'B0-NATIVE-SELFTEST'; schemaVersion = 1; case = 'cab-observation'; authoredInput = $true
            assignmentSucceeded = $true; childExited = $fixtureProcess.HasExited; planMatched = $true; memberMatched = $true; runtimeMatched = $true
            jobProcesses = $counters.Basic.TotalProcesses; activeProcessesAtEnd = $counters.Basic.ActiveProcesses
            memoryLimitBytes = $jobLimits.JobMemory.ToUInt64(); activeProcessLimit = $jobLimits.Basic.ActiveProcesses
            networkRequests = 0; payloadDownloads = 0; payloadExecution = $false
        }
    } finally {
        try {
            if ($fixtureJob) { $fixtureJob.Dispose() }
            if ($started -and -not $fixtureProcess.HasExited) {
                $fixtureProcess.Kill($true)
                if (-not $fixtureProcess.WaitForExit(5000)) { throw 'Authored CAB observation fixture cleanup failed.' }
            }
            if ($capture) { Complete-B0BoundedOutput $capture }
        } finally {
            if ($capture) { $capture.Stdout.Dispose(); $capture.Stderr.Dispose() }
            if ($fixtureProcess) { $fixtureProcess.Dispose() }
            [IO.File]::Delete($planFile); [IO.File]::Delete($inputFile); [IO.Directory]::Delete($fixtureRoot)
        }
    }
    $fixtureResult['jobDisposed'] = $true
    $fixtureResult['fixtureFilesRemoved'] = $true
    $fixtureResult | ConvertTo-Json -Depth 5
    exit 0
}
if ($SelfTestAssignmentFailure -or $SelfTestTimeoutRecovery) {
    if ($Manifest -or ($Structural -or $StructuralIntelligence -or $StructuralDebug -or $StructuralVersion -or $StructuralLoadConfiguration -or $StructuralSignedEnvelope -or $StructuralSimilarity -or $StructuralChecksum)) { throw 'The native assignment-failure self-test cannot be combined with a package manifest or processing profile.' }
    $testStart = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $testStart.WorkingDirectory = $repo; $testStart.UseShellExecute = $false; $testStart.CreateNoWindow = $true
    Set-B0ChildEnvironment $testStart '' ''
    $testStart.ArgumentList.Add('-e'); $testStart.ArgumentList.Add('setInterval(() => {}, 1000)')
    if ($SelfTestAssignmentFailure) {
        $testJob = [B0Job]::new(); $testProcess = [Diagnostics.Process]::new(); $testProcess.StartInfo = $testStart
        $testStarted = $false; $assignmentError = $null; $childExited = $false
        try {
            if (-not $testProcess.Start()) { throw 'Could not start native assignment-failure self-test child.' }
            $testStarted = $true
            try { $testJob.Assign([IntPtr]::Zero) } catch { $assignmentError = $_.Exception.GetType().FullName }
        } finally {
            $testJob.Dispose()
            try {
                if ($testStarted -and -not $testProcess.HasExited) { $testProcess.Kill($true); if (-not $testProcess.WaitForExit(5000)) { throw 'Native assignment-failure self-test child did not terminate.' } }
                $childExited = $testProcess.HasExited
            } finally { $testProcess.Dispose() }
        }
        if (-not $assignmentError -or -not $childExited) { throw 'Native assignment-failure self-test did not prove rejection and child cleanup.' }
        [ordered]@{
            experiment = 'B0-NATIVE-SELFTEST'; schemaVersion = 1; case = 'assignment-failure';
            assignmentRejected = $true; childExited = $childExited; jobDisposed = $true;
            networkRequests = 0; payloadDownloads = 0; payloadExecution = $false;
            limits = @{ memoryBytes = 2GB; activeProcesses = 2; killOnClose = $true; deadlineSeconds = 1800 };
            limitations = @('The child is an inert Node self-test, not an acquired binary or package worker.', 'This proves invalid native assignment rejection and child cleanup only; forced allocation, timeout and assignment-success resource exhaustion remain separate tests.')
        } | ConvertTo-Json -Depth 8
    } else {
        $testTimeoutMs = 1000
        $timeoutJob = [B0Job]::new(); $timeoutProcess = [Diagnostics.Process]::new(); $timeoutProcess.StartInfo = $testStart
        $timeoutStarted = $false; $assignmentSucceeded = $false; $timeoutObserved = $false; $timeoutJobDisposed = $false; $timeoutChildExited = $false
        try {
            if (-not $timeoutProcess.Start()) { throw 'Could not start native timeout self-test child.' }
            $timeoutStarted = $true
            $timeoutJob.Assign($timeoutProcess.Handle); $assignmentSucceeded = $true
            $timer = [Diagnostics.Stopwatch]::StartNew()
            while (-not $timeoutProcess.HasExited -and $timer.ElapsedMilliseconds -lt $testTimeoutMs) { Start-Sleep -Milliseconds 25 }
            $timeoutObserved = $timer.ElapsedMilliseconds -ge $testTimeoutMs -and -not $timeoutProcess.HasExited
        } finally {
            $timeoutJob.Dispose(); $timeoutJobDisposed = $true
            try {
                if ($timeoutStarted -and -not $timeoutProcess.HasExited -and -not $timeoutObserved) { $timeoutProcess.Kill($true) }
                if ($timeoutStarted -and -not $timeoutProcess.WaitForExit(5000)) { throw 'Native timeout self-test child did not terminate.' }
                $timeoutChildExited = $timeoutProcess.HasExited
            } finally { $timeoutProcess.Dispose() }
        }
        if (-not $assignmentSucceeded -or -not $timeoutObserved -or -not $timeoutJobDisposed -or -not $timeoutChildExited) { throw 'Native timeout self-test did not prove timeout and cleanup.' }
        $recoveryJob = [B0Job]::new(); $recoveryProcess = [Diagnostics.Process]::new(); $recoveryProcess.StartInfo = $testStart
        $recoveryStarted = $false; $recoveryAssignmentSucceeded = $false; $recoveryJobDisposed = $false; $recoveryChildExited = $false
        try {
            if (-not $recoveryProcess.Start()) { throw 'Could not start native timeout-recovery self-test child.' }
            $recoveryStarted = $true
            $recoveryJob.Assign($recoveryProcess.Handle); $recoveryAssignmentSucceeded = $true
        } finally {
            $recoveryJob.Dispose(); $recoveryJobDisposed = $true
            try {
                if ($recoveryStarted -and -not $recoveryProcess.HasExited -and -not $recoveryProcess.WaitForExit(5000)) { throw 'Native timeout-recovery child did not terminate.' }
                $recoveryChildExited = $recoveryProcess.HasExited
            } finally { $recoveryProcess.Dispose() }
        }
        if (-not $recoveryAssignmentSucceeded -or -not $recoveryJobDisposed -or -not $recoveryChildExited) { throw 'Native timeout self-test did not prove recovery after cleanup.' }
        [ordered]@{
            experiment = 'B0-NATIVE-SELFTEST'; schemaVersion = 1; case = 'timeout-recovery';
            assignmentSucceeded = $assignmentSucceeded; timeoutObserved = $timeoutObserved; childExited = $timeoutChildExited; jobDisposed = $timeoutJobDisposed;
            recoveryAssignmentSucceeded = $recoveryAssignmentSucceeded; recoveryChildExited = $recoveryChildExited; recoveryJobDisposed = $recoveryJobDisposed;
            testTimeoutMs = $testTimeoutMs; networkRequests = 0; payloadDownloads = 0; payloadExecution = $false;
            limits = @{ memoryBytes = 2GB; activeProcesses = 2; killOnClose = $true; deadlineSeconds = 1800 };
            limitations = @('The children are inert Node self-tests, not acquired binaries or package workers.', 'This proves a bounded supervisor timeout, kill-on-close cleanup and a fresh-job recovery only; the normal 30-minute worker deadline, forced allocation and assignment-success resource exhaustion remain separate limits.')
        } | ConvertTo-Json -Depth 8
    }
    exit 0
}
$worker = Join-Path $repo 'dist/scripts/b0-offline.js'
$observeCab = $PSCmdlet.ParameterSetName -eq 'ObserveCab'
if ($observeCab) { $worker = Join-Path $repo 'dist/scripts/b0-cab-observe.js' }
$workspacePath = Resolve-B0DrivePath $Workspace
$packagePath = if ($observeCab) { Resolve-B0DrivePath $CabObservationInput } else { Resolve-B0DrivePath $PackageRoot }
$reportPath = Resolve-B0DrivePath $Report
$manifestPath = if ($observeCab) { Resolve-B0DrivePath $CabObservationPlan } elseif ($Manifest) { Resolve-B0DrivePath $Manifest } else { $null }
if ($observeCab -and $CabObservationPlanSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'CAB observation requires the reviewed plan SHA-256.' }
if (-not (Test-Path -LiteralPath $worker -PathType Leaf)) { throw 'Build B0 before running.' }
if (Test-Path -LiteralPath $reportPath) { throw 'B0 report already exists; preserve prior evidence.' }
if ($manifestPath -and -not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    if ($observeCab) { throw 'CAB observation plan must be an existing file.' }
    throw 'B1 package manifest must be an existing regular file.'
}
if (-not $observeCab -and $manifestPath -and -not ($Structural -or $StructuralIntelligence -or $StructuralDebug -or $StructuralVersion -or $StructuralLoadConfiguration -or $StructuralSignedEnvelope -or $StructuralSimilarity -or $StructuralChecksum)) { throw 'A B1 package manifest requires a structural profile.' }
# Admission is refreshed for each actual run; prior snapshots do not supply capacity credits.
$memory = Get-CimInstance Win32_OperatingSystem
$pressure = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
if ($memory.FreePhysicalMemory * 1KB -lt 26GB) { throw 'B0 requires 2 GiB plus 24 GiB available physical memory.' }
if ($pressure.PercentProcessorTime -ge 80) { throw 'B0 admission deferred while CPU pressure is at least 80 percent.' }
if ((Get-Volume -DriveLetter C).SizeRemaining -lt 20GB) { throw 'C: safety floor not met.' }
$start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
$start.WorkingDirectory = $repo; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
$start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
if ($observeCab) {
    Set-B0CabObservationArguments $start $worker $packagePath $manifestPath $CabObservationPlanSha256
} else {
    $workerArgs = @('--max-old-space-size=128', $worker, '--offline', $packagePath, $workspacePath)
    if ($StructuralChecksum) { $workerArgs += '--structural-checksum' } elseif ($StructuralSimilarity) { $workerArgs += '--structural-similarity' } elseif ($StructuralSignedEnvelope) { $workerArgs += '--structural-signed-envelope' } elseif ($StructuralLoadConfiguration) { $workerArgs += '--structural-load-configuration' } elseif ($StructuralVersion) { $workerArgs += '--structural-version' } elseif ($StructuralDebug) { $workerArgs += '--structural-debug' } elseif ($StructuralIntelligence) { $workerArgs += '--structural-intelligence' } elseif ($Structural) { $workerArgs += '--structural' }
    if ($manifestPath) { $workerArgs += '--manifest'; $workerArgs += $manifestPath }
    $workerArgs | ForEach-Object { $start.ArgumentList.Add($_) }
}
$reportLimit = if ($StructuralIntelligence -or $StructuralDebug -or $StructuralVersion -or $StructuralLoadConfiguration -or $StructuralSignedEnvelope -or $StructuralSimilarity -or $StructuralChecksum) { 4MB } else { 65536 }
$diagnosticLimit = 65536
$aggregateOutputLimit = $reportLimit + $diagnosticLimit
$runtimeHashes = if ($observeCab) { Get-B0CabObservationRuntimeHashes } else { $null }
Set-B0ChildEnvironment $start $workspacePath ((& git -C $repo rev-parse HEAD).Trim())
$job = [B0Job]::new(); $process = [Diagnostics.Process]::new(); $process.StartInfo = $start
$startedProcess = $false; $outputCapture = $null
$timer = [Diagnostics.Stopwatch]::StartNew(); $sampledWorkspacePeak = 0L; $sampleCount = 0
try {
    if (-not $process.Start()) { throw 'Could not start B0 coordinator.' }
    $startedProcess = $true
    $outputCapture = Start-B0BoundedOutput $process $reportLimit $diagnosticLimit $aggregateOutputLimit
    Start-B0AssignedInput $job $process
    while (-not $process.WaitForExit(100)) {
        Assert-B0OutputWithinBounds $outputCapture
        if ($timer.Elapsed.TotalMinutes -ge 30) { throw 'B0 exceeded 30-minute deadline; job closed, retained state requires inspection.' }
        # B0 writes only the bounded private SQLite database/journal and lock. No proprietary transient extraction tree.
        $size = 0L
        if (Test-Path -LiteralPath $workspacePath) {
            foreach ($item in Get-ChildItem -LiteralPath $workspacePath -File -Force) {
                if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'B0 workspace contains a redirected file.' }
                $size += $item.Length
            }
        }
        $sampledWorkspacePeak = [Math]::Max($sampledWorkspacePeak, $size); $sampleCount++
        if ($size -gt 2GB) { throw 'B0 transient reservation exceeded.' }
    }
    Complete-B0BoundedOutput $outputCapture
    Assert-B0OutputWithinBounds $outputCapture
    $text = $outputCapture.Stdout.GetText(); $diagnostic = $outputCapture.Stderr.GetText()
    if ($process.ExitCode -ne 0) {
        if ([Text.Encoding]::UTF8.GetByteCount($diagnostic) -le 65536) {
            $failureFile = [IO.File]::Open($reportPath + '.failure.log', [IO.FileMode]::CreateNew)
            try { $bytes = [Text.UTF8Encoding]::new($false).GetBytes($diagnostic); $failureFile.Write($bytes) } finally { $failureFile.Dispose() }
        }
        throw "B0 failed with exit code $($process.ExitCode); private diagnostics and state require inspection."
    }
    $result = $text | ConvertFrom-Json
    $counters = $job.Counters(); $limits = $job.Limits()
    $reportValue = [ordered]@{
        experiment = 'B0-NATIVE-JOB'; observedAt = [DateTime]::UtcNow.ToString('o'); result = $result
        wallMs = $timer.Elapsed.TotalMilliseconds
        familyUserCpuMs = $counters.Basic.UserTime / 10000.0; familyKernelCpuMs = $counters.Basic.KernelTime / 10000.0
        familyPeakCommittedBytes = $limits.PeakJobMemory.ToUInt64(); totalProcesses = $counters.Basic.TotalProcesses
        activeProcessesAtEnd = $counters.Basic.ActiveProcesses; limitTerminatedProcesses = $counters.Basic.TerminatedProcesses
        nativeLimitFlags = $limits.Basic.Flags; nativeActiveProcessLimit = $limits.Basic.ActiveProcesses; nativeJobMemoryLimit = $limits.JobMemory.ToUInt64()
        admissionCpuPercent = $pressure.PercentProcessorTime; admissionAvailableMiB = [Math]::Floor($memory.FreePhysicalMemory / 1024)
        workspaceVolume = [IO.Path]::GetPathRoot($workspacePath); supervisorSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
        sourceWorkingTreeDirty = [bool]((& git -C $repo status --porcelain) -join '')
        jobReadTransferBytes = $counters.Io.ReadBytes; jobWriteTransferBytes = $counters.Io.WriteBytes
        sampledWorkspacePeakBytes = $sampledWorkspacePeak; sampleCount = $sampleCount; sampleIntervalMs = 100
        limits = @{ memoryBytes = 2GB; transientBytes = 2GB; activeProcesses = 2; processingWorkers = 1; deadlineSeconds = 1800 }
        limitations = @('Job I/O includes all handles, pipes and runtime/module reads, not physical disk traffic.',
            'Peak committed memory is kernel job accounting, not resident RAM or a per-process RSS sum.',
            'Workspace peak is sampled; SQLite max-page count separately bounds writer growth.',
            'Supervisor PowerShell overhead is outside the processing job.',
            'No throughput extrapolation, placement advantage or historical pair acceptance.')
    }
    if ($observeCab) {
        Confirm-B0CabObservationRuntime $runtimeHashes
        $reportValue['workerSha256'] = $runtimeHashes['scripts/b0-cab-observe.js']
        $reportValue['runtimeModuleSha256'] = $runtimeHashes
    }
    $encoded = $reportValue | ConvertTo-Json -Depth 16
    $stream = [IO.File]::Open($reportPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $bytes = [Text.UTF8Encoding]::new($false).GetBytes($encoded); $stream.Write($bytes); $stream.Flush($true) } finally { $stream.Dispose() }
    $encoded
} finally {
    $job.Dispose()
    try {
        # Assignment can fail before the child belongs to this job. Process.Dispose is not termination.
        if ($startedProcess -and -not $process.HasExited) { $process.Kill($true); if (-not $process.WaitForExit(5000)) { throw 'B0 child termination needs manual inspection.' } }
        if ($outputCapture) {
            try { Complete-B0BoundedOutput $outputCapture }
            finally { $outputCapture.Stdout.Dispose(); $outputCapture.Stderr.Dispose() }
        }
    } finally { $process.Dispose() }
}
