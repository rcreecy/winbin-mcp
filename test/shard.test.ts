import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { decodeCatalog, requirePublishedCatalog } from '../src/catalog.js';
import { checkpointDigest, claimCheckpoint, finalizeCheckpoint, initialCheckpoint } from '../src/checkpoint.js';
import type { Checkpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import type { IndexObservation } from '../src/index.js';
import { packageIdentity } from '../src/package-source.js';
import { buildLocalBundle, openLocalBundle } from '../src/shard.js';

const revision = '1'.repeat(40);
const generator = '2'.repeat(40);
const owner = { runId: '123456789', attempt: 1 };
const startedAt = '2026-12-02T12:00:00.000Z';
const endedAt = '2026-12-02T12:00:01.000Z';
function observation(): IndexObservation {
  return { sourceId: packageIdentity.url, recordId: 'compatctrl.dll', packageSha256: packageIdentity.sha256,
    updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename: 'compatctrl.dll',
    content: { sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
      machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' }, classification: 'observed' };
}
function completed(): Checkpoint {
  const initial = initialCheckpoint(revision, owner);
  const claimed = claimCheckpoint(initial, checkpointDigest(initial), revision, owner, startedAt)!;
  return finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: observation() }, endedAt);
}
function code(expected: string) { return (error: unknown) => error instanceof WinbinError && error.code === expected; }
async function temporary(t: TestContext): Promise<string> {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-shard-test-')));
  t.after(async () => {
    assert.equal(dirname(root), parent);
    assert.ok(basename(root).startsWith('winbin-shard-test-'));
    await rm(root, { recursive: true });
  });
  return root;
}

test('repeated local builds produce identical SQLite, normalized gzip and canonical catalog bytes', async t => {
  const root = await temporary(t);
  const first = await buildLocalBundle(completed(), root, generator);
  const repeated = await buildLocalBundle(completed(), root, generator);
  assert.deepEqual(first, repeated);
  assert.equal(Object.isFrozen(first), true);
  // The pinned engine fixture gives CI a cross-platform byte comparison, not just two same-host builds.
  // Newer engine versions retain the repeatability checks above without inheriting this physical-layout claim.
  if (process.version === 'v24.15.0' && process.versions.sqlite === '3.51.3') {
    assert.equal(createHash('sha256').update(first.sqliteBytes).digest('hex'),
      'c93f0a99670e0050d843d7c569cc8f7418f53dc5fe36307e9ed39f800a566d33');
  }
  assert.deepEqual(await readdir(root), []);
  assert.equal(first.shardBytes[3], 0);
  assert.equal(first.shardBytes.readUInt32LE(4), 0);
  assert.equal(first.shardBytes[9], 255);
  const catalog = decodeCatalog(first.catalogBytes);
  assert.equal(catalog.generator.revision, generator);
  assert.equal(catalog.generator.sourceRevision, revision);
  assert.equal(catalog.sourceCompletedAt, endedAt);
  assert.equal(catalog.generator.nodeVersion, process.version);
  assert.equal(catalog.generator.sqliteVersion, process.versions.sqlite);
  assert.equal(catalog.generator.zlibVersion, process.versions.zlib);
  assert.equal(catalog.shards[0].compressed.sha256, createHash('sha256').update(first.shardBytes).digest('hex'));
  assert.equal(catalog.shards[0].uncompressed.sha256, createHash('sha256').update(first.sqliteBytes).digest('hex'));
});

test('locally built shard opens read-only with identical content identity and snapshot', async t => {
  const root = await temporary(t);
  const checkpoint = completed();
  const bundle = await buildLocalBundle(checkpoint, root, generator);
  const opened = await openLocalBundle(bundle, root);
  try {
    assert.equal(opened.index.status().snapshotId, checkpoint.processing.snapshotId);
    assert.equal(opened.index.status().observationCount, 1);
    const resolved = opened.index.resolve({ filename: 'compatctrl.dll' });
    assert.equal(resolved.candidate.id, `sha256:${observation().content!.sha256}`);
    assert.deepEqual(resolved.candidate.expected, observation().content);
    assert.throws(() => opened.index.ingest(observation()), code('UNSUPPORTED'));
  } finally { await opened.close(); }
  await opened.close();
  assert.deepEqual(await readdir(root), []);
});

test('lookalike objects and imported bytes are refused before decompression or SQLite access', async t => {
  const root = await temporary(t);
  const bundle = await buildLocalBundle(completed(), root, generator);
  // Invalid gzip/SQLite in an unregistered object must be rejected by local origin first.
  const forged = { catalogBytes: Buffer.from('{}'), sqliteBytes: Buffer.from('not sqlite'), shardBytes: Buffer.from('not gzip') };
  await assert.rejects(openLocalBundle(forged, join(root, 'must-not-create')), code('UNSUPPORTED'));
  await assert.rejects(openLocalBundle({ ...bundle }, join(root, 'must-not-create')), code('UNSUPPORTED'));
  await assert.rejects(openLocalBundle(JSON.parse(JSON.stringify(bundle)), join(root, 'must-not-create')), code('UNSUPPORTED'));
  assert.deepEqual(await readdir(root), []);
});

test('checked copies resist buffer mutation while local staging is awaiting filesystem operations', async t => {
  const root = await temporary(t);
  const bundle = await buildLocalBundle(completed(), root, generator);
  const opening = openLocalBundle(bundle, root);
  for (const bytes of [bundle.catalogBytes, bundle.sqliteBytes, bundle.shardBytes]) bytes.fill(0);
  const opened = await opening;
  try { assert.equal(opened.index.status().snapshotId, completed().processing.snapshotId); }
  finally { await opened.close(); }
  assert.deepEqual(await readdir(root), []);
});

test('failed staging removes its owned temporary directory', async t => {
  const root = await temporary(t);
  const bundle = await buildLocalBundle(completed(), root, generator);
  t.mock.method(filesystem, 'writeFile', async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(openLocalBundle(bundle, root), (error: unknown) => (error as NodeJS.ErrnoException).code === 'EACCES');
  assert.deepEqual(await readdir(root), []);
});

for (const field of ['catalogBytes', 'sqliteBytes', 'shardBytes'] as const) {
  test(`corrupted ${field} fails its original local binding before staging SQLite`, async t => {
    const root = await temporary(t);
    const bundle = await buildLocalBundle(completed(), root, generator);
    bundle[field][0] = bundle[field][0]! ^ 0xff;
    await assert.rejects(openLocalBundle(bundle, join(root, 'must-not-create')), code('INTEGRITY_FAILURE'));
    assert.deepEqual(await readdir(root), []);
  });
}

test('metadata is unpublished and portable without a private filesystem path or signature assertion', async t => {
  const root = await temporary(t);
  const bundle = await buildLocalBundle(completed(), root, generator, 7);
  const catalog = decodeCatalog(bundle.catalogBytes);
  assert.equal(catalog.generation, 7);
  assert.equal(catalog.publication.state, 'unpublished');
  assert.equal(catalog.publication.release, null);
  assert.equal(catalog.publication.workflow, null);
  assert.equal(catalog.publication.assetId, null);
  assert.throws(() => requirePublishedCatalog(catalog), code('UNSUPPORTED'));
  assert.equal(catalog.coverage.globalDenominator, null);
  assert.equal(catalog.coverage.sourceFreshness, 'unknown');
  for (const bytes of [bundle.catalogBytes, bundle.sqliteBytes, bundle.shardBytes]) assert.equal(bytes.includes(Buffer.from(root)), false);
  assert.equal(bundle.catalogBytes.toString('utf8').includes('signature'), false);
});

test('rejects incomplete checkpoints, changed package observations and invalid generator input', async t => {
  const root = await temporary(t);
  await assert.rejects(buildLocalBundle(initialCheckpoint(revision, owner), root, generator), code('INCOMPLETE_IDENTITY'));
  const changed = completed(); changed.observation!.content!.sha256 = 'a'.repeat(64);
  await assert.rejects(buildLocalBundle(changed, root, generator), code('INTEGRITY_FAILURE'));
  for (const value of ['', 'a'.repeat(39), 'A'.repeat(40)]) await assert.rejects(buildLocalBundle(completed(), root, value), code('INVALID_INPUT'));
  for (const value of [0, -1, 1.5, 1_000_001]) await assert.rejects(buildLocalBundle(completed(), root, generator, value), code('INVALID_INPUT'));
  assert.deepEqual(await readdir(root), []);
});

test('generation changes the catalog without changing immutable SQLite or shard content', async t => {
  const root = await temporary(t);
  const one = await buildLocalBundle(completed(), root, generator, 1);
  const two = await buildLocalBundle(completed(), root, generator, 2);
  assert.deepEqual(one.sqliteBytes, two.sqliteBytes);
  assert.deepEqual(one.shardBytes, two.shardBytes);
  assert.notDeepEqual(one.catalogBytes, two.catalogBytes);
  assert.equal(decodeCatalog(one.catalogBytes).shards[0].file, decodeCatalog(two.catalogBytes).shards[0].file);
});
