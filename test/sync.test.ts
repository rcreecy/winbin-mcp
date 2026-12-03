import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { mkdtemp, open, opendir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { decodeCatalog, encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { checkpointDigest, claimCheckpoint, finalizeCheckpoint, initialCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import type { IndexObservation } from '../src/index.js';
import { LocalIndex } from '../src/index.js';
import { packageIdentity } from '../src/package-source.js';
import type { ProvenanceReceipt } from '../src/provenance.js';
import { trustedRootSha256, verifyCatalogOffline } from '../src/provenance.js';
import { buildLocalBundle } from '../src/shard.js';
import { GenerationStore } from '../src/sync.js';
import type { CatalogVerifier, SyncSource } from '../src/sync.js';
import type { GenerationReader } from '../src/sync.js';

const revision = '1'.repeat(40);
const generator = '2'.repeat(40);
const owner = { runId: '123456789', attempt: 1 };
const t0 = '2026-12-02T12:00:00.000Z';
const t1 = '2026-12-02T12:00:01.000Z';
const t2 = '2026-12-02T12:05:00.000Z';
const t3 = '2026-12-02T12:10:00.000Z';
const t4 = '2026-12-03T01:00:00.000Z';

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function code(expected: string) {
  return (error: unknown) => error instanceof WinbinError && error.code === expected;
}
function observation(filename = 'compatctrl.dll', contentHash = '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160'): IndexObservation {
  return {
    sourceId: packageIdentity.url, recordId: filename, packageSha256: packageIdentity.sha256,
    updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename,
    content: { sha256: contentHash, machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' },
    classification: 'observed',
  };
}
async function temporary(t: TestContext): Promise<string> {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-sync-test-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  return root;
}
async function publishedFixture(scratch: string, generation: number, obs = observation()) {
  const initial = initialCheckpoint(revision, owner);
  const claimed = claimCheckpoint(initial, checkpointDigest(initial), revision, owner, t0)!;
  const finalized = finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: observation() }, t1);
  // Build deterministic base bundle using buildLocalBundle when default observation is used, or custom SQLite for distinct shard tests.
  let catalogBytes: Buffer;
  let shardBytes: Buffer;
  let sqliteBytes: Buffer;
  if (obs.filename === 'compatctrl.dll' && obs.content?.sha256 === observation().content!.sha256) {
    const base = await buildLocalBundle(finalized, scratch, generator, generation);
    const catalog = decodeCatalog(base.catalogBytes);
    catalog.publication = {
      state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: String(100 + generation), tag: `data-${generation}`, immutable: true },
      workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: generator },
      assetId: String(200 + generation),
    };
    catalogBytes = encodeCatalog(catalog);
    shardBytes = base.shardBytes;
    sqliteBytes = base.sqliteBytes;
  } else {
    const dbPath = join(scratch, `custom-${generation}.sqlite`);
    const { LocalIndex } = await import('../src/index.js');
    const idx = new LocalIndex(dbPath);
    const ingested = idx.ingest(obs);
    idx.close();
    const { readFile } = await import('node:fs/promises');
    sqliteBytes = await readFile(dbPath);
    shardBytes = gzipSync(sqliteBytes, { level: 9 });
    shardBytes.writeUInt32LE(0, 4);
    shardBytes[9] = 255;
    const shardHash = sha256(shardBytes);
    const catalog: Catalog = {
      schemaVersion: 1, generation, minimumClientVersion: '0.0.0', sourceCompletedAt: t1,
      generator: { revision: generator, sourceRevision: revision, nodeVersion: process.version,
        sqliteVersion: process.versions.sqlite!, zlibVersion: process.versions.zlib! },
      coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1,
        globalDenominator: null, sourceFreshness: 'unknown' },
      shards: [{ id: 'windows-11-24h2-x64', snapshotId: ingested.snapshotId, compression: 'gzip',
        file: `${shardHash}.sqlite.gz`,
        compressed: { sha256: shardHash, size: shardBytes.length },
        uncompressed: { sha256: sha256(sqliteBytes), size: sqliteBytes.length } }],
      publication: {
        state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
        release: { id: String(100 + generation), tag: `data-${generation}`, immutable: true },
        workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: generator },
        assetId: String(200 + generation),
      },
    };
    catalogBytes = encodeCatalog(catalog);
  }
  const bundleBytes = Buffer.from(`{"syntheticBundleForGeneration":${generation}}\n`);
  const receipt: ProvenanceReceipt = {
    schemaVersion: 1, profile: 'experimental-developer-offline',
    verifier: { name: 'GitHub CLI', version: '2.101.0' },
    catalogSha256: sha256(catalogBytes), trustedRootSha256,
    sourceRevision: generator, verifiedAttestations: 1, checkedAt: t2,
    checks: { softwareRootPin: 'matched', sigstoreBundle: 'verified-by-gh', catalogDigest: 'matched',
      publisherCertificate: 'matched', sourceAndSignerRevisions: 'matched' },
    productionSyncAuthorized: false,
    limitations: ['Synthetic test provenance receipt.'],
  };
  return { catalogBytes, bundleBytes, shardBytes, sqliteBytes, receipt };
}

