$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
. (Join-Path $repo 'scripts/historical-wua-bounded-output.ps1')
$pwsh = (Get-Command pwsh -ErrorAction Stop).Source
$fixture = Join-Path $PSScriptRoot 'historical-wua-output-fixture.ps1'
function Assert([bool]$condition, [string]$message) { if (-not $condition) { throw $message } }
function RunFixture([string]$scenario, [int]$stdoutLimit = 16, [int]$stderrLimit = 16, [int]$aggregateLimit = 32, [int]$deadlineMs = 10000) {
    Invoke-WinbinBoundedProcess -FileName $pwsh -Arguments @('-NoProfile', '-File', $fixture, '-Scenario', $scenario) `
        -StdoutLimit $stdoutLimit -StderrLimit $stderrLimit -AggregateLimit $aggregateLimit -DeadlineMs $deadlineMs
}

$normal = RunFixture 'normal'
Assert ($normal.ChildExited -and $normal.CollectorsCompleted -and -not $normal.LimitExceeded -and [Text.Encoding]::UTF8.GetString($normal.Stdout.Bytes) -eq 'ok') 'Normal child output changed.'
$exact = RunFixture 'exact' 7 8 15
Assert (-not $exact.LimitExceeded -and $exact.Stdout.ByteCount -eq 7) 'Exact stdout limit must pass.'
$over = RunFixture 'over' 7 8 15
Assert ($over.LimitExceeded -and $over.Stdout.ByteCount -eq 8 -and $over.Stdout.Bytes.Length -eq 7) 'One byte over stdout cap must fail with only the bounded prefix retained.'
$stderrOver = RunFixture 'stderr-over' 7 7 14
Assert ($stderrOver.LimitExceeded -and $stderrOver.StderrBytes -eq 8) 'One byte over stderr cap must fail.'
$simultaneous = RunFixture 'simultaneous' 6 6 12
Assert (-not $simultaneous.LimitExceeded -and $simultaneous.Stdout.ByteCount -eq 6 -and $simultaneous.StderrBytes -eq 6) 'Simultaneous streams at exact independent and aggregate limits must pass.'
$aggregate = RunFixture 'aggregate' 8 8 12
Assert ($aggregate.LimitExceeded) 'Aggregate stream cap must reject output within individual stream caps.'
$failure = RunFixture 'failure'
Assert ($failure.ChildExited -and $failure.ExitCode -eq 7 -and $failure.StderrBytes -eq 10) 'Child failure and bounded stderr accounting changed.'
$timeout = RunFixture 'timeout' 16 16 32 1000
Assert ($timeout.TimedOut -and $timeout.ChildExited -and $timeout.CollectorsCompleted -and $timeout.Stdout.ByteCount -eq 4 -and $timeout.StderrBytes -eq 10) 'Timed-out live child must be killed before its open streams are drained and collected.'
$recovery = RunFixture 'normal'
Assert ($recovery.ChildExited -and $recovery.CollectorsCompleted -and -not $recovery.LimitExceeded) 'A fresh child must recover after timeout cleanup.'
'bounded-output-regressions-passed'
