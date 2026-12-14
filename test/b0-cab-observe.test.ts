import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parserWorkerEnvironment } from '../src/worker-environment.js';

const compiled = fileURLToPath(new URL('../', import.meta.url));
const worker = join(compiled, 'scripts', 'b0-cab-observe.js');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('CAB observation worker waits for assignment and opens only the reviewed synthetic input', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-b0-cab-')));
  const input = join(root, 'authored.cab');
  const unrelated = join(root, 'unrelated.cab');
  const planPath = join(root, 'reviewed.json');
  const bytes = Buffer.alloc(81);
  bytes.write('MSCF', 0, 'ascii');
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(44, 16);
  bytes.set([3, 1, 1, 0, 1], 24);
  bytes.writeUInt32LE(72, 36);
  bytes.writeUInt16LE(1, 40);
  bytes.writeUInt32LE(1, 44);
  bytes.write('fixture.bin', 60, 'ascii');
  bytes.writeUInt32LE(0x00010001 ^ 42, 72);
  bytes.writeUInt16LE(1, 76);
  bytes.writeUInt16LE(1, 78);
  bytes[80] = 42;

  const sourceRevision = 'a'.repeat(40);
  const plan = Buffer.from(JSON.stringify({
    schemaVersion: 1, operation: 'member', inputPath: input, packageBytes: bytes.length,
    packageSha256: digest(bytes), sourceEvidenceSha256: 'b'.repeat(64), memberOrdinal: 0,
  }));
  const planSha = digest(plan);
  // The ordinary child fixture exercises the existing assignment protocol, not native job membership.
  const run = (assignment: string, expectedPlan: string, target = input) => spawnSync(process.execPath, [
    '--permission', '--allow-fs-read=' + compiled, '--allow-fs-read=' + input, '--allow-fs-read=' + planPath,
    '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings',
    worker, target, planPath, expectedPlan,
  ], { env: { ...parserWorkerEnvironment(), B0_SOURCE_REVISION: sourceRevision }, input: assignment,
    encoding: 'utf8', timeout: 15_000, maxBuffer: 16_384, windowsHide: true });
  try {
    await writeFile(input, bytes, { flag: 'wx' });
    await writeFile(unrelated, bytes, { flag: 'wx' });
    await writeFile(planPath, plan, { flag: 'wx' });
    const noAssignment = run('', planSha);
    assert.equal(noAssignment.status, 1);
    assert.equal(JSON.parse(noAssignment.stderr).code, 'UNSUPPORTED');
    assert.equal(noAssignment.stdout, '');
    const drift = run('B0-JOB-ASSIGNED\n', '0'.repeat(64));
    assert.equal(drift.status, 1);
    assert.equal(JSON.parse(drift.stderr).code, 'INTEGRITY_FAILURE');
    assert.equal(drift.stdout, '');
    const wrongLeaf = run('B0-JOB-ASSIGNED\n', planSha, unrelated);
    assert.equal(wrongLeaf.status, 1);
    assert.equal(JSON.parse(wrongLeaf.stderr).code, 'INVALID_INPUT');
    assert.equal(wrongLeaf.stdout, '');
    const success = run('B0-JOB-ASSIGNED\n', planSha);
    assert.equal(success.status, 0, success.stderr);
    assert.equal(success.stderr, '');
    const result = JSON.parse(success.stdout);
    assert.equal(result.experiment, 'B0-CAB-OBSERVATION');
    assert.equal(result.planSha256, planSha);
    assert.equal(result.sourceRevision, sourceRevision);
    assert.equal(result.sourceEvidenceSha256, 'b'.repeat(64));
    assert.equal(result.sha256, digest(bytes));
    assert.equal(result.member.sha256, digest(Buffer.of(42)));
    assert.equal(result.member.checksummedBlocks, 1);
    assert(!success.stdout.includes(root));
    assert(!success.stdout.includes('fixture.bin'));

    const directoryPlan = Buffer.from(JSON.stringify({ ...JSON.parse(plan.toString('utf8')), operation: 'directory', memberOrdinal: null }));
    await writeFile(planPath, directoryPlan);
    const directory = run('B0-JOB-ASSIGNED\n', digest(directoryPlan));
    assert.equal(directory.status, 0, directory.stderr);
    assert.deepEqual(JSON.parse(directory.stdout).inventory.members, [
      { ordinal: 0, folder: 0, folderOffset: 0, declaredBytes: 1, kind: 'other' },
    ]);
    assert(!directory.stdout.includes('fixture.bin'));
  } finally {
    await Promise.all([input, unrelated, planPath].map(path => unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    })));
    await rmdir(root);
  }
});
