import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { historicalCustodyPart, stageHistoricalPayload } from '../src/historical-streaming-custody.js';

const bytes = Buffer.from('inert historical test input');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const identity = { sha256, bytes: bytes.length };

test('rejects partial and mismatched streams, verifies on restart and opens the source only once', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-custody-')));
  const name = `${sha256}.bin`;
  try {
    await assert.rejects(stageHistoricalPayload(root, identity, () => [bytes.subarray(0, 3)]), { code: 'INTEGRITY_FAILURE' });
    await assert.rejects(stageHistoricalPayload(root, identity, () => [bytes, bytes]), { code: 'RESOURCE_LIMIT' });
    await assert.rejects(stageHistoricalPayload(root, identity, () => [Buffer.alloc(bytes.length)]), { code: 'INTEGRITY_FAILURE' });
    await assert.rejects(stageHistoricalPayload(root, identity, async function* () {
      yield bytes.subarray(0, 3);
      throw new Error('authored interrupted stream');
    }), /interrupted stream/);
    assert.deepEqual(await readdir(root), []);
    let opens = 0;
    const source = () => { opens++; return [bytes.subarray(0, 3), bytes.subarray(3)]; };
    assert.equal((await stageHistoricalPayload(root, identity, source)).reused, false);
    assert.equal((await stageHistoricalPayload(root, identity, source)).reused, true);
    assert.equal(opens, 1);
    assert.deepEqual(await readdir(root), [name]);
    await writeFile(join(root, name), Buffer.alloc(bytes.length));
    await assert.rejects(stageHistoricalPayload(root, identity, source), { code: 'INTEGRITY_FAILURE' });
    assert.equal(opens, 1);
  } finally {
    await unlink(join(root, name)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(root);
  }
});

test('compiled offline custody command reopens a verified file only when staging is reconciled', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-custody-cli-')));
  const input = join(root, 'authored-input');
  const target = join(root, `${sha256}.bin`);
  const partial = join(root, historicalCustodyPart);
  const entry = fileURLToPath(new URL('../scripts/stage-historical-file.js', import.meta.url));
  const run = () => spawnSync(process.execPath, [entry, '--offline', root, input, String(bytes.length), sha256],
    { encoding: 'utf8', timeout: 10_000 });
  try {
    await writeFile(input, bytes);
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    assert.equal(JSON.parse(first.stdout).receivedBytes, bytes.length);
    await unlink(input);
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.equal(JSON.parse(second.stdout).reused, true);
    assert.equal(second.stdout.includes(root), false);

    const unresolved = Buffer.from('authored interrupted staging');
    await writeFile(partial, unresolved, { flag: 'wx' });
    const refused = run();
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, '');
    assert.deepEqual(JSON.parse(refused.stderr), {
      code: 'INTEGRITY_FAILURE', message: 'Historical custody has unfinished staging; inspect retained state before recovery.',
    });
    assert.deepEqual(await readFile(target), bytes);
    assert.deepEqual(await readFile(partial), unresolved);
    assert.deepEqual((await readdir(root)).sort(), [historicalCustodyPart, `${sha256}.bin`]);

    await unlink(partial);
    const reconciled = run();
    assert.equal(reconciled.status, 0, reconciled.stderr);
    assert.equal(reconciled.stdout, second.stdout);
  } finally {
    for (const path of [input, target, partial]) await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(root);
  }
});
