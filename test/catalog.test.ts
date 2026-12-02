import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { catalogDigest, decodeCatalog, encodeCatalog, requirePublishedCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { WinbinError } from '../src/errors.js';

// All digest, release, asset and revision values below are synthetic, not publication evidence.
function draft(): Catalog {
  return { schemaVersion: 1, generation: 1, minimumClientVersion: '0.0.0', sourceCompletedAt: '2026-12-02T12:00:00.000Z',
    generator: { revision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), nodeVersion: 'v24.15.0', sqliteVersion: '3.51.3', zlibVersion: '1.3.1-e00f703' },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId: `local:${'c'.repeat(64)}`, compression: 'gzip', file: `${'d'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'd'.repeat(64), size: 1024 }, uncompressed: { sha256: 'e'.repeat(64), size: 8192 } }],
    publication: { state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989', release: null, workflow: null, assetId: null } };
}
function published(): Catalog {
  const value = draft();
  value.publication = { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
    release: { id: '123', tag: 'data-1', immutable: true },
    workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: value.generator.revision }, assetId: '456' };
  return value;
}
function code(expected: string): (error: unknown) => boolean {
  return error => error instanceof WinbinError && error.code === expected;
}

test('canonical catalog bytes and SHA-256 are deterministic across property insertion order', () => {
  const value = draft();
  const bytes = encodeCatalog(value);
  assert.deepEqual(decodeCatalog(bytes), value);
  assert.ok(bytes.toString('utf8').endsWith('\n'));
  assert.equal(bytes.toString('utf8').split('\n').length, 2);
  const reordered = Object.fromEntries(Object.entries(value).reverse());
  assert.deepEqual(encodeCatalog(reordered), bytes);
  assert.equal(catalogDigest(value), createHash('sha256').update(bytes).digest('hex'));
});

test('rejects malformed, oversized, noncanonical and duplicate-key encodings', () => {
  const bytes = encodeCatalog(draft());
  for (const invalid of [Buffer.from('{'), bytes.subarray(0, -1), Buffer.from(` ${bytes.toString('utf8')}`),
    Buffer.from(bytes.toString('utf8').replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1')),
    Buffer.from(JSON.stringify(draft(), null, 2))]) {
    assert.throws(() => decodeCatalog(invalid), code('INTEGRITY_FAILURE'));
  }
  assert.throws(() => decodeCatalog(Buffer.alloc(65537)), code('RESOURCE_LIMIT'));
});

test('rejects unknown fields, incompatible schema, product broadening and invalid primitives', () => {
  assert.throws(() => encodeCatalog({ ...draft(), schemaVersion: 2 }), code('INCOMPATIBLE_SCHEMA'));
  const mutations: Array<(value: Catalog) => unknown> = [
    value => ({ ...value, privatePath: 'C:/private' }),
    value => ({ ...value, minimumClientVersion: '9.0.0' }),
    value => ({ ...value, generation: 0 }),
    value => ({ ...value, generation: 1000001 }),
    value => ({ ...value, generation: 1.5 }),
    value => ({ ...value, sourceCompletedAt: '2026-12-02' }),
    value => ({ ...value, generator: { ...value.generator, revision: 'A'.repeat(40) } }),
    value => ({ ...value, generator: { ...value.generator, nodeVersion: 'v26.0.0' } }),
    value => ({ ...value, generator: { ...value.generator, zlibVersion: '../version' } }),
    value => ({ ...value, coverage: { ...value.coverage, scope: 'all-windows' } }),
    value => ({ ...value, coverage: { ...value.coverage, packages: 2 } }),
    value => ({ ...value, coverage: { ...value.coverage, globalDenominator: 1 } }),
    value => ({ ...value, shards: [] }),
    value => ({ ...value, shards: [...value.shards, ...value.shards] }),
  ];
  for (const mutate of mutations) assert.throws(() => encodeCatalog(mutate(draft())), code('INVALID_INPUT'));
});

test('binds exact shard filename, scope, snapshot, digest algorithm and expansion bounds', () => {
  for (const replacement of [
    { id: 'windows-10-x64' }, { compression: 'zip' }, { snapshotId: 'latest' },
    { file: `../${'d'.repeat(64)}.sqlite.gz` }, { file: `C:\\${'d'.repeat(64)}.sqlite.gz` },
    { file: `${'f'.repeat(64)}.sqlite.gz` },
    { compressed: { sha256: 'D'.repeat(64), size: 1024 } },
    { compressed: { sha256: 'd'.repeat(64), size: 0 } },
    { compressed: { sha256: 'd'.repeat(64), size: 2 * 1024 * 1024 + 1 } },
    { uncompressed: { sha256: 'e'.repeat(64), size: 8 * 1024 * 1024 + 1 } },
    { uncompressed: { sha256: 'e'.repeat(64), size: 1024 * 128 + 1 } },
    { uncompressed: { sha1: 'e'.repeat(40), size: 8192 } },
  ]) {
    const value = draft();
    assert.throws(() => encodeCatalog({ ...value, shards: [{ ...value.shards[0], ...replacement }] }), code('INVALID_INPUT'));
  }
  const edge = draft();
  edge.shards[0].uncompressed.size = edge.shards[0].compressed.size * 128;
  assert.equal(decodeCatalog(encodeCatalog(edge)).shards[0].uncompressed.size, 131072);
});

test('draft gate fails closed; structural published claims do not themselves prove provenance', () => {
  assert.throws(() => requirePublishedCatalog(draft()), code('UNSUPPORTED'));
  const synthetic = published();
  assert.deepEqual(requirePublishedCatalog(synthetic), synthetic);
  assert.deepEqual(decodeCatalog(encodeCatalog(synthetic)), synthetic);
  for (const replacement of [
    { repository: 'other/repo' }, { repositoryId: '1' }, { assetId: '0' },
    { release: { id: '123', tag: 'latest', immutable: true } },
    { release: { id: '123', tag: 'data-1', immutable: false } },
    { workflow: { path: '.github/workflows/untrusted.yml', ref: 'refs/heads/main', sha: 'a'.repeat(40) } },
    { workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/other', sha: 'a'.repeat(40) } },
    { workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: 'b'.repeat(40) } },
    { release: { id: '1'.repeat(21), tag: 'data-1', immutable: true } },
  ]) assert.throws(() => encodeCatalog({ ...synthetic, publication: { ...synthetic.publication, ...replacement } }), code('INVALID_INPUT'));
  const value = draft();
  assert.throws(() => encodeCatalog({ ...value, publication: { ...value.publication, assetId: '123' } }), code('INVALID_INPUT'));
});
