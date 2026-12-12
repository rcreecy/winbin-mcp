import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanHistoricalAssemblyStage, stageHistoricalAssemblyInput, withHistoricalAssemblyStage } from '../src/historical-assembly-stage.js';

test('assembly cleanup waits for the active lease, durable result and an exact retained source', async t => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'winbin-assembly-')));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const bytes = Buffer.from('authored test payload'), source = join(parent, 'retained.cab');
  await writeFile(source, bytes);
  const identity = { resultSha256: '1'.repeat(64), packageBytes: bytes.length,
    packageSha256: createHash('sha256').update(bytes).digest('hex') };
  const absent = join(parent, 'private-absent.cab');
  const absence = { code: 'SNAPSHOT_UNAVAILABLE', message: 'Retained evidence input is unavailable locally.' };
  await assert.rejects(stageHistoricalAssemblyInput(parent, absent, identity), absence);
  const stage = await stageHistoricalAssemblyInput(parent, source, identity);
  const payload = join(stage, 'package.cab');
  const clean = (committed: boolean, original = source) => cleanHistoricalAssemblyStage(stage, original, identity, () => committed);
  await assert.rejects(clean(true, absent), absence);
  await assert.rejects(clean(false), { code: 'SNAPSHOT_UNAVAILABLE' });
  await assert.rejects(clean(true, payload), { code: 'INVALID_INPUT' });
  await withHistoricalAssemblyStage(stage, identity, async path => {
    assert.equal(path, payload);
    await assert.rejects(clean(true), { code: 'RESOURCE_LIMIT' });
    assert.deepEqual(await readFile(path), bytes);
  });
  await writeFile(source, Buffer.alloc(bytes.length));
  await assert.rejects(clean(true), /reviewed digest/);
  await writeFile(source, bytes);
  assert.deepEqual(await clean(true), { removed: true, bytes: bytes.length });
  assert.deepEqual(await clean(true), { removed: false, bytes: 0 });
  await assert.rejects(withHistoricalAssemblyStage(stage, identity, async () => assert.fail('cleaned input reused')),
    { code: 'SNAPSHOT_UNAVAILABLE' });
  assert.deepEqual(await readFile(source), bytes);

  const interrupted = await stageHistoricalAssemblyInput(parent, source, identity);
  const intent = join(interrupted, 'cleanup-intent.json');
  const ready = join(interrupted, 'stage-ready.json');
  await writeFile(intent, await readFile(ready), { flag: 'wx' });
  await assert.rejects(withHistoricalAssemblyStage(interrupted, identity, async () => assert.fail('cleanup intent ignored')),
    { code: 'SNAPSHOT_UNAVAILABLE' });
  assert.deepEqual(await cleanHistoricalAssemblyStage(interrupted, source, identity, () => true), { removed: true, bytes: bytes.length });

  const unexplained = await stageHistoricalAssemblyInput(parent, source, identity);
  await unlink(join(unexplained, 'package.cab'));
  await assert.rejects(cleanHistoricalAssemblyStage(unexplained, source, identity, () => true), { code: 'INTEGRITY_FAILURE' });
});