function makeSource(fixture: Awaited<ReturnType<typeof publishedFixture>>, etag = '"gen-etag"'): {
  source: SyncSource; verifier: CatalogVerifier; catalogCalls: () => number; shardCalls: () => number;
} {
  let catalogs = 0;
  let shards = 0;
  return {
    source: {
      fetchCatalog: async ifNoneMatch => {
        catalogs++;
        if (ifNoneMatch === etag) return { notModified: true };
        return { notModified: false, catalogBytes: fixture.catalogBytes, bundleBytes: fixture.bundleBytes, etag };
      },
      fetchShard: async () => { shards++; return fixture.shardBytes; },
    },
    verifier: async () => fixture.receipt,
    catalogCalls: () => catalogs,
    shardCalls: () => shards,
  };
}

test('lazy sync activates verified metadata without prefetching shards, supports on-demand ensureShard, 12h interval and ETag', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await assert.rejects(store.openGeneration(), code('SNAPSHOT_UNAVAILABLE'));

  const gen1 = await publishedFixture(scratch, 1);
  const src1 = makeSource(gen1, '"etag-1"');
  const outcome1 = await store.sync(src1.source, src1.verifier, { now: t2 });
  assert.deepEqual(outcome1, {
    updated: true, skipped: false, notModified: false, generation: 1,
    stagedShards: [], missingShards: ['windows-11-24h2-x64'],
  });
  assert.equal(src1.catalogCalls(), 1);
  assert.equal(src1.shardCalls(), 0);

  // Lazy generation is coherent, explicitly incomplete until shard is fetched.
  const incompleteReader = await store.openGeneration();
  try {
    assert.equal(incompleteReader.generation, 1);
    assert.equal(incompleteReader.incomplete, true);
    assert.deepEqual(incompleteReader.missingShards, ['windows-11-24h2-x64']);
    assert.throws(() => incompleteReader.search({ filename: 'compatctrl.dll' }), code('SNAPSHOT_UNAVAILABLE'));
  } finally { await incompleteReader.close(); }

  // Within 12h lazy interval, sync skips network check; force overrides and honors 304 ETag.
  const skipped = await store.sync(src1.source, src1.verifier, { now: t3 });
  assert.equal(skipped.skipped, true);
  assert.equal(src1.catalogCalls(), 1);

  const etagHit = await store.sync(src1.source, src1.verifier, { now: t3, force: true });
  assert.equal(etagHit.notModified, true);
  assert.equal(src1.catalogCalls(), 2);

  // On-demand shard fetch validates and enables read-only queries, then reuses cached shard.
  const ensured1 = await store.ensureShard('windows-11-24h2-x64', src1.source);
  assert.deepEqual(ensured1, { generation: 1, shardId: 'windows-11-24h2-x64', reused: false });
  assert.equal(src1.shardCalls(), 1);
  const ensured2 = await store.ensureShard('windows-11-24h2-x64', src1.source);
  assert.deepEqual(ensured2, { generation: 1, shardId: 'windows-11-24h2-x64', reused: true });
  assert.equal(src1.shardCalls(), 1);

  const reader = await store.openGeneration();
  try {
    assert.equal(reader.incomplete, false);
    const resolved = reader.resolve({ filename: 'compatctrl.dll' });
    assert.equal(resolved.candidate.id, `sha256:${observation().content!.sha256}`);
  } finally { await reader.close(); }

  const status = await store.status();
  assert.equal(status.currentGeneration, 1);
  assert.deepEqual(status.installedShards, ['windows-11-24h2-x64']);
  assert.equal(status.activeLeases, 0);
  assert.equal(status.softwareUpdate.policy, 'notify_only');
});

test('selective and full modes prefetch configured shards and reuse unchanged shards across generations', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'selective', selectedShards: ['windows-11-24h2-x64'] });

  const gen1 = await publishedFixture(scratch, 1);
  const src1 = makeSource(gen1, '"e1"');
  const first = await store.sync(src1.source, src1.verifier, { now: t2 });
  assert.deepEqual(first.stagedShards, ['windows-11-24h2-x64']);
  assert.equal(src1.shardCalls(), 1);

  await store.configurePolicy({ mode: 'full' });
  const gen2 = await publishedFixture(scratch, 2);
  const src2 = makeSource(gen2, '"e2"');
  const second = await store.sync(src2.source, src2.verifier, { now: t3 });
  assert.equal(second.generation, 2);
  assert.deepEqual(second.stagedShards, ['windows-11-24h2-x64']);
  // Identical shard digest is reused without a second shard download.
  assert.equal(src2.shardCalls(), 0);
});

