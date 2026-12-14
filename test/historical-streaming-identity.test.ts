import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, toNamespacedPath } from 'node:path';
import test from 'node:test';
import { verifyHistoricalFile } from '../src/historical-streaming-identity.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('verifies exact identity and cross-buffer ranges on one retained file handle', async () => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-file-'));
  const path = join(root, 'authored.bin');
  const chunk = 1024 * 1024;
  const data = Buffer.alloc(chunk * 2 + 77, 7);
  data[chunk] = 31;
  data[chunk * 2] = 32;
  const range = { offset: chunk - 4, bytes: chunk + 8,
    sha256: sha(data.subarray(chunk - 4, chunk * 2 + 4)) };
  const file = { bytes: data.length, sha256: sha(data) };
  try {
    await writeFile(path, data);
    if (process.platform === 'win32') {
      const namespaced = toNamespacedPath(path);
      assert.notEqual(namespaced, path);
      for (const alternative of [namespaced, namespaced.replaceAll('\\', '/')]) {
        assert.throws(() => verifyHistoricalFile(alternative, file, []), { code: 'INVALID_INPUT' });
      }
    }
    assert.deepEqual(verifyHistoricalFile(path, file, [range]), { bytes: file.bytes, sha256: file.sha256,
      ranges: [range], readBufferBytes: chunk });
    assert.throws(() => verifyHistoricalFile(path, file, [{ ...range, sha256: '0'.repeat(64) }]), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => verifyHistoricalFile(path, file, [{ ...range, offset: file.bytes }]), { code: 'INVALID_INPUT' });
    assert.throws(() => verifyHistoricalFile(path, file, [range, range]), { code: 'INVALID_INPUT' });
    assert.throws(() => verifyHistoricalFile(path, { ...file, bytes: file.bytes - 1 }, []), { code: 'INTEGRITY_FAILURE' });
    data[0] = data[0]! ^ 1;
    await writeFile(path, data);
    assert.throws(() => verifyHistoricalFile(path, file, [range]), { code: 'INTEGRITY_FAILURE' });
    data[0] = data[0]! ^ 1;
    await writeFile(path, data);
    assert.equal(verifyHistoricalFile(path, file, []).sha256, file.sha256);
    await unlink(path);
    assert.throws(() => verifyHistoricalFile(path, file, []), { code: 'SNAPSHOT_UNAVAILABLE' });
  } finally {
    await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(root);
  }
});
