param([Parameter(Mandatory)][ValidateSet('normal', 'exact', 'over', 'stderr-over', 'simultaneous', 'aggregate', 'timeout', 'failure')][string]$Scenario)
$stdout = [Console]::OpenStandardOutput()
$stderr = [Console]::OpenStandardError()
switch ($Scenario) {
    'normal' { $bytes = [Text.Encoding]::UTF8.GetBytes('ok'); $stdout.Write($bytes, 0, $bytes.Length) }
    'exact' { $bytes = [Text.Encoding]::UTF8.GetBytes('{"x":1}'); $stdout.Write($bytes, 0, $bytes.Length) }
    'over' { $bytes = [Text.Encoding]::UTF8.GetBytes('12345678'); $stdout.Write($bytes, 0, $bytes.Length) }
    'stderr-over' { $bytes = [Text.Encoding]::UTF8.GetBytes('12345678'); $stderr.Write($bytes, 0, $bytes.Length) }
    'simultaneous' {
        $outBytes = [Text.Encoding]::UTF8.GetBytes('123456')
        $errBytes = [Text.Encoding]::UTF8.GetBytes('abcdef')
        $stdout.Write($outBytes, 0, $outBytes.Length)
        $stderr.Write($errBytes, 0, $errBytes.Length)
    }
    'aggregate' {
        $outBytes = [Text.Encoding]::UTF8.GetBytes('123456')
        $errBytes = [Text.Encoding]::UTF8.GetBytes('abcdefg')
        $stdout.Write($outBytes, 0, $outBytes.Length)
        $stderr.Write($errBytes, 0, $errBytes.Length)
    }
    'timeout' {
        $outBytes = [Text.Encoding]::UTF8.GetBytes('live')
        $errBytes = [Text.Encoding]::UTF8.GetBytes('diagnostic')
        $stdout.Write($outBytes, 0, $outBytes.Length)
        $stderr.Write($errBytes, 0, $errBytes.Length)
        Start-Sleep -Seconds 5
    }
    'failure' {
        $outBytes = [Text.Encoding]::UTF8.GetBytes('{"x":1}')
        $errBytes = [Text.Encoding]::UTF8.GetBytes('diagnostic')
        $stdout.Write($outBytes, 0, $outBytes.Length)
        $stderr.Write($errBytes, 0, $errBytes.Length)
        exit 7
    }
}