for (const mode of ['full', 'selective'] as const) {
  for (const unchanged of ['not-modified', 'same-generation'] as const) {
    test(`${mode} policy prefetches missing shards from the ${unchanged} catalog`, async t => {
      const root = await temporary(t), scratch = await temporary(t);
      const store = await GenerationStore.open(join(root, 'store'));
      const fixture = await publishedFixture(scratch, 1);
      const initial = makeSource(fixture, '"one"');
      await store.sync(initial.source, initial.verifier, { now: t1 });
      assert.deepEqual((await store.status()).missingShards, ['windows-11-24h2-x64']);
      await store.configurePolicy({ mode, selectedShards: ['windows-11-24h2-x64'] });
      let transfers = 0;
      const outcome = await store.sync({
        fetchCatalog: async () => unchanged === 'not-modified' ? { notModified: true } :
          { notModified: false, catalogBytes: fixture.catalogBytes, bundleBytes: fixture.bundleBytes, etag: '"one"' },
        fetchShard: async () => { transfers++; return fixture.shardBytes; },
      }, async () => { throw new Error('Existing verified catalog must be reused'); }, { now: t2 });
      assert.equal(outcome.updated, false);
      assert.equal(outcome.notModified, unchanged === 'not-modified');
      assert.equal(transfers, 1);
      assert.deepEqual(outcome.missingShards, []);
      assert.deepEqual(outcome.stagedShards, ['windows-11-24h2-x64']);
      assert.deepEqual((await store.status()).installedShards, ['windows-11-24h2-x64']);
    });
  }
}

test('failed unchanged-catalog prefetch preserves the active record, last success and retryable missing shard', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  const fixture = await publishedFixture(scratch, 1);
  const source = makeSource(fixture);
  await store.sync(source.source, source.verifier, { now: t1 });
  const before = await readFile(join(path, 'generations', 'gen-1.json'));
  await store.configurePolicy({ mode: 'full' });
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: true }),
    fetchShard: async () => { throw new WinbinError('NETWORK_FAILURE', 'interrupted'); },
  }, source.verifier, { now: t2 }), code('NETWORK_FAILURE'));
  const status = await store.status();
  assert.equal(status.currentGeneration, 1);
  assert.equal(status.lastSuccessAt, t1);
  assert.equal(status.lastErrorCode, 'NETWORK_FAILURE');
  assert.equal(status.stale, true);
  assert.deepEqual(await readFile(join(path, 'generations', 'gen-1.json')), before);
  assert.deepEqual(await readdir(join(path, 'shards')), []);
  assert.deepEqual((await store.sync(source.source, source.verifier, { now: t3 })).missingShards, []);
});

test('an unchanged response without any installed catalog fails closed', async t => {
  const root = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await assert.rejects(store.sync({ fetchCatalog: async () => ({ notModified: true }),
    fetchShard: async () => { throw new Error('must not fetch'); } },
  async () => { throw new Error('must not verify'); }, { now: t1 }), code('INTEGRITY_FAILURE'));
  assert.equal((await store.status()).currentGeneration, null);
});

test('304 and same-generation responses enforce an older pin before any shard prefetch', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  const one = makeSource(await publishedFixture(scratch, 1), '"one"');
  const secondFixture = await publishedFixture(scratch, 2);
  const two = makeSource(secondFixture, '"two"');
  await store.sync(one.source, one.verifier, { now: t1 });
  await store.sync(two.source, two.verifier, { now: t4 });
  await store.configurePolicy({ mode: 'pinned', pinnedGeneration: 1 });
  let transfers = 0;
  for (const notModified of [true, false]) {
    await assert.rejects(store.sync({
      fetchCatalog: async () => notModified ? { notModified: true } :
        { notModified: false, catalogBytes: secondFixture.catalogBytes, bundleBytes: secondFixture.bundleBytes },
      fetchShard: async () => { transfers++; throw new Error('Pinned mismatch must not fetch a shard'); },
    }, two.verifier, { now: t4, prefetchShards: ['windows-11-24h2-x64'] }), code('UNSUPPORTED'));
    const status = await store.status();
    assert.equal(status.currentGeneration, 2);
    assert.equal(status.pinnedGeneration, 1);
    assert.equal(status.lastSuccessAt, t4);
    assert.equal(status.lastErrorCode, 'UNSUPPORTED');
    assert.equal(status.stale, true);
  }
  assert.equal(transfers, 0);
  assert.deepEqual(await readdir(join(path, 'shards')), []);
});

