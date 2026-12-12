import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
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

test('B0 hot-journal recovery verifies both digests and preserves the stopped reservation', { timeout: 120_000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-b0-hot-journal-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'construction.sqlite');
  const journal = path + '-journal';
  const ledger = new HistoricalLedger(path);
  const attempt = ledger.reserve('a'.repeat(64));
  ledger.close();
  const fixture = new DatabaseSync(path);
  try {
    fixture.exec("PRAGMA user_version=6; DROP TABLE historical_assembly_manifest_members; DROP TABLE historical_assembly_manifest_work; CREATE TABLE crash_fixture(bytes BLOB); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<16) INSERT INTO crash_fixture SELECT zeroblob(3500) FROM n;");
  } finally { fixture.close(); }
  const clean = await readFile(path);
  const program = [
    "const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);",
    "db.exec('PRAGMA synchronous=FULL; PRAGMA cache_size=1; PRAGMA main.cache_spill=1; BEGIN IMMEDIATE; UPDATE crash_fixture SET bytes=randomblob(3500); UPDATE attempts SET memory_reserved=0;');",
    "require('node:fs').writeSync(1, 'checkpoint');",
    'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);',
  ].join('\n');
  const child = spawn(process.execPath, ['-e', program, path], {
    stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true,
  });
  const stopped = once(child, 'exit');
  try {
    const checkpoint = await Promise.race([once(child.stdout, 'data'), stopped.then(() => [])]);
    assert.equal(String(checkpoint[0]), 'checkpoint');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await stopped;
  }
  const changed = await readFile(path), hot = await readFile(journal);
  assert.notDeepEqual(changed, clean);
  assert.equal(hot.subarray(0, 8).toString('hex'), 'd9d505f920a163d7');
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const script = fileURLToPath(new URL('../scripts/b0-recover.js', import.meta.url));
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [script, ...args], {
    timeout: 15_000, maxBuffer: 4096, windowsHide: true, encoding: 'utf8',
  });
  await assert.rejects(run('--inspect', root), /SNAPSHOT_UNAVAILABLE.*hot rollback journal/i);
  await assert.rejects(run('--interrupt-stopped', root, attempt, 'a'.repeat(64)), /SNAPSHOT_UNAVAILABLE.*hot rollback journal/i);
  await assert.rejects(run('--recover-journal-stopped', root, hash(changed), '0'.repeat(64)), /INTEGRITY_FAILURE/);
  await assert.rejects(run('--recover-journal-stopped', root, '0'.repeat(64), hash(hot)), /INTEGRITY_FAILURE/);
  assert.deepEqual(await readFile(path), changed);
  assert.deepEqual(await readFile(journal), hot);
  const response = JSON.parse((await run('--recover-journal-stopped', root, hash(changed), hash(hot))).stdout);
  assert.equal(response.databaseSha256, hash(clean));
  assert.deepEqual(await readFile(path), clean);
  await assert.rejects(readFile(journal), { code: 'ENOENT' });
  const inspected = JSON.parse((await run('--inspect', root)).stdout);
  assert.equal(inspected.attempt.id, attempt);
  assert.equal(inspected.attempt.status, 'running');
  assert.equal(inspected.attempt.memoryReserved, 2 * 1024 ** 3);
  const recoveryOnly = new HistoricalLedger(path, { recoverJournalOnly: true });
  try {
    assert.equal(recoveryOnly.attempt(attempt)?.status, 'running');
    assert.throws(() => recoveryOnly.interrupt(attempt, 'a'.repeat(64)), /read.?only/i);
  } finally { recoveryOnly.close(); }
  assert.deepEqual(await readFile(path), clean);
  const inactive = Buffer.alloc(1024);
  await writeFile(journal, inactive);
  await assert.rejects(run('--recover-journal-stopped', root, hash(clean), hash(inactive)), /SNAPSHOT_UNAVAILABLE.*does not require/i);
  assert.deepEqual(await readFile(journal), inactive);
  assert.deepEqual(await readFile(path), clean);
});
