import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('historical query replay refuses a substituted retained ledger without publishing its path', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'winbin-retained-replay-'));
  const database = join(directory, 'construction.sqlite');
  await writeFile(database, Buffer.alloc(839_680), { flag: 'wx' });
  t.after(async () => {
    await unlink(database);
    await rmdir(directory);
  });
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL('../scripts/historical-query-replay.js', import.meta.url)), '--database', database,
  ], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.ok(!result.stderr.includes(directory));
  assert.equal(JSON.parse(result.stderr).code, 'INTEGRITY_FAILURE');
  assert.match(JSON.parse(result.stderr).message, /Retained historical file identity/u);
});
