import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import test from 'node:test';
import { join } from 'node:path';

test('WUA supervisor enforces byte caps during collection and stops on incomplete cleanup', async () => {
  const source = await readFile(join(process.cwd(), 'scripts', 'historical-wua-offline.ps1'), 'utf8');
  const helper = await readFile(join(process.cwd(), 'scripts', 'historical-wua-bounded-output.ps1'), 'utf8');
  assert.match(source, /historical-wua-bounded-output\.ps1/);
  assert.doesNotMatch(source, /ReadToEndAsync\s*\(/);
  assert.match(source, /\$MaxOutputBytes = 65536/);
  assert.match(source, /\$MaxStderrBytes = 8192/);
  assert.match(source, /\$MaxAggregateChildOutputBytes = 69632/);
  assert.match(source, /if \(-not \$captured\.CollectorsCompleted -or -not \$captured\.ChildExited\) \{\s*throw/);
  assert.match(helper, /var buffer = new byte\[4096\]/);
  assert.match(helper, /process\.Kill\(true\)/);
  assert.match(helper, /WaitForExit\(5000\)/);
  assert.match(helper, /finally \{[\s\S]*?WaitForExit\(5000\)/);
  assert.match(helper, /Task\]::WaitAll/);
});

test('Windows WUA supervisor collects both child streams within independent and aggregate caps', {
  skip: process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true',
  // Keep the fixture's child and cleanup bounds unchanged; this outer allowance
  // covers slow hosted Windows PowerShell/process startup without relaxing them.
  timeout: 45_000,
}, async () => {
  const fixture = join(process.cwd(), 'test', 'scripts', 'historical-wua-output-supervisor.ps1');
  const { stdout } = await promisify(execFile)('pwsh', ['-NoProfile', '-File', fixture], {
    timeout: 40_000, maxBuffer: 4096, windowsHide: true,
  });
  assert.equal(stdout.trim(), 'bounded-output-regressions-passed');
});