test('denied validation-file cleanup prevents activation, preserves primary codes and exposes safe manual inspection', async t => {
  for (const [primaryCode, replace] of [[null, false], ['INCOMPATIBLE_SCHEMA', false], [null, true]] as const) {
    const root = await temporary(t), scratch = await temporary(t);
    const path = join(root, 'store');
    const store = await GenerationStore.open(path);
    await store.configurePolicy({ mode: 'full' });
    const one = makeSource(await publishedFixture(scratch, 1));
    const two = makeSource(await publishedFixture(scratch, 2, observation('two.dll', 'b'.repeat(64))), '"two"');
    await store.sync(one.source, one.verifier, { now: t1 });
    const nativeOpen = filesystem.open;
    const nativeUnlink = filesystem.unlink;
    const nativeLstat = filesystem.lstat;
    const nativeStatus = LocalIndex.prototype.status;
    let validating = false;
    t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
      if (String(args[0]).startsWith(join(path, 'shards', '.check-'))) validating = true;
      return nativeOpen(...args);
    });
    t.mock.method(LocalIndex.prototype, 'status', function(this: LocalIndex) {
      if (validating && primaryCode) throw new WinbinError(primaryCode, 'Synthetic schema rejection.');
      return nativeStatus.call(this);
    });
    t.mock.method(filesystem, 'unlink', async (...args: Parameters<typeof filesystem.unlink>) => {
      if (String(args[0]).startsWith(join(path, 'shards', '.check-'))) {
        validating = false;
        throw Object.assign(new Error('private cleanup path and secret'), { code: 'EACCES' });
      }
      return nativeUnlink(...args);
    });
    let replaced = false;
    t.mock.method(filesystem, 'lstat', async (...args: Parameters<typeof filesystem.lstat>) => {
      if (replace && !replaced && String(args[0]).startsWith(join(path, 'shards', '.check-'))) {
        replaced = true;
        validating = false;
        await rename(args[0], join(path, 'shards', '.retained-original'));
        await writeFile(args[0], 'foreign owner');
      }
      return nativeLstat(...args);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(store.sync(two.source, two.verifier, { now: t2 }), (error: unknown) =>
        error instanceof WinbinError && error.code === (primaryCode ?? 'INTEGRITY_FAILURE') &&
        error.message.includes('manual inspection') && !error.message.includes(root) && !error.message.includes('secret'));
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal((await store.status()).currentGeneration, 1);
    const checkFiles = (await readdir(join(path, 'shards'))).filter(name => name.startsWith('.check-'));
    assert.equal(checkFiles.length, 1);
    if (replace) assert.equal(await readFile(join(path, 'shards', checkFiles[0]!), 'utf8'), 'foreign owner');
    const current = await store.openGeneration();
    try { assert.equal(current.resolve({ filename: 'compatctrl.dll' }).candidate.id, `sha256:${observation().content!.sha256}`); }
    finally { await current.close(); }
  }
});

test('lazy activation reports an already installed shared shard as present', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });
  const one = makeSource(await publishedFixture(scratch, 1));
  await store.sync(one.source, one.verifier, { now: t1 });
  await store.configurePolicy({ mode: 'lazy' });
  const two = makeSource(await publishedFixture(scratch, 2), '"two"');
  const result = await store.sync(two.source, two.verifier, { now: t4 });
  assert.deepEqual(result.stagedShards, []);
  assert.deepEqual(result.missingShards, []);
  assert.equal(two.shardCalls(), 0);
});

test('GC excludes a reader attempting to acquire a generation after the lease snapshot', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  await store.configurePolicy({ mode: 'full' });
  for (let generation = 1; generation <= 3; generation++) {
    const source = makeSource(await publishedFixture(scratch, generation,
      observation(`generation-${generation}.dll`, String(generation).repeat(64))), `"${generation}"`);
    await store.sync(source.source, source.verifier, { now: [t1, t2, t3][generation - 1]! });
  }
  const native = filesystem.opendir;
  let attempted = false;
  let escaped: GenerationReader | undefined;
  let failure: unknown;
  t.mock.method(filesystem, 'opendir', async (...args: Parameters<typeof opendir>) => {
    if (String(args[0]) === join(path, 'generations') && !attempted) {
      attempted = true;
      try { escaped = await store.openGeneration(1); } catch (error) { failure = error; }
    }
    return native(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  try {
    const collected = await store.gc();
    assert.equal(attempted, true);
    assert.equal(escaped, undefined);
    assert.ok(code('RESOURCE_LIMIT')(failure));
    assert.deepEqual(collected.removedGenerations, [1]);
    assert.equal((await store.status()).activeLeases, 0);
  } finally { await escaped?.close(); }
});

test('oversized shard input is rejected before copying it or replacing the current generation', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });
  const one = makeSource(await publishedFixture(scratch, 1));
  await store.sync(one.source, one.verifier, { now: t1 });
  const two = await publishedFixture(scratch, 2, observation('other.dll', 'b'.repeat(64)));
  const oversized = Buffer.alloc(2 * 1024 * 1024 + 1);
  const native = Buffer.from;
  let copies = 0;
  t.mock.method(Buffer, 'from', (...args: unknown[]) => {
    if (args[0] === oversized) copies++;
    return Reflect.apply(native, Buffer, args) as Buffer;
  });
  await assert.rejects(store.sync({ fetchCatalog: async () => ({ notModified: false,
    catalogBytes: two.catalogBytes, bundleBytes: two.bundleBytes }), fetchShard: async () => oversized },
  async () => two.receipt, { now: t2 }), code('RESOURCE_LIMIT'));
  assert.equal(copies, 0);
  assert.equal((await store.status()).currentGeneration, 1);
});

