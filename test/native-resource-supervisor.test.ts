import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

async function resourceBranch(): Promise<string> {
  const source = await readFile(join(process.cwd(), 'scripts', 'b0-offline.ps1'), 'utf8');
  const start = source.indexOf('if ($SelfTestResourceExecution) {');
  const end = source.indexOf('$worker = Join-Path $repo', start);
  assert.ok(start >= 0 && end > start, 'resource execution branch must remain present');
  return source.slice(start, end);
}

test('resource self-test has bounded cleanup for children outside the job', async () => {
  const source = await resourceBranch();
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
