# Bounded local consistency checks; no URL fetches or payload processing.
$ErrorActionPreference = 'Stop'
$planningRoot = Split-Path $PSScriptRoot -Parent
$markdown = @(Get-ChildItem -LiteralPath $planningRoot -Filter '*.md')
$linkCount = 0
foreach ($file in $markdown) {
    $body = Get-Content -LiteralPath $file.FullName -Raw
    foreach ($match in [regex]::Matches($body, '\]\(([^\s\)]+)\)')) {
        $target = $match.Groups[1].Value
        if ($target -match '^(https?://|#)') { continue }
        $target = $target.Split('#')[0]
        if (-not (Test-Path -LiteralPath (Join-Path $file.DirectoryName $target))) {
            throw "Missing local link in $($file.Name): $target"
        }
        $linkCount++
    }
    if (([regex]::Matches($body, '(?m)^```').Count % 2) -ne 0) { throw "Unbalanced fences: $($file.Name)" }
}
$diagrams = [regex]::Matches((Get-Content (Join-Path $planningRoot 'ARCHITECTURE.md') -Raw), '(?m)^```mermaid').Count
if ($diagrams -ne 8) { throw 'Expected eight architecture diagrams' }
foreach ($script in Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1') {
    $parseErrors = $null
    $parseTokens = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($script.FullName, [ref]$parseTokens, [ref]$parseErrors)
    if ($parseErrors.Count -gt 0) { throw "PowerShell parse failure: $($script.Name)" }
}
$model = & node (Join-Path $PSScriptRoot 'estimate.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Model execution failed' }
$actual = $model | ConvertFrom-Json | ConvertTo-Json -Depth 15 -Compress
$saved = Get-Content (Join-Path $planningRoot 'estimate-scenarios.json') -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 15 -Compress
if ($actual -cne $saved) { throw 'Saved model output differs' }
@('host-assessment.json', 'runtime-assessment.json') | ForEach-Object {
    $null = Get-Content (Join-Path $planningRoot $_) -Raw | ConvertFrom-Json
}
"PASS: $($markdown.Count) documents, $linkCount local links, $diagrams Mermaid blocks, PowerShell syntax, JSON parsing and exact model replay. Mermaid rendering and external URL availability not checked."
