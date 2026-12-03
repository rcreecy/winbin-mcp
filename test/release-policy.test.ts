import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { WinbinError } from '../src/errors.js';
import { validatePublishedRelease, validateReleaseCandidate } from '../src/release-policy.js';

interface Asset { id: number | string; name: string; state: string; content_type: string; size: number; digest: string }
interface Release {
  id: number | string; url: string; html_url: string; tag_name: string; target_commitish: string;
  draft: boolean; prerelease: boolean; immutable: boolean; assets: Asset[];
}
function catalog(): Catalog {
  // Synthetic metadata and publication IDs only. This fixture is not a real release or signature proof.
  return { schemaVersion: 1, generation: 7, minimumClientVersion: '0.0.0', sourceCompletedAt: '2026-12-02T12:00:00.000Z',
    generator: { revision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), nodeVersion: 'v24.15.0', sqliteVersion: '3.51.3', zlibVersion: '1.3.1-e00f703' },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId: `local:${'c'.repeat(64)}`, compression: 'gzip', file: `${'d'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'd'.repeat(64), size: 1024 }, uncompressed: { sha256: 'e'.repeat(64), size: 8192 } }],
    publication: { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: '101', tag: 'data-7', immutable: true },
      workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: 'a'.repeat(40) }, assetId: '202' } };
}
function fixture(value = catalog()): { catalog: Catalog; bytes: Buffer; release: Release } {
  assert.equal(value.publication.state, 'published');
  if (value.publication.state !== 'published') throw new Error('Synthetic published fixture required.');
  const bytes = encodeCatalog(value);
  return { catalog: value, bytes, release: { id: value.publication.release.id,
    url: `https://api.github.com/repos/rcreecy/winbin-mcp/releases/${value.publication.release.id}`,
    html_url: `https://github.com/rcreecy/winbin-mcp/releases/tag/data-${value.generation}`, tag_name: `data-${value.generation}`,
    target_commitish: value.generator.revision, draft: false, prerelease: false, immutable: true,
    assets: [{ id: '203', name: 'catalog.json', state: 'uploaded', content_type: 'application/json', size: bytes.length,
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` },
    { id: value.publication.assetId, name: value.shards[0].file, state: 'uploaded', content_type: 'application/gzip',
      size: value.shards[0].compressed.size, digest: `sha256:${value.shards[0].compressed.sha256}` }] } };
}
function code(expected = 'INTEGRITY_FAILURE'): (error: unknown) => boolean {
  return error => error instanceof WinbinError && error.code === expected;
}

test('selects catalog asset independently while binding the shard asset to catalog publication', () => {
  const f = fixture();
  assert.deepEqual(validatePublishedRelease(f.release, f.catalog, f.bytes), { catalogAssetId: '203', shardAssetId: '202', tag: 'data-7' });
  f.release.assets.reverse();
  assert.deepEqual(validatePublishedRelease(f.release, f.catalog, f.bytes), { catalogAssetId: '203', shardAssetId: '202', tag: 'data-7' });
});

test('accepts safe numeric IDs and canonical decimal strings without rounding larger strings', () => {
  const numeric = fixture();
  numeric.release.id = 101;
  numeric.release.assets[0]!.id = 203;
  numeric.release.assets[1]!.id = 202;
  assert.equal(validatePublishedRelease(numeric.release, numeric.catalog, numeric.bytes).shardAssetId, '202');
  const large = catalog();
  if (large.publication.state !== 'published') throw new Error('Expected synthetic publication.');
  large.publication.release.id = '9007199254740993';
  const precise = fixture(large);
  assert.equal(validatePublishedRelease(precise.release, precise.catalog, precise.bytes).tag, 'data-7');
  for (const invalid of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '01', '0', '-1', '1e3', ' 101', '1'.repeat(21)]) {
    const f = fixture();
    assert.throws(() => validatePublishedRelease({ ...f.release, id: invalid }, f.catalog, f.bytes), code());
    const assets = [...f.release.assets];
    assert.throws(() => validatePublishedRelease({ ...f.release, assets: [{ ...assets[0], id: invalid }, assets[1]] }, f.catalog, f.bytes), code());
  }
});

test('requires fixed-repository release URLs, exact tag, source SHA and immutable final state', () => {
  const f = fixture();
  for (const replacement of [
    { id: '999' }, { tag_name: 'latest' }, { tag_name: 'data-8' }, { target_commitish: 'main' },
    { target_commitish: 'A'.repeat(40) }, { draft: true }, { prerelease: true }, { immutable: false },
    { url: 'https://api.github.com/repos/other/repo/releases/101' },
    { url: `${f.release.url}?token=synthetic-secret` }, { html_url: 'https://github.com/other/repo/releases/tag/data-7' },
  ]) {
    assert.throws(() => validatePublishedRelease({ ...f.release, ...replacement }, f.catalog, f.bytes), (error: unknown) =>
      code()(error) && !(error as Error).message.includes('synthetic-secret'));
  }
});

test('rejects missing, extra, unexpected, duplicated and excessive asset inventories', () => {
  const f = fixture();
  for (const assets of [null, [], [f.release.assets[0]], [...f.release.assets, { ...f.release.assets[0], id: '204', name: 'catalog.intoto.jsonl' }],
    [f.release.assets[0], { ...f.release.assets[1], name: '../shard.sqlite.gz' }],
    [f.release.assets[0], { ...f.release.assets[1], name: 'Catalog.json' }],
    [f.release.assets[0], { ...f.release.assets[0], id: '204' }],
    [{ ...f.release.assets[0], id: 202 }, f.release.assets[1]]]) {
    assert.throws(() => validatePublishedRelease({ ...f.release, assets }, f.catalog, f.bytes), code());
  }
  assert.throws(() => validatePublishedRelease({ ...f.release, assets: Array(9).fill(f.release.assets[0]) }, f.catalog, f.bytes), code('RESOURCE_LIMIT'));
});

test('requires uploaded media types, exact bounded sizes, lowercase SHA-256 and pinned shard ID', () => {
  const f = fixture();
  for (const index of [0, 1]) {
    for (const replacement of [
      { state: 'starter' }, { content_type: 'application/octet-stream' }, { size: 0 }, { size: -1 },
      { size: 1.5 }, { size: Number.MAX_SAFE_INTEGER + 1 }, { size: f.release.assets[index]!.size + 1 },
      { digest: null }, { digest: `sha1:${'d'.repeat(40)}` }, { digest: f.release.assets[index]!.digest.toUpperCase() },
    ]) {
      const assets: unknown[] = [...f.release.assets];
      assets[index] = { ...f.release.assets[index], ...replacement };
      assert.throws(() => validatePublishedRelease({ ...f.release, assets }, f.catalog, f.bytes), code());
    }
  }
  assert.throws(() => validatePublishedRelease({ ...f.release, assets: [f.release.assets[0], { ...f.release.assets[1], id: '204' }] }, f.catalog, f.bytes), code());
});

test('binds supplied catalog object to canonical bytes before accepting API digest assertions', () => {
  const f = fixture();
  const changed = structuredClone(f.catalog);
  changed.sourceCompletedAt = '2026-12-02T12:00:01.000Z';
  assert.throws(() => validatePublishedRelease(f.release, changed, f.bytes), code());
  for (const bytes of [Buffer.from(` ${f.bytes.toString('utf8')}`), f.bytes.subarray(0, -1)]) {
    assert.throws(() => validatePublishedRelease(f.release, f.catalog, bytes), code());
  }
  assert.throws(() => validatePublishedRelease(f.release, f.catalog, Buffer.alloc(65537)), code('RESOURCE_LIMIT'));
  assert.throws(() => validatePublishedRelease(f.release, f.catalog, Buffer.alloc(0)), code('INVALID_INPUT'));
});

test('unpublished catalogs cannot be promoted by release API assertions', () => {
  const f = fixture();
  f.catalog.publication = { state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989', release: null, workflow: null, assetId: null };
  assert.throws(() => validatePublishedRelease(f.release, f.catalog, encodeCatalog(f.catalog)), code('UNSUPPORTED'));
});

test('actual mutable drafts pass candidate checks while published-release validation rejects them', () => {
  const f = fixture();
  const draft = { ...f.release, draft: true, immutable: false };
  assert.deepEqual(validateReleaseCandidate(draft, f.catalog, f.bytes), { catalogAssetId: '203', shardAssetId: '202', tag: 'data-7' });
  assert.throws(() => validatePublishedRelease(draft, f.catalog, f.bytes), code());
  assert.equal(draft.draft, true);
  assert.equal(draft.immutable, false);
  // A draft display URL is not publication authority. Only the fixed API ID/tag is consumed at this phase.
  assert.deepEqual(validateReleaseCandidate({ ...draft, html_url: 'https://github.com/rcreecy/winbin-mcp/releases/tag/untagged-fixture' },
    f.catalog, f.bytes), { catalogAssetId: '203', shardAssetId: '202', tag: 'data-7' });
});

test('candidate checks reject published, immutable, prerelease or substituted draft metadata', () => {
  const f = fixture();
  const draft = { ...f.release, draft: true, immutable: false };
  assert.throws(() => validateReleaseCandidate(f.release, f.catalog, f.bytes), code());
  for (const replacement of [{ draft: false }, { immutable: true }, { prerelease: true },
    { target_commitish: 'main' }, { assets: [f.release.assets[0]] },
    { assets: [f.release.assets[0], { ...f.release.assets[1], id: '999' }] }]) {
    assert.throws(() => validateReleaseCandidate({ ...draft, ...replacement }, f.catalog, f.bytes), code());
  }
  const changed = structuredClone(f.catalog);
  changed.sourceCompletedAt = '2026-12-02T12:00:01.000Z';
  assert.throws(() => validateReleaseCandidate(draft, changed, f.bytes), code());
});
