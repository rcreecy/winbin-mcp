import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { join } from 'node:path';

test('Windows WUA supervisor collects both child streams within independent and aggregate caps', {
  skip: process.platform !== 'win32',
  timeout: 30_000,
}, async () => {
  const fixture = join(process.cwd(), 'test', 'scripts', 'historical-wua-output-supervisor.ps1');
  const { stdout } = await promisify(execFile)('pwsh', ['-NoProfile', '-File', fixture], {
    timeout: 25_000, maxBuffer: 4096, windowsHide: true,
  });
  assert.equal(stdout.trim(), 'bounded-output-regressions-passed');
});
