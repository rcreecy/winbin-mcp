import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile, readFile, unlink, lstat, open, link } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { maintain, releaseRegistry } from '../src/maintenance.js';
import { packageIdentity } from '../src/package-source.js';
import { WinbinError } from '../src/errors.js';

const snapshotId = `local:${'a'.repeat(64)}`;
function error(code: string) { return (value: unknown) => value instanceof WinbinError && value.code === code; }
async function temporary(run: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-maintenance-')));
  try { await run(root); }
  finally {
    const target = resolve(root);
    assert.equal(dirname(target), await realpath(tmpdir()));
    assert.ok(basename(target).startsWith('winbin-maintenance-'));
    await rm(target, { recursive: true });
  }
}
function processing(root: string) {
  const db = new DatabaseSync(join(root, 'maintenance.sqlite'), { readOnly: true, allowExtension: false });
  try { return db.prepare('SELECT * FROM processing').get()!; } finally { db.close(); }
}
function edit(root: string, sql: string): void {
  const db = new DatabaseSync(join(root, 'maintenance.sqlite'), { allowExtension: false });
  try { db.exec(sql); } finally { db.close(); }
}

test('fixed registry binds actual package identity and discloses unknown historical coverage', () => temporary(async root => {
  assert.equal(releaseRegistry.packageId, `${packageIdentity.sha256}:${packageIdentity.updateId}`);
  assert.equal(releaseRegistry.kb, 'KB5045520');
  assert.equal(releaseRegistry.upstreamReleaseDate, '2024-10-08');
  assert.equal(releaseRegistry.branch, '24H2');
  assert.equal(releaseRegistry.architecture, 'x64');
  assert.equal(releaseRegistry.upstreamRevision, null);
  assert.ok(releaseRegistry.upstreamSource.startsWith('https://support.microsoft.com/'));
  const result = await maintain(root, async () => ({ snapshotId }));
  assert.deepEqual(result.scope, { registryPackages: 1, discovery: 'fixed-package registry', historicalPackageDenominator: null });
  assert.equal(result.state, 'processed_partial');
  assert.ok(result.limitations.some(value => value.includes('not an installed OS inventory')));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 2048);
}));

test('durable claim precedes processing and completed rerun skips the expensive callback', () => temporary(async root => {
  let calls = 0;
  const first = await maintain(root, async () => {
    calls++;
    assert.equal(processing(root).state, 'processing');
    assert.equal(processing(root).attempts, 1);
    assert.equal(processing(root).last_success_at, null);
    return { snapshotId };
  });
  const repeated = await maintain(root, async () => { calls++; throw new Error('must not run'); });
  assert.equal(calls, 1);
  assert.equal(first.cacheHit, false);
  assert.equal(repeated.cacheHit, true);
  assert.equal(repeated.attempts, 1);
  assert.equal(repeated.snapshotId, snapshotId);
  assert.equal(repeated.lastSuccessAt, first.lastSuccessAt);
  assert.equal(new Date(first.lastAttemptAt).toISOString(), first.lastAttemptAt);
  assert.equal(new Date(first.lastSuccessAt).toISOString(), first.lastSuccessAt);
  assert.equal(processing(root).last_error_code, null);
  await assert.rejects(lstat(join(root, '.maintenance.lock')), (value: unknown) => (value as NodeJS.ErrnoException).code === 'ENOENT');
}));

test('safe failure is durable and a later retry records a new attempt and success', () => temporary(async root => {
  const secret = 'private-path-and-token-not-for-ledger';
  await assert.rejects(maintain(root, async () => { throw new WinbinError('NETWORK_FAILURE', secret); }), (value: unknown) =>
    value instanceof WinbinError && value.code === 'NETWORK_FAILURE' && !value.message.includes(secret));
  const failed = processing(root);
  assert.equal(failed.state, 'failed'); assert.equal(failed.attempts, 1);
  assert.equal(failed.last_error_code, 'NETWORK_FAILURE'); assert.equal(failed.snapshot_id, null);
  assert.equal(failed.last_success_at, null);
  assert.equal((await readFile(join(root, 'maintenance.sqlite'))).includes(Buffer.from(secret)), false);
  const next = await maintain(root, async () => ({ snapshotId }));
  assert.equal(next.attempts, 2); assert.equal(next.cacheHit, false);
  assert.equal(processing(root).state, 'processed_partial');
}));

