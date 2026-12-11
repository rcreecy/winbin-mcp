import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { link, mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readHistoricalPackage } from '../src/historical-input.js';
test('historical local input requires exact bounded raw bytes and a singly linked leaf', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-historical-input-'));
  t.after(async () => { for (const name of await readdir(root)) await unlink(join(root, name)); await rmdir(root); });
  const path = join(root, 'synthetic.cab'), bytes = Buffer.from('synthetic package, not a CAB'); await writeFile(path, bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(readHistoricalPackage(path, bytes.length, sha), bytes);
  assert.throws(() => readHistoricalPackage(path, bytes.length, '0'.repeat(64)), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => readHistoricalPackage(path, bytes.length - 1, sha), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => readHistoricalPackage(path, 64 * 1024 ** 2 + 1, sha), { code: 'INVALID_INPUT' });
  await unlink(path);
  assert.throws(() => readHistoricalPackage(path, bytes.length, sha), {
    name: 'WinbinError', code: 'SNAPSHOT_UNAVAILABLE', message: 'Verified historical package is unavailable locally.',
  });
  await writeFile(path, bytes, { flag: 'wx' });
  assert.deepEqual(readHistoricalPackage(path, bytes.length, sha), bytes);
  await link(path, join(root, 'alias.cab')); assert.throws(() => readHistoricalPackage(path, bytes.length, sha), { code: 'INTEGRITY_FAILURE' });
});