test('generation and shard entry caps reject new objects before transfer, and GC cap failures preserve entries', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  await store.configurePolicy({ mode: 'full' });
  const one = makeSource(await publishedFixture(scratch, 1));
  await store.sync(one.source, one.verifier, { now: t1 });
  for (let value = 100; value < 131; value++) await writeFile(join(path, 'generations', `gen-${value}.json`), '{}');
  const two = makeSource(await publishedFixture(scratch, 2, observation('two.dll', 'b'.repeat(64))), '"two"');
  await assert.rejects(store.sync(two.source, two.verifier, { now: t2 }), code('RESOURCE_LIMIT'));
  assert.equal(two.shardCalls(), 0);
  assert.equal((await store.status()).currentGeneration, 1);
  await writeFile(join(path, 'generations', 'gen-999.json'), '{}');
  const before = (await readdir(join(path, 'generations'))).sort();
  await assert.rejects(store.gc(), code('RESOURCE_LIMIT'));
  assert.deepEqual((await readdir(join(path, 'generations'))).sort(), before);

  const shardRoot = await temporary(t);
  const shardStore = await GenerationStore.open(join(shardRoot, 'store'));
  await shardStore.configurePolicy({ mode: 'full' });
  await shardStore.sync(one.source, one.verifier, { now: t1 });
  const shardsPath = join(shardRoot, 'store', 'shards');
  for (let value = 0; value < 31; value++) await writeFile(join(shardsPath, `${value.toString(16).padStart(64, '0')}.sqlite`), 'unreferenced');
  await assert.rejects(shardStore.sync(two.source, two.verifier, { now: t2 }), code('RESOURCE_LIMIT'));
  assert.equal(two.shardCalls(), 0);
  await writeFile(join(shardsPath, `${'f'.repeat(64)}.sqlite`), 'unreferenced');
  const shardNames = (await readdir(shardsPath)).sort();
  await assert.rejects(shardStore.gc(), code('RESOURCE_LIMIT'));
  assert.deepEqual((await readdir(shardsPath)).sort(), shardNames);
});

test('reader lease caps bound admission and scanning without deleting live or stale lease files', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  const fixture = makeSource(await publishedFixture(scratch, 1));
  await store.sync(fixture.source, fixture.verifier, { now: t1 });
  const leases = join(path, 'leases');
  for (let value = 0; value < 64; value++) await writeFile(join(leases,
    `lease-1-00000000-0000-0000-0000-${String(value).padStart(12, '0')}.json`), '{"generation":1}\n');
  assert.equal((await store.status()).activeLeases, 64);
  await assert.rejects(store.openGeneration(), code('RESOURCE_LIMIT'));
  assert.equal((await readdir(leases)).length, 64);
  await writeFile(join(leases, 'lease-1-ffffffff-ffff-ffff-ffff-ffffffffffff.json'), '{"generation":1}\n');
  await assert.rejects(store.status(), code('RESOURCE_LIMIT'));
  await assert.rejects(store.gc(), code('RESOURCE_LIMIT'));
  assert.equal((await readdir(leases)).length, 65);
});

test('interrupted state staging cleans written prefixes and leaves prior active state readable', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  const fixture = makeSource(await publishedFixture(scratch, 1));
  await store.sync(fixture.source, fixture.verifier, { now: t1 });
  const before = await readFile(join(path, 'state.json'));
  const native = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await native(...args);
    if (String(args[0]).startsWith(join(path, '.stage-'))) {
      t.mock.method(handle, 'writeFile', async () => {
        await handle.write(Buffer.from('partial'));
        throw Object.assign(new Error('injected interrupted write'), { code: 'EIO' });
      });
    }
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(store.configurePolicy({ mode: 'full' }));
  assert.deepEqual(await readFile(join(path, 'state.json')), before);
  assert.deepEqual((await readdir(path)).sort(), ['generations', 'leases', 'shards', 'state.json']);
  assert.equal((await store.status()).currentGeneration, 1);
});

test('experimental receipt gate rejects a different software root or claimed production authorization', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });
  const one = makeSource(await publishedFixture(scratch, 1));
  await store.sync(one.source, one.verifier, { now: t1 });
  const two = await publishedFixture(scratch, 2, observation('two.dll', 'b'.repeat(64)));
  let transferred = false;
  const source: SyncSource = {
    fetchCatalog: async () => ({ notModified: false, catalogBytes: two.catalogBytes, bundleBytes: two.bundleBytes }),
    fetchShard: async () => { transferred = true; return two.shardBytes; },
  };
  for (const change of [{ trustedRootSha256: '0'.repeat(64) }, { productionSyncAuthorized: true }]) {
    await assert.rejects(store.sync(source, async () => ({ ...two.receipt, ...change } as unknown as ProvenanceReceipt), { now: t2 }), code('INTEGRITY_FAILURE'));
  }
  assert.equal(transferred, false);
  assert.equal((await store.status()).currentGeneration, 1);
});

