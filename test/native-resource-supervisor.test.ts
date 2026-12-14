import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import ts from 'typescript';

const execFileAsync = promisify(execFile);

test('B0 replay identity lists every local runtime module of the coordinator and parser entry points', async () => {
  const entry = new URL('../scripts/b0-offline.js', import.meta.url);
  const source = await readFile(entry, 'utf8');
  const inventory = /const modules = \[([^\]]+)\]/.exec(source)?.[1];
  assert.ok(inventory, 'B0 must declare the modules hashed into its replay key');
  const files = new Set(Array.from(inventory.matchAll(/'([^']+)'/g), ([, module]) => new URL(module!, entry).href));
  for (const root of ['b0-offline.js', 'b0-package.js', 'parse-package.js']) assert.ok(files.has(new URL(root, entry).href), root);
  const missing = new Set<string>();
  for (const file of files) {
    const compiled = await readFile(new URL(file), 'utf8');
    for (const { fileName } of ts.preProcessFile(compiled).importedFiles) {
      if (fileName.startsWith('.') && !files.has(new URL(fileName, file).href)) missing.add(fileName);
    }
  }
  assert.deepEqual([...missing].sort(), []);
});


test('CAB observation receipt covers the complete compiled runtime import closure', async () => {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const declared = /function Get-B0CabObservationRuntimeHashes \{\s+\$paths = @\(([^)]+)\)/.exec(source)?.[1];
  assert.ok(declared, 'expected a fixed receipt inventory');
  const compiled = new URL('../', import.meta.url);
  const paths = new Set(Array.from(declared.matchAll(/'([^']+)'/g), ([, path]) => new URL(path!, compiled).href));
  const visited = new Set<string>();
  const pending = [new URL('scripts/b0-cab-observe.js', compiled).href];
  for (const file of pending) {
    if (visited.has(file)) continue;
    visited.add(file);
    const content = await readFile(new URL(file), 'utf8');
    for (const { fileName } of ts.preProcessFile(content).importedFiles) {
      if (fileName.startsWith('.')) pending.push(new URL(fileName, file).href);
    }
  }
  assert.deepEqual(paths, visited);
});

async function resourceBranch(): Promise<string> {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const start = source.indexOf('if ($SelfTestResourceExecution) {');
  const end = source.indexOf('$worker = Join-Path $repo', start);
  assert.ok(start >= 0 && end > start, 'resource execution branch must remain present');
  return source.slice(start, end);
}

test('resource self-test has bounded cleanup for children outside the job', async () => {
  const source = await resourceBranch();
  const timeout = source.indexOf('$timeoutObserved = $timer.ElapsedMilliseconds');
  const timeoutKill = source.indexOf('$process.Kill($true)', timeout);
  const timeoutDrain = source.indexOf('Complete-B0BoundedOutput $outputCapture', timeout);
  assert.ok(timeout >= 0 && timeoutKill > timeout && timeoutDrain > timeoutKill, 'resource timeout must kill before draining redirected output');
  assert.match(source, /if \(-not \$process\.HasExited -and -not \$process\.WaitForExit\(\$cleanupWaitMs\)\) \{[\s\S]*?\$process\.Kill\(\$true\)/);
  assert.match(source, /if \(-not \$recovery\.HasExited -and -not \$recovery\.WaitForExit\(\$cleanupWaitMs\)\) \{[\s\S]*?\$recovery\.Kill\(\$true\)/);
});

test('resource outcome requires allocation acknowledgement and retains bounded diagnostics', async () => {
  const source = await resourceBranch();
  assert.match(source, /ALLOCATE-START/);
  assert.match(source, /\$allocationAttempted = \$stdout -match/);
  assert.match(source, /\$resourceOutcome = if \(-not \$allocationAttempted\)/);
  assert.match(source, /\$fallbackUsed -or/);
  assert.match(source, /\$recoveryFallbackUsed -or/);
  assert.match(source, /stdout = \$stdout; stderr = \$stderr/);
  assert.match(source, /recoveryStdout = \$recoveryStdout; recoveryStderr = \$recoveryStderr/);
});

test('resource self-test enforces host admission before creating a child', async () => {
  const source = await resourceBranch();
  const hostMemory = source.indexOf('Get-CimInstance Win32_OperatingSystem');
  const hostCpu = source.indexOf('Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor');
  const hostDisk = source.indexOf('Get-Volume -DriveLetter C');
  const child = source.indexOf('Start-B0ResourceChild');
  assert.ok(hostMemory >= 0 && hostCpu > hostMemory && hostDisk > hostCpu && child > hostDisk);
});

test('resource execution requires an external reviewed manifest before child start', async () => {
  const source = await resourceBranch();
  const fullSource = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const validation = source.indexOf('Read-B0ResourceManifest $ResourceManifest');
  const child = source.indexOf('Start-B0ResourceChild');
  assert.ok(validation >= 0 && child > validation, 'manifest validation must precede child creation');
  assert.match(fullSource, /\[Parameter\(Mandatory, ParameterSetName='ResourceExecution'\)\]\[string\]\$ResourceManifest/);
  assert.match(fullSource, /reviewStatus -ne 'accepted'/);
  assert.match(fullSource, /source revision is stale or mismatched/);
  assert.match(fullSource, /supervisor digest is stale or mismatched/);
});

test('resource manifest enforces exact scope and canonical digest', async () => {
  const source = await resourceBranch();
  const fullSource = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  assert.match(fullSource, /Resource execution manifest schema is not exact/);
  assert.match(fullSource, /production limits are not exact/);
  assert.match(fullSource, /test caps are not exact/);
  assert.match(fullSource, /host admission is not exact/);
  assert.match(fullSource, /strategy is not exact/);
  assert.match(fullSource, /stop conditions are not exact/);
  assert.match(fullSource, /Compare-Object/);
  assert.match(fullSource, /canonical metadata digest is mismatched/);
  assert.match(source, /manifestSha256 = \$validatedManifest\.manifestSha256/);
});

test('B0 admits operator paths before probing them and bounds manifest reads before allocation', async () => {
  const source = await readFile('scripts/b0-offline.ps1', 'utf8');
  const reader = source.slice(source.indexOf('function Read-B0ResourceManifest'), source.indexOf('$topLevel ='));
  assert.doesNotMatch(reader, /ReadAllBytes/);
  const pathCheck = reader.indexOf('Resolve-B0DrivePath $Path');
  const open = reader.indexOf('[IO.File]::Open');
  const length = reader.indexOf('$manifestLength -gt 64KB');
  const allocation = reader.indexOf('[byte[]]::new');
  const read = reader.indexOf('.ReadExactly');
  assert.ok(pathCheck >= 0 && open > pathCheck && length > open && allocation > length && read > allocation);
  assert.match(reader, /\.ReadByte\(\) -ne -1/);
  const normal = source.slice(source.indexOf("$worker = Join-Path $repo 'dist/scripts/b0-offline.js'"));
  const firstProbe = normal.indexOf('Test-Path');
  for (const name of ['Workspace', 'PackageRoot', 'Report', 'Manifest']) {
    const check = normal.indexOf('Resolve-B0DrivePath $' + name);
    assert.ok(check >= 0 && check < firstProbe, name);
  }
});

test('Windows B0 preflight rejects remote path forms and reads only bounded manifest fixtures',
  { skip: process.platform !== 'win32', timeout: 30_000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'winbin-b0-preflight-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const exact = Buffer.alloc(65536, 32);
    exact.write('{}');
    await writeFile(join(dir, 'exact.json'), exact);
    await writeFile(join(dir, 'oversized.json'), Buffer.alloc(65537, 32));
    const command = [
      "$ErrorActionPreference = 'Stop'",
      '$tokens = $null; $parseErrors = $null',
      "$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PWD 'scripts/b0-offline.ps1'), [ref] $tokens, [ref] $parseErrors)",
      "if ($parseErrors.Count) { throw 'B0 supervisor did not parse.' }",
      "$helpers = @($ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -in @('Resolve-B0DrivePath', 'Read-B0ResourceManifest') }, $false))",
      "if ($helpers.Count -ne 2) { throw 'Expected two B0 preflight helpers.' }",
      'foreach ($definition in $helpers) { . ([scriptblock]::Create($definition.Extent.Text)) }',
      'function Assert-Refused($action, $expected) {',
      '    try { & $action | Out-Null } catch { if ($_.Exception.Message -eq $expected) { return }; throw }',
      "    throw 'Expected the preflight to refuse the fixture.'",
      '}',
      "foreach ($candidate in @('\\\\fixture.invalid\\share\\inert', '//fixture.invalid/share/inert', '\\\\?\\C:\\inert', '\\\\.\\pipe\\inert')) {",
      "    Assert-Refused { Resolve-B0DrivePath $candidate } 'B0 requires a drive-qualified Windows path.'",
      '}',
      "if ((Resolve-B0DrivePath 'local-fixture.json') -ne [IO.Path]::GetFullPath('local-fixture.json')) { throw 'Local path resolution changed.' }",
      "Assert-Refused { Read-B0ResourceManifest (Join-Path $env:WINBIN_B0_PREFLIGHT_TEST_ROOT 'exact.json') } 'Resource execution manifest schema is not exact.'",
      "Assert-Refused { Read-B0ResourceManifest (Join-Path $env:WINBIN_B0_PREFLIGHT_TEST_ROOT 'oversized.json') } 'Resource execution manifest exceeds its 64 KiB bound.'",
      "Write-Output 'preflight-boundaries-verified'",
    ];
    const encoded = Buffer.from(command.join('\n'), 'utf16le').toString('base64');
    const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      timeout: 15_000, maxBuffer: 4096, windowsHide: true,
      env: { ...process.env, WINBIN_B0_PREFLIGHT_TEST_ROOT: dir },
    });
    assert.equal(stdout.trim(), 'preflight-boundaries-verified');
  });

test('resource receipt distinguishes canonical metadata from executable bytes', async () => {
  const source = await resourceBranch();
  assert.match(source, /hashSemantics = @\{ manifest = 'canonical-metadata-utf8'; supervisor = 'raw-executable-bytes' \}/);
  assert.match(source, /sourceRevision = \$validatedManifest\.sourceRevision/);
  assert.match(source, /supervisorSha256 = \$validatedManifest\.supervisorSha256/);
});

test('non-executing resource plan remains before manifest and child paths', async () => {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const plan = source.indexOf('if ($SelfTestResourcePlan) { & $plan; exit 0 }');
  const validation = source.indexOf('function Read-B0ResourceManifest');
  const child = source.indexOf('Start-B0ResourceChild');
  assert.ok(plan >= 0 && validation > plan && child > validation);
});

test('B0 child processes clear inherited environment and restore only the explicit platform allowlist', async () => {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  assert.match(source, /\$b0EnvironmentAllowlist = @\('PATH', 'SystemRoot', 'WINDIR', 'SystemDrive', 'TEMP', 'TMP'\)/);
  assert.match(source, /function Set-B0ChildEnvironment[\s\S]*?\$StartInfo\.Environment\.Clear\(\)[\s\S]*?\$StartInfo\.Environment\['NODE_OPTIONS'\] = ''/);
  assert.equal((source.match(/Set-B0ChildEnvironment \$start/g) ?? []).length, 4, 'resource, output-fixture, environment-test and normal workers must use the allowlist');
  assert.equal((source.match(/Set-B0ChildEnvironment \$testStart/g) ?? []).length, 1, 'assignment/timeout self-test child must use the allowlist');
  assert.doesNotMatch(source, /\$start\.Environment\['NODE_OPTIONS'\]/);
});

test('Windows B0 environment self-test excludes a synthetic inherited sentinel', { skip: process.platform !== 'win32' }, async () => {
  const script = join(process.cwd(), 'scripts', 'b0-offline.ps1');
  const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-File', script, '-SelfTestEnvironment'], {
    timeout: 15_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
  });
  const result = JSON.parse(stdout) as { case: string; sentinelAbsent: boolean; nodeOptionsEmpty: boolean; environmentKeys: string[] };
  assert.equal(result.case, 'environment-allowlist');
  assert.equal(result.sentinelAbsent, true);
  assert.equal(result.nodeOptionsEmpty, true);
  assert.ok(result.environmentKeys.includes('PATH'));
  assert.ok(result.environmentKeys.includes('SystemRoot'));
  assert.ok(!result.environmentKeys.includes('WINBIN_TEST_SENTINEL'));
});

