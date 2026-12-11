import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HistoricalLedger } from '../src/historical-ledger.js';

test('B0 operator inspects and recovers only the exact stopped reservation', { timeout: 120_000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-b0-recovery-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'construction.sqlite');
  const input = 'a'.repeat(64);
  const ledger = new HistoricalLedger(path);
  const active = ledger.reserve(input);
  ledger.close();
  const script = fileURLToPath(new URL('../scripts/b0-recover.js', import.meta.url));
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [script, ...args], {
    timeout: 15_000, maxBuffer: 4096, windowsHide: true, encoding: 'utf8',
  });
  const report = async (...args: string[]) => JSON.parse((await run(...args)).stdout);
  const baseline = await readFile(path);
  const lock = join(root, '.b0.lock');
  await writeFile(lock, 'existing owner');
  const inspected = await report('--inspect', root);
  assert.equal(inspected.workspaceLocked, true);
  assert.equal(inspected.attempt.id, active);
  assert.equal(inspected.attempt.status, 'running');
  assert.deepEqual(await readFile(path), baseline);
  await assert.rejects(run('--interrupt-stopped', root, active, input), /workspace is locked/i);
  assert.equal(await readFile(lock, 'utf8'), 'existing owner');
  assert.deepEqual(await readFile(path), baseline);
  // Model the operator clearing a known stopped owner's lock, outside the recovery command.
  await unlink(lock);
  await assert.rejects(run('--interrupt-stopped', root, active, 'b'.repeat(64)), /do not identify a running reservation/i);
  assert.deepEqual(await readFile(path), baseline);
  const outcomes = await Promise.allSettled([
    report('--interrupt-stopped', root, active, input), report('--interrupt-stopped', root, active, input),
  ]);
  const completed = outcomes.filter(outcome => outcome.status === 'fulfilled');
  const rejected = outcomes.filter(outcome => outcome.status === 'rejected');
  assert.equal(completed.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(String(rejected[0]!.reason), /workspace is locked|do not identify a running reservation/i);
  const recovered = completed[0]!.value;
  assert.equal(recovered.attempt.status, 'interrupted');
  assert.equal(recovered.attempt.memoryReserved, 0);
  assert.equal(recovered.attempt.transientReserved, 0);
  assert.deepEqual((await report('--inspect', root, active)).attempt, recovered.attempt);
  assert.equal((await report('--inspect', root)).attempt, null);
  const persisted = await readFile(path);
  await assert.rejects(run('--interrupt-stopped', root, active, input), /do not identify a running reservation/i);
  assert.deepEqual(await readFile(path), persisted);
  const next = new HistoricalLedger(path);
  try { assert.notEqual(next.reserve(input), active); }
  finally { next.close(); }
});