test('rollback verifies present previous-shard bytes before replacing the working active generation', async t => {
  const root = await temporary(t), scratch = await temporary(t);
  const path = join(root, 'store');
  const store = await GenerationStore.open(path);
  await store.configurePolicy({ mode: 'full' });
  const one = await publishedFixture(scratch, 1, observation('one.dll', '1'.repeat(64)));
  const two = await publishedFixture(scratch, 2, observation('two.dll', '2'.repeat(64)));
  await store.sync(makeSource(one).source, makeSource(one).verifier, { now: t1 });
  await store.sync(makeSource(two, '"two"').source, makeSource(two, '"two"').verifier, { now: t2 });
  const oldShard = decodeCatalog(one.catalogBytes).shards[0].uncompressed.sha256;
  await writeFile(join(path, 'shards', `${oldShard}.sqlite`), 'corrupt previous shard');
  const before = await readFile(join(path, 'state.json'));
  await assert.rejects(store.rollback(), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readFile(join(path, 'state.json')), before);
  assert.equal((await store.status()).currentGeneration, 2);
  const current = await store.openGeneration();
  try { assert.equal(current.resolve({ filename: 'two.dll' }).candidate.id, `sha256:${'2'.repeat(64)}`); }
  finally { await current.close(); }
});

test('corrupt, incompatible, unsigned, mismatched and interrupted updates fail closed and retain active generation (V-SYN-01)', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });

  const gen1 = await publishedFixture(scratch, 1);
  const src1 = makeSource(gen1, '"e1"');
  await store.sync(src1.source, src1.verifier, { now: t2 });

  const gen2 = await publishedFixture(scratch, 2, observation('other.dll', 'b'.repeat(64)));
  const draftCatalog = decodeCatalog(gen2.catalogBytes);
  (draftCatalog as unknown as Record<string, unknown>).publication = {
    state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
    release: null, workflow: null, assetId: null,
  };
  const draftBytes = encodeCatalog(draftCatalog);

  let shardFetched = false;
  const rejectVerifier: CatalogVerifier = async () => { throw new WinbinError('INTEGRITY_FAILURE', 'Attestation invalid'); };

  // 1. Draft catalog rejected before verifier or shard fetch.
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: draftBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => { shardFetched = true; return gen2.shardBytes; },
  }, rejectVerifier, { now: t3 }), code('UNSUPPORTED'));

  // 2. Incompatible catalog schemaVersion rejected.
  const badSchema = Buffer.from(gen2.catalogBytes.toString('utf8').replace('"schemaVersion":1', '"schemaVersion":2'));
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: badSchema, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => { shardFetched = true; return gen2.shardBytes; },
  }, rejectVerifier, { now: t3 }), code('INCOMPATIBLE_SCHEMA'));

  // 3. Unsigned / failed provenance rejected before shard fetch.
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => { shardFetched = true; return gen2.shardBytes; },
  }, rejectVerifier, { now: t3 }), code('INTEGRITY_FAILURE'));
  assert.equal(shardFetched, false);

  // 4. Forged receipt bound to wrong catalog hash rejected.
  await assert.rejects(store.sync({
    async fetchCatalog() { return { notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: Buffer.from('{}') }; },
    async fetchShard() { throw new Error('build-only receipt must fail before shard access'); },
  }, async () => ({ ...gen2.receipt, profile: 'experimental-unpublished-build' } as unknown as ProvenanceReceipt),
  { now: t3 }), code('INTEGRITY_FAILURE'));

  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => { shardFetched = true; return gen2.shardBytes; },
  }, async () => ({ ...gen2.receipt, catalogSha256: '0'.repeat(64) }), { now: t3 }), code('INTEGRITY_FAILURE'));
  assert.equal(shardFetched, false);

  // 5. Corrupt shard bytes, incompatible SQLite schema, and interrupted shard fetch retain generation 1.
  const corruptShard = Buffer.from(gen2.shardBytes);
  corruptShard[corruptShard.length - 1] = corruptShard[corruptShard.length - 1]! ^ 0xff;
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => corruptShard,
  }, async () => gen2.receipt, { now: t3 }), code('INTEGRITY_FAILURE'));

  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => { throw new WinbinError('NETWORK_FAILURE', 'Transfer interrupted'); },
  }, async () => gen2.receipt, { now: t3 }), code('NETWORK_FAILURE'));

  // 6. Malicious SQLite with incompatible user_version / table inside matching gzip/catalog fails INCOMPATIBLE_SCHEMA before activation.
  const evilDbPath = join(scratch, 'evil.sqlite');
  const evilDb = new DatabaseSync(evilDbPath);
  evilDb.exec('CREATE TABLE evil (id INTEGER PRIMARY KEY); PRAGMA user_version=99;');
  evilDb.close();
  const { readFile } = await import('node:fs/promises');
  const evilBytes = await readFile(evilDbPath);
  const evilGzip = gzipSync(evilBytes, { level: 9 });
  evilGzip.writeUInt32LE(0, 4); evilGzip[9] = 255;
  const evilCatalog = decodeCatalog(gen2.catalogBytes);
  evilCatalog.shards[0].compressed = { sha256: sha256(evilGzip), size: evilGzip.length };
  evilCatalog.shards[0].uncompressed = { sha256: sha256(evilBytes), size: evilBytes.length };
  evilCatalog.shards[0].file = `${sha256(evilGzip)}.sqlite.gz`;
  const evilCatalogBytes = encodeCatalog(evilCatalog);
  const evilReceipt = { ...gen2.receipt, catalogSha256: sha256(evilCatalogBytes) };
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: evilCatalogBytes, bundleBytes: gen2.bundleBytes }),
    fetchShard: async () => evilGzip,
  }, async () => evilReceipt, { now: t3 }), code('INCOMPATIBLE_SCHEMA'));

  // Active generation 1 must remain completely intact and stale status visible.
  const status = await store.status();
  assert.equal(status.currentGeneration, 1);
  assert.equal(status.stale, true);
  assert.equal(status.lastErrorCode, 'INCOMPATIBLE_SCHEMA');
  const reader = await store.openGeneration();
  try {
    assert.equal(reader.generation, 1);
    assert.equal(reader.resolve({ filename: 'compatctrl.dll' }).candidate.id, `sha256:${observation().content!.sha256}`);
  } finally { await reader.close(); }
});

