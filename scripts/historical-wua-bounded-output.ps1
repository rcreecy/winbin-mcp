Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

public sealed class WinbinWuaByteCounter {
    private readonly long limit;
    private long total;
    public WinbinWuaByteCounter(long maxBytes) { limit = maxBytes; }
    public bool Add(int count) {
        lock (this) {
            if (total > limit - count) { total = limit + 1; return true; }
            total += count;
            return false;
        }
    }
}

public sealed class WinbinWuaStreamCapture {
    public byte[] Bytes { get; set; }
    public long ByteCount { get; set; }
    public bool StreamLimitExceeded { get; set; }
    public bool AggregateLimitExceeded { get; set; }
}

public static class WinbinWuaBoundedOutput {
    public static async Task<WinbinWuaStreamCapture> ReadAsync(Stream source, int streamLimit,
        WinbinWuaByteCounter aggregate, Process process, bool retain) {
        using (var kept = new MemoryStream(Math.Min(streamLimit, 4096))) {
            var buffer = new byte[4096];
            long count = 0;
            bool streamExceeded = false;
            bool aggregateExceeded = false;
            int read;
            while ((read = await source.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) != 0) {
                bool streamHit = count > (long)streamLimit - read;
                count = streamHit ? (long)streamLimit + 1 : count + read;
                bool aggregateHit = aggregate.Add(read);
                if (retain && kept.Length < streamLimit) {
                    int keep = (int)Math.Min(read, streamLimit - kept.Length);
                    if (keep > 0) kept.Write(buffer, 0, keep);
                }
                if (streamHit || aggregateHit) {
                    streamExceeded |= streamHit;
                    aggregateExceeded |= aggregateHit;
                    try { if (!process.HasExited) process.Kill(true); } catch { }
                }
            }
            return new WinbinWuaStreamCapture {
                Bytes = retain ? kept.ToArray() : Array.Empty<byte>(),
                ByteCount = count,
                StreamLimitExceeded = streamExceeded,
                AggregateLimitExceeded = aggregateExceeded
            };
        }
    }
}
'@

function Invoke-WinbinBoundedProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$FileName,
        [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][ValidateRange(1, 1048576)][int]$StdoutLimit,
        [Parameter(Mandatory)][ValidateRange(1, 1048576)][int]$StderrLimit,
        [Parameter(Mandatory)][ValidateRange(1, 2097152)][int]$AggregateLimit,
        [Parameter(Mandatory)][ValidateRange(1, 60000)][int]$DeadlineMs
    )
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $FileName
    foreach ($argument in $Arguments) { $info.ArgumentList.Add($argument) }
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    $stdoutTask = $null
    $stderrTask = $null
    $timedOut = $false
    $collectorsCompleted = $false
    $started = $false
    $childExited = $false
    $exitCode = $null
    $stdout = $null
    $stderr = $null
    try {
        if (-not $process.Start()) { throw 'Unable to start bounded child.' }
        $started = $true
        $counter = [WinbinWuaByteCounter]::new($AggregateLimit)
        $stdoutTask = [WinbinWuaBoundedOutput]::ReadAsync($process.StandardOutput.BaseStream, $StdoutLimit, $counter, $process, $true)
        $stderrTask = [WinbinWuaBoundedOutput]::ReadAsync($process.StandardError.BaseStream, $StderrLimit, $counter, $process, $false)
        $finished = $process.WaitForExit($DeadlineMs)
        $timedOut = -not $finished
        if ($timedOut) { try { $process.Kill($true) } catch { } }
        $childExited = $process.WaitForExit(5000)
        if (-not $childExited) {
            try { if (-not $process.HasExited) { $process.Kill($true) } } catch {
                if (-not $process.HasExited) { throw 'WUA child termination fallback failed; manual inspection is required.' }
            }
            $childExited = $process.WaitForExit(5000)
        }
        if (-not $childExited -or -not $process.HasExited) { throw 'WUA child did not terminate after bounded cleanup fallback; manual inspection is required.' }
        try {
            $collectorsCompleted = [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($stdoutTask, $stderrTask), 5000)
        } catch {
            throw 'WUA output collectors failed; stopping without another child.'
        }
        if (-not $collectorsCompleted) { throw 'WUA output collectors did not finish; stopping without another child.' }
        if ($collectorsCompleted) {
            $stdout = $stdoutTask.GetAwaiter().GetResult()
            $stderr = $stderrTask.GetAwaiter().GetResult()
        }
        if ($childExited -and $process.HasExited) { $exitCode = $process.ExitCode }
        [pscustomobject]@{
            Stdout = $stdout
            StderrBytes = if ($stderr) { $stderr.ByteCount } else { 0L }
            LimitExceeded = [bool]($stdout -and ($stdout.StreamLimitExceeded -or $stdout.AggregateLimitExceeded)) -or
                [bool]($stderr -and ($stderr.StreamLimitExceeded -or $stderr.AggregateLimitExceeded))
            TimedOut = $timedOut
            CollectorsCompleted = $collectorsCompleted
            ChildExited = $childExited -and $process.HasExited
            ExitCode = $exitCode
        }
    } finally {
        if ($started -and -not $process.HasExited) {
            try { $process.Kill($true) } catch {
                if (-not $process.HasExited) { throw 'WUA final child termination failed; manual inspection is required.' }
            }
            if (-not $process.WaitForExit(5000)) { throw 'WUA final child cleanup exceeded its bounded wait; manual inspection is required.' }
        }
        $process.Dispose()
    }
}
