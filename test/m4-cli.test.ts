import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('offline CLI refuses malformed source commit/revision without leaking private data or writing a report', { timeout: 15000 }, async t => {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-m4-cli-')));
  t.after(async () => {
    assert.equal(dirname(root), parent);
    assert.ok(basename(root).startsWith('winbin-m4-cli-'));
    await rm(root, { recursive: true });
  });
  await mkdir(join(root, 'dist', 'scripts'), { recursive: true });
  await cp(resolve('dist/src'), join(root, 'dist', 'src'), { recursive: true, force: false, errorOnExist: true });
  await copyFile(resolve('dist/scripts/m4.js'), join(root, 'dist', 'scripts', 'm4.js'));
  await writeFile(join(root, 'package.json'), '{"type":"module"}\n');
  const fixture = fileURLToPath(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url));
  const source = JSON.parse(await readFile(fixture, 'utf8'));
  const directory = join(root, 'docs', 'development', 'evidence');
  await mkdir(directory, { recursive: true });
  for (const [commit, revision, expected] of [
    ['C:/private/secret', source.sourceRevision, 'INVALID_INPUT'],
    [{ private: 'C:/private/secret' }, source.sourceRevision, 'INVALID_INPUT'],
    [source.durableState.commit, '0'.repeat(40), 'INTEGRITY_FAILURE'],
  ] as const) {
    await writeFile(join(directory, 'm3-hosted-maintenance.json'), JSON.stringify({
      ...source, sourceRevision: revision, durableState: { ...source.durableState, commit },
    }));
    const result = spawnSync(process.execPath, [join(root, 'dist', 'scripts', 'm4.js'), '--offline'], {
      cwd: root, encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).code, expected);
    assert.ok(!result.stderr.includes('C:/private/secret'));
    assert.deepEqual(await readdir(join(root, '.local', 'm4', 'preview')), []);
    await assert.rejects(readFile(join(root, '.local', 'm4', 'report.json')), { code: 'ENOENT' });
  }
});