test('offline and pinned modes enforce policy without network fetches or silent advancement (V-SYN-01)', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  const gen1 = await publishedFixture(scratch, 1);
  const src1 = makeSource(gen1, '"e1"');
  await store.sync(src1.source, src1.verifier, { now: t2, prefetchShards: ['windows-11-24h2-x64'] });

  // Offline mode forbids any network fetch while continuing to serve active generation 1.
  await store.configurePolicy({ mode: 'offline' });
  let touched = false;
  const untouchedSource: SyncSource = {
    fetchCatalog: async () => { touched = true; throw new Error('must not run'); },
    fetchShard: async () => { touched = true; throw new Error('must not run'); },
  };
  await assert.rejects(store.sync(untouchedSource, async () => { touched = true; return gen1.receipt; }, { now: t3 }), code('OFFLINE'));
  await assert.rejects(store.ensureShard('windows-11-24h2-x64', untouchedSource), code('OFFLINE'));
  assert.equal(touched, false);

  const offlineReader = await store.openGeneration();
  try { assert.equal(offlineReader.resolve({ filename: 'compatctrl.dll' }).snapshotId.startsWith('local:'), true); }
  finally { await offlineReader.close(); }

  // Pinned mode prevents silently advancing to generation 2.
  await store.configurePolicy({ mode: 'pinned', pinnedGeneration: 1 });
  const gen2 = await publishedFixture(scratch, 2, observation('other.dll', 'c'.repeat(64)));
  const src2 = makeSource(gen2, '"e2"');
  await assert.rejects(store.sync(src2.source, src2.verifier, { now: t3 }), code('UNSUPPORTED'));
  assert.equal(src2.shardCalls(), 0);
  assert.equal((await store.status()).currentGeneration, 1);

  // Unpinned generation rollback (gen 2 -> gen 1) is rejected; conflicting gen 2 catalog is rejected.
  await store.configurePolicy({ mode: 'full', pinnedGeneration: null });
  await store.sync(src2.source, src2.verifier, { now: t3 });
  assert.equal((await store.status()).currentGeneration, 2);
  await assert.rejects(store.sync(src1.source, src1.verifier, { now: t4 }), code('INTEGRITY_FAILURE'));
});

test('concurrent readers/writers, coherent generations, safe rollback and lease-aware GC (V-SYN-02)', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const storePath = join(root, 'store');
  const store = await GenerationStore.open(storePath);
  await store.configurePolicy({ mode: 'full' });

  const gen1 = await publishedFixture(scratch, 1, observation('one.dll', '1'.repeat(64)));
  const gen2 = await publishedFixture(scratch, 2, observation('two.dll', '2'.repeat(64)));
  const gen3 = await publishedFixture(scratch, 3, observation('three.dll', '3'.repeat(64)));

  await store.sync(makeSource(gen1, '"1"').source, makeSource(gen1, '"1"').verifier, { now: t1 });
  const readerGen1 = await store.openGeneration();
  assert.equal(readerGen1.generation, 1);
  assert.equal((await store.status()).activeLeases, 1);

  // Concurrent writer collision fails closed while holding lock and keeps existing generation coherent.
  let enteredSecondWriter = false;
  await store.sync({
    fetchCatalog: async () => {
      await assert.rejects(store.sync(makeSource(gen3, '"3"').source, makeSource(gen3, '"3"').verifier, { now: t2 }), error => {
        enteredSecondWriter = true;
        return code('RESOURCE_LIMIT')(error);
      });
      return { notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: gen2.bundleBytes, etag: '"2"' };
    },
    fetchShard: async () => gen2.shardBytes,
  }, async () => gen2.receipt, { now: t2 });
  assert.equal(enteredSecondWriter, true);

  // Advance to gen 3 so gen 1 is neither current (3) nor lastKnownGood (2).
  await store.sync(makeSource(gen3, '"3"').source, makeSource(gen3, '"3"').verifier, { now: t3 });
  const readerGen3 = await store.openGeneration();
  assert.equal(readerGen3.generation, 3);
  assert.equal(readerGen1.resolve({ filename: 'one.dll' }).candidate.id, `sha256:${'1'.repeat(64)}`);
  assert.equal(readerGen3.resolve({ filename: 'three.dll' }).candidate.id, `sha256:${'3'.repeat(64)}`);

  // GC must retain generation 1 (active reader lease), 2 (lastKnownGood), and 3 (current).
  const gcWhileInUse = await store.gc();
  assert.deepEqual(gcWhileInUse.removedGenerations, []);
  assert.deepEqual(gcWhileInUse.retainedGenerations, [1, 2, 3]);

  // Close gen 1 reader -> GC now safely collects gen 1 and its unreferenced shard.
  await readerGen1.close();
  const gcAfterClose = await store.gc();
  assert.deepEqual(gcAfterClose.removedGenerations, [1]);
  assert.deepEqual(gcAfterClose.retainedGenerations, [2, 3]);
  assert.equal(gcAfterClose.removedShards.length, 1);
  await assert.rejects(store.openGeneration(1), code('SNAPSHOT_UNAVAILABLE'));

  // Safe rollback from gen 3 -> gen 2 preserves active gen 3 reader while new readers see gen 2.
  const rolled = await store.rollback();
  assert.deepEqual(rolled, { previousGeneration: 3, currentGeneration: 2 });
  const readerGen2 = await store.openGeneration();
  try {
    assert.equal(readerGen2.generation, 2);
    assert.equal(readerGen2.resolve({ filename: 'two.dll' }).candidate.id, `sha256:${'2'.repeat(64)}`);
    assert.equal(readerGen3.resolve({ filename: 'three.dll' }).candidate.id, `sha256:${'3'.repeat(64)}`);
  } finally {
    await readerGen2.close();
    await readerGen3.close();
  }
  assert.equal((await store.status()).activeLeases, 0);
});

