import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, open, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const cli = fileURLToPath(new URL('../scripts/verify-historical-file.js', import.meta.url));

test('inventories a large digest-bound CAB directory without reading members into output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-cab-directory-'));
  const path = join(root, 'authored.msu');
  const cabinetBytes = 64 * 1024 ** 2 + 4096;
  const trailingBytes = 13;
  const bytes = cabinetBytes + trailingBytes;
  const header = Buffer.alloc(72);
  header.write('MSCF', 0, 'ascii');
  header.writeUInt32LE(cabinetBytes, 8);
  header.writeUInt32LE(44, 16);
  header[24] = 3;
  header[25] = 1;
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(1, 28);
  const block = Buffer.alloc(9);
  block.writeUInt16LE(1, 4);
  block.writeUInt16LE(1, 6);
  block[8] = 42;
  block.writeUInt32LE(0x00010001 ^ 42);
  header.writeUInt32LE(cabinetBytes - block.length, 36);
  header.writeUInt16LE(1, 40);
  header.writeUInt32LE(1, 44);
  header.write('fixture.cab', 60, 'ascii');

  const hash = createHash('sha256').update(header);
  const zeros = Buffer.alloc(1024 ** 2);
  let remaining = cabinetBytes - header.length - block.length;
  while (remaining > 0) {
    const length = Math.min(remaining, zeros.length);
    hash.update(zeros.subarray(0, length));
    remaining -= length;
  }
  const sha256 = hash.update(block).update(zeros.subarray(0, trailingBytes)).digest('hex');
  const run = (digest: string, ...selection: string[]) => spawnSync(process.execPath, [
    cli, selection.length ? '--offline-cab-member' : '--offline-cab-inventory', path, String(bytes), digest, ...selection,
  ], { encoding: 'utf8', timeout: 15_000, maxBuffer: 16_384 });

  const handle = await open(path, 'wx');
  try {
    try {
      await handle.write(header, 0, header.length, 0);
      await handle.write(block, 0, block.length, cabinetBytes - block.length);
      await handle.truncate(bytes);
    } finally { await handle.close(); }

    const actual = run(sha256);
    assert.equal(actual.status, 0, actual.stderr);
    assert.equal(actual.stderr, '');
    const result = JSON.parse(actual.stdout);
    assert.equal(result.sha256, sha256);
    assert.equal(result.bytes, bytes);
    assert.equal(result.readBufferBytes, 1024 ** 2);
    assert.deepEqual(result.inventory, {
      profile: 'cab-directory-v1',
      cabinetBytes, trailingBytes,
      folders: [{ compressionCode: 0, declaredDataBlocks: 1 }],
      members: [{ ordinal: 0, folder: 0, folderOffset: 0, declaredBytes: 1, kind: 'cab' }],
    });
    assert(!actual.stdout.includes('fixture.cab'));
    const member = run(sha256, '0');
    assert.equal(member.status, 0, member.stderr);
    assert.equal(member.stderr, '');
    assert(!member.stdout.includes('fixture.cab'));
    const measured = JSON.parse(member.stdout);
    assert.equal(measured.sha256, sha256);
    assert.deepEqual(measured.member, {
      profile: 'cab-member-digest-v1', ordinal: 0, folder: 0, folderOffset: 0, bytes: 1,
      sha256: createHash('sha256').update(Buffer.of(42)).digest('hex'), compressionCode: 0,
      decodedBytes: 1, blocksRead: 1, checksummedBlocks: 1,
    });
    const missing = run(sha256, '1');
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stderr).code, 'NO_MATCH');
    const rejected = run('0'.repeat(64), '0');
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, '');
    assert.equal(JSON.parse(rejected.stderr).code, 'INTEGRITY_FAILURE');
  } finally {
    await unlink(path);
    await rmdir(root);
  }
});
