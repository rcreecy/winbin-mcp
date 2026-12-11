import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('WIM manifest preflight does not use an unbounded whole-file read', async () => {
  const adapter = await readFile(resolve('scripts/extract-wim-members.ps1'), 'utf8');
  assert.doesNotMatch(adapter, /\[IO\.File\]::ReadAllBytes\(\$manifestPath\)/);
});

test('WIM output collisions are rejected before native extraction or writes', { skip: process.platform !== 'win32' }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-wim-output-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, 'out');
  await mkdir(output);
  const wim = join(root, 'inert.wim'), manifest = join(root, 'manifest.json');
  await writeFile(wim, 'Inert input. Never opened by WIM.');
  await writeFile(manifest, JSON.stringify({ schemaVersion: 1, members: [{ name: 'existing.cab', bytes: 1 }] }));
  const destination = join(output, 'existing.cab'), report = join(root, 'report.json');
  const verifyRefusal = (path: string, expected: RegExp) => {
    assert.throws(() => execFileSync('pwsh', ['-NoProfile', '-File', resolve('scripts/extract-wim-members.ps1'),
      '-WimPath', wim, '-Manifest', manifest, '-OutputRoot', output, '-Report', path],
    { timeout: 5000, maxBuffer: 16 * 1024, windowsHide: true, stdio: 'pipe' }), error => {
      const failure = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
      assert.equal(failure.status, 1);
      assert.equal(failure.stdout?.length, 0);
      assert.match(failure.stderr?.toString() ?? '', expected);
      return true;
    });
  };
  await writeFile(destination, 'retained member');
  verifyRefusal(report, /WIM member destination already exists/);
  assert.equal(await readFile(destination, 'utf8'), 'retained member');
  await writeFile(report, 'retained report');
  verifyRefusal(report, /WIM extraction report already exists/);
  assert.equal(await readFile(report, 'utf8'), 'retained report');
  verifyRefusal(destination, /WIM extraction report already exists/);
  const freshReport = join(root, 'unused-report.json');
  const manifestText = JSON.stringify({ schemaVersion: 1, members: [{ name: 'existing.cab', bytes: 1 }] });
  await writeFile(manifest, manifestText.padEnd(64 * 1024, ' '));
  verifyRefusal(freshReport, /WIM member destination already exists/);
  await writeFile(manifest, manifestText.padEnd(64 * 1024 + 1, ' '));
  verifyRefusal(freshReport, /Manifest exceeds the 64 KiB bound/);
  await assert.rejects(readFile(freshReport), { code: 'ENOENT' });
  assert.equal(await readFile(destination, 'utf8'), 'retained member');
  assert.deepEqual(await readdir(output), ['existing.cab']);
});