test('B0 supervisor drains stdout and stderr under independent and aggregate collection-time limits', async () => {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const worker = source.slice(source.indexOf('$worker = Join-Path $repo'), source.length);
  assert.match(source, /public sealed class B0OutputBudget[\s\S]*?Interlocked\.Add\(ref bytesRead, count\)/);
  assert.match(source, /public sealed class B0BoundedOutput[\s\S]*?Interlocked\.Add\(ref bytesRead, read\)[\s\S]*?Interlocked\.Exchange\(ref exceeded, 1\)[\s\S]*?owner\.Kill\(true\)/);
  assert.match(source, /retained = new byte\[\(int\)perStreamLimit\]/);
  assert.match(source, /StdoutRetainedBytes = \$capture\.Stdout\.RetainedBytes; StderrRetainedBytes = \$capture\.Stderr\.RetainedBytes/);
  assert.match(worker, /Start-B0BoundedOutput \$process \$reportLimit \$diagnosticLimit \$aggregateOutputLimit/);
  assert.match(worker, /Assert-B0OutputWithinBounds \$outputCapture/);
  assert.match(worker, /Complete-B0BoundedOutput \$outputCapture/);
  assert.doesNotMatch(worker, /ReadToEndAsync\(\)/);
  assert.match(source, /\$SelfTestOutputBounds/);
  assert.match(source, /one-byte-over case failed/);
  assert.match(source, /simultaneous-stream case failed/);
  assert.match(source, /aggregate-limit case failed/);
  assert.match(source, /timeout cleanup case failed/);
  assert.match(source, /fresh-child recovery case failed/);
  assert.equal((source.match(/Invoke-B0BoundedOutputFixture '/g) ?? []).length, 5, 'combine compatible cases to limit Windows child-process load');
});

test('GitHub Windows CI runs bounded inert stdout/stderr supervisor fixtures', { skip: process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true' }, async () => {
  const script = join(process.cwd(), 'scripts', 'b0-offline.ps1');
  const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-File', script, '-SelfTestOutputBounds'], {
    timeout: 30_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
  });
  const result = JSON.parse(stdout) as {
    case: string;
    normalOutput: boolean;
    exactLimit: boolean;
    oneByteBeyondRejected: boolean;
    simultaneousStreamsDrained: boolean;
    aggregateExceededRejected: boolean;
    timeoutChildExited: boolean;
    childFailureRetainedWithinBounds: boolean;
    freshChildRecovery: boolean;
  };
  assert.equal(result.case, 'streaming-output-bounds');
  for (const field of ['normalOutput', 'exactLimit', 'oneByteBeyondRejected', 'simultaneousStreamsDrained', 'aggregateExceededRejected', 'timeoutChildExited', 'childFailureRetainedWithinBounds', 'freshChildRecovery'] as const) {
    assert.equal(result[field], true, `${field} must be proven by the inert supervisor fixtures`);
  }
});

test('inert assignment and timeout tests exit before package, workspace and build preflight', async () => {
  const source = await readFile('scripts/b0-offline.ps1', 'utf8');
  const branch = source.indexOf('if ($SelfTestAssignmentFailure -or $SelfTestTimeoutRecovery) {');
  const build = source.indexOf("$worker = Join-Path $repo 'dist/scripts/b0-offline.js'");
  assert.ok(branch >= 0 && build > branch);
  assert.match(source.slice(branch, build), /exit 0\s*\}\s*$/);
  assert.doesNotMatch(source.slice(branch, build), /GetFullPath\(\$(?:Workspace|PackageRoot|Report)\)/);
});

