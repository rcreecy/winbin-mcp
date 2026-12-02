import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('live experiment refuses missing or unknown opt-in before filesystem or network work', async () => {
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'winbin-optin-')));
  try {
    for (const script of ['m1', 'm2', 'maintain']) {
      for (const args of [[], ['--live', '--extra'], ['--offline']]) {
        const result = spawnSync(process.execPath, [resolve(`dist/scripts/${script}.js`), ...args], {
          cwd: temporary, encoding: 'utf8', timeout: 5000, windowsHide: true,
        });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Opt-in required/);
        assert.equal(result.stdout, '');
        assert.deepEqual(await readdir(temporary), []);
      }
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