test('tampered local store state or shard bytes fail closed without opening corrupted SQLite', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const storePath = join(root, 'store');
  const store = await GenerationStore.open(storePath);
  await store.configurePolicy({ mode: 'full' });
  const gen1 = await publishedFixture(scratch, 1);
  const src1 = makeSource(gen1);
  await store.sync(src1.source, src1.verifier, { now: t1 });

  const shardFiles = await readdir(join(storePath, 'shards'));
  assert.equal(shardFiles.length, 1);
  await writeFile(join(storePath, 'shards', shardFiles[0]!), Buffer.from('corrupted sqlite bytes'));
  await assert.rejects(store.openGeneration(), code('INTEGRITY_FAILURE'));
  await assert.rejects(store.status(), code('INTEGRITY_FAILURE'));
});

test('pinned generation resists GC across newer generations, allows pin-targeted reactivation, and integrates with provenance verifier', async t => {
  const root = await temporary(t);
  const scratch = await temporary(t);
  const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });

  const gen1 = await publishedFixture(scratch, 1, observation('one.dll', '1'.repeat(64)));
  const gen2 = await publishedFixture(scratch, 2, observation('two.dll', '2'.repeat(64)));
  const gen3 = await publishedFixture(scratch, 3, observation('three.dll', '3'.repeat(64)));
  await store.sync(makeSource(gen1, '"1"').source, makeSource(gen1, '"1"').verifier, { now: t1 });
  // Pin generation 1 while allowing lazy checks to advance current to 2 and 3.
  await store.configurePolicy({ pinnedGeneration: 1 });
  await store.sync(makeSource(gen2, '"2"').source, makeSource(gen2, '"2"').verifier, { now: t2 });
  await store.sync(makeSource(gen3, '"3"').source, makeSource(gen3, '"3"').verifier, { now: t3 });

  const gcOutcome = await store.gc();
  assert.deepEqual(gcOutcome.removedGenerations, []);
  assert.deepEqual(gcOutcome.retainedGenerations, [1, 2, 3]);

  // Explicit pinned-mode re-activation of gen 1 preserves immutable gen-1 record without conflict.
  await store.configurePolicy({ mode: 'pinned', pinnedGeneration: 1 });
  const reactivated = await store.sync(makeSource(gen1, '"1"').source, makeSource(gen1, '"1"').verifier, { now: t4 });
  assert.equal(reactivated.updated, true);
  assert.equal(reactivated.generation, 1);
  assert.equal((await store.status()).currentGeneration, 1);

  // Integrating verifyCatalogOffline policy seam rejects malformed verifier output before shard fetch or activation.
  const { readFile } = await import('node:fs/promises');
  const roots = await readFile(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));
  const ghVersion = 'gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0\n';
  let fetchedMalformedShard = false;
  await store.configurePolicy({ mode: 'full', pinnedGeneration: null });
  await assert.rejects(store.sync({
    fetchCatalog: async () => ({ notModified: false, catalogBytes: gen2.catalogBytes, bundleBytes: Buffer.from('{}\n') }),
    fetchShard: async () => { fetchedMalformedShard = true; return gen2.shardBytes; },
  }, (catalogBytes, bundleBytes) => verifyCatalogOffline(catalogBytes, bundleBytes, roots, scratch, async (_cmd, args) => ({
    stdout: Buffer.from(args[0] === '--version' ? ghVersion : '{}'),
  })), { now: t4 }), code('INTEGRITY_FAILURE'));
  assert.equal(fetchedMalformedShard, false);
  assert.equal((await store.status()).currentGeneration, 1);
});