test('GitHub Windows CI assigns and cleans up inert B0 Job Object children', {
  skip: process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true',
}, async () => {
  const script = join(process.cwd(), 'scripts', 'b0-offline.ps1');
  const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-File', script, '-SelfTestTimeoutRecovery'], {
    timeout: 30_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
  });
  const result = JSON.parse(stdout) as Record<string, unknown>;
  assert.equal(result.experiment, 'B0-NATIVE-SELFTEST');
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.case, 'timeout-recovery');
  for (const field of ['assignmentSucceeded', 'timeoutObserved', 'childExited', 'jobDisposed',
    'recoveryAssignmentSucceeded', 'recoveryChildExited', 'recoveryJobDisposed'] as const) {
    assert.equal(result[field], true, `${field} must be observed on the hosted runner`);
  }
  assert.equal(result.networkRequests, 0);
  assert.equal(result.payloadDownloads, 0);
  assert.equal(result.payloadExecution, false);
});

test('GitHub Windows CI runs the authored CAB observation worker inside a B0 Job Object', {
  skip: process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true',
}, async () => {
  const script = join(process.cwd(), 'scripts', 'b0-offline.ps1');
  const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-File', script, '-SelfTestCabObservation'], {
    timeout: 35_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
  });
  const result = JSON.parse(stdout) as Record<string, unknown>;
  assert.equal(result.experiment, 'B0-NATIVE-SELFTEST');
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.case, 'cab-observation');
  for (const field of ['authoredInput', 'assignmentSucceeded', 'childExited', 'planMatched',
    'memberMatched', 'runtimeMatched', 'jobDisposed', 'fixtureFilesRemoved'] as const) {
    assert.equal(result[field], true, `${field} must be observed on the hosted runner`);
  }
  assert.equal(result.jobProcesses, 1);
  assert.equal(result.activeProcessesAtEnd, 0);
  assert.equal(result.memoryLimitBytes, 2 * 1024 ** 3);
  assert.equal(result.activeProcessLimit, 2);
  assert.equal(result.networkRequests, 0);
  assert.equal(result.payloadDownloads, 0);
  assert.equal(result.payloadExecution, false);
});