test('unexpected exceptions and invalid processor snapshots retain only safe codes', () => temporary(async root => {
  await assert.rejects(maintain(root, async () => { throw new Error('secret arbitrary details'); }), error('INTERNAL'));
  assert.equal(processing(root).last_error_code, 'INTERNAL');
  await assert.rejects(maintain(root, async () => ({ snapshotId: 'latest' })), error('INTEGRITY_FAILURE'));
  assert.equal(processing(root).state, 'failed');
  assert.equal(processing(root).attempts, 2);
  assert.equal(processing(root).last_error_code, 'INTEGRITY_FAILURE');
}));

test('concurrent workers fail closed without invoking a second processor', () => temporary(async root => {
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const worker = maintain(root, async () => { start(); await finished; return { snapshotId }; });
  await started;
  let calls = 0;
  try { await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('RESOURCE_LIMIT')); }
  finally { finish(); }
  await worker;
  assert.equal(calls, 0); assert.equal(processing(root).attempts, 1);
}));

test('cleanup failure preserves the primary safe error code and signals manual inspection', () => temporary(async root => {
  await assert.rejects(maintain(root, async () => {
    await unlink(join(root, '.maintenance.lock'));
    throw new WinbinError('NETWORK_FAILURE', 'private processor details');
  }), (value: unknown) => value instanceof WinbinError && value.code === 'NETWORK_FAILURE' &&
    value.message.includes('Cleanup also requires manual inspection') && !value.message.includes('private processor details'));
  assert.equal(processing(root).last_error_code, 'NETWORK_FAILURE');
}));

test('stale lock requires explicit inspection before an interrupted claim is resumable', () => temporary(async root => {
  await assert.rejects(maintain(root, async () => { throw new Error(); }), error('INTERNAL'));
  edit(root, "UPDATE processing SET state='processing', last_error_code=NULL");
  const lock = join(root, '.maintenance.lock');
  await writeFile(lock, JSON.stringify({ pid: 0, createdAt: '2024-10-08T00:00:00.000Z' }));
  let calls = 0;
  await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('RESOURCE_LIMIT'));
  assert.equal(calls, 0); assert.equal(processing(root).attempts, 1);
  assert.ok((await readFile(lock, 'utf8')).includes('2024-10-08'));
  // Simulate an operator inspecting the stale claim and removing only the known lock.
  await unlink(lock);
  const resumed = await maintain(root, async () => { calls++; return { snapshotId }; });
  assert.equal(calls, 1); assert.equal(resumed.attempts, 2); assert.equal(resumed.cacheHit, false);
}));

test('unknown schema and changed registry fail before processor execution', () => temporary(async root => {
  await maintain(root, async () => ({ snapshotId }));
  edit(root, 'CREATE VIEW sqliteXunexpected AS SELECT 1');
  let calls = 0;
  await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('INCOMPATIBLE_SCHEMA'));
  edit(root, "DROP VIEW sqliteXunexpected; UPDATE registry SET payload='{}'");
  await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('INTEGRITY_FAILURE'));
  assert.equal(calls, 0);
}));

test('oversized database and linked database paths are rejected before opening SQLite', () => temporary(async root => {
  const path = join(root, 'maintenance.sqlite');
  const file = await open(path, 'wx');
  try { await file.truncate(8 * 1024 * 1024 + 1); } finally { await file.close(); }
  let calls = 0;
  await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('RESOURCE_LIMIT'));
  await unlink(path);
  const linked = join(root, 'other.sqlite'); await writeFile(linked, ''); await link(linked, path);
  await assert.rejects(maintain(root, async () => { calls++; return { snapshotId }; }), error('INTEGRITY_FAILURE'));
  assert.equal(calls, 0);
}));

test('malformed durable state and excessive attempts are not silently repaired', () => temporary(async root => {
  await assert.rejects(maintain(root, async () => { throw new Error(); }), error('INTERNAL'));
  edit(root, "UPDATE processing SET attempts=1000");
  await assert.rejects(maintain(root, async () => ({ snapshotId })), error('RESOURCE_LIMIT'));
  edit(root, "UPDATE processing SET last_attempt_at='not-a-time'");
  await assert.rejects(maintain(root, async () => ({ snapshotId })), error('INTEGRITY_FAILURE'));
}));
