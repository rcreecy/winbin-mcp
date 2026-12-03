import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { WinbinError } from '../src/errors.js';
import { validatePublishedRelease, validateReleaseCandidate, validatePublicationRelease } from '../src/release-policy.js';
import { encodePublicationManifest } from '../src/publication-manifest.js';
import type { PublicationManifest } from '../src/publication-manifest.js';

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

function publicationFixture() {
  const inner = fixture();
  // Synthetic v2 release assertions only; document bodies, legal approval and signatures are not provided or claimed.
  const manifest: PublicationManifest = { schemaVersion: 2, dataset: inner.catalog,
    datasetSha256: createHash('sha256').update(inner.bytes).digest('hex'), policyVersion: 1,
    databaseLicense: 'ODC-By-1.0', scope: 'database-rights-only',
    exclusions: ['software-copyright', 'documentation-copyright', 'third-party-content-rights', 'ownership-of-individual-facts',
      'proprietary-payload-redistribution', 'raw-upstream-content-redistribution'],
    contentsTerms: 'source-specific', persistentIdentifier: null,
    documents: [
      { role: 'database-license', file: 'LICENSE-DATABASE.txt', sha256: '11a6d83734845ad09d809667aa219857a5b985b28c258a2eebf5677668a6bd3b', size: 1024 },
      { role: 'documentation-license', file: 'LICENSE-DOCUMENTATION.txt', sha256: '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411', size: 1024 },
      { role: 'notices', file: 'NOTICE.txt', sha256: '2'.repeat(64), size: 64 },
      { role: 'citation', file: 'CITATION.cff', sha256: '3'.repeat(64), size: 256 },
      { role: 'rights-review', file: 'rights-review.json', sha256: '4'.repeat(64), size: 1024 },
    ], citation: { repository: 'https://github.com/rcreecy/winbin-mcp', indexerRevision: inner.catalog.generator.revision,
      softwareVersion: '0.0.0', softwareRelease: null, dataGeneration: 7, dataReleaseId: '101', persistentIdentifier: null } };
  const bytes = encodePublicationManifest(manifest);
  const release: Release = { ...inner.release, assets: [
    { ...inner.release.assets[0]!, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` },
    inner.release.assets[1]!,
    ...manifest.documents.map((document, index) => ({ id: String(301 + index), name: document.file, state: 'uploaded',
      content_type: document.file === 'rights-review.json' ? 'application/json' : 'text/plain', size: document.size, digest: `sha256:${document.sha256}` })),
  ] };
  return { manifest, bytes, release, inner };
}

test('v2 release selects exact envelope, shard and five document IDs independently of API asset order', () => {
  const f = publicationFixture();
  const result = validatePublicationRelease(f.release, f.manifest, f.bytes);
  assert.deepEqual(result, { catalogAssetId: '203', shardAssetId: '202', tag: 'data-7',
    documentAssetIds: new Map(f.manifest.documents.map((document, index) => [document.file, String(301 + index)])) });
  assert.deepEqual(Object.keys(result).sort(), ['catalogAssetId', 'documentAssetIds', 'shardAssetId', 'tag']);
  f.release.assets.reverse();
  assert.deepEqual(validatePublicationRelease(f.release, f.manifest, f.bytes), result);
  const cff = f.release.assets.find(asset => asset.name === 'CITATION.cff')!;
  cff.content_type = 'application/octet-stream';
  assert.deepEqual(validatePublicationRelease(f.release, f.manifest, f.bytes), result);
});

test('v2 release binds outer catalog bytes rather than the unchanged inner schema-v1 dataset', () => {
  const f = publicationFixture();
  const catalogAsset = f.release.assets[0]!;
  catalogAsset.digest = `sha256:${f.manifest.datasetSha256}`;
  assert.throws(() => validatePublicationRelease(f.release, f.manifest, f.bytes), code());
  const changed = structuredClone(f.manifest);
  changed.documents[2]!.size++;
  assert.throws(() => validatePublicationRelease(f.release, changed, f.bytes), code());
  assert.throws(() => validatePublicationRelease(f.release, f.manifest, f.bytes.subarray(0, -1)), code());
  assert.throws(() => validatePublicationRelease(f.release, f.manifest, Buffer.alloc(65537)), code('RESOURCE_LIMIT'));
  assert.throws(() => validatePublicationRelease(f.release, f.manifest, Buffer.alloc(0)), code('INVALID_INPUT'));
});

test('v2 release requires immutable final publication with exact source, release URL and generation', () => {
  const f = publicationFixture();
  for (const replacement of [{ draft: true }, { prerelease: true }, { immutable: false }, { id: '999' },
    { target_commitish: 'main' }, { target_commitish: 'A'.repeat(40) }, { tag_name: 'data-8' },
    { url: 'https://api.github.com/repos/other/repo/releases/101' },
    { html_url: 'https://github.com/rcreecy/winbin-mcp/releases/tag/untagged-fixture' }]) {
    assert.throws(() => validatePublicationRelease({ ...f.release, ...replacement }, f.manifest, f.bytes), code());
  }
});

test('v2 release rejects missing documents, extra assets, duplicate names and duplicate numeric/string IDs', () => {
  const f = publicationFixture();
  for (const assets of [f.inner.release.assets, f.release.assets.slice(0, -1),
    [...f.release.assets, { ...f.release.assets[0], id: '999', name: 'catalog.intoto.jsonl' }],
    f.release.assets.map((asset, index) => index === 6 ? { ...asset, name: 'NOTICE.txt' } : asset),
    f.release.assets.map((asset, index) => index === 6 ? { ...asset, id: 301 } : asset),
    f.release.assets.map((asset, index) => index === 6 ? { ...asset, name: '../rights-review.json' } : asset)]) {
    assert.throws(() => validatePublicationRelease({ ...f.release, assets }, f.manifest, f.bytes), code());
  }
  assert.throws(() => validatePublicationRelease({ ...f.release, assets: Array(9).fill(f.release.assets[0]) }, f.manifest, f.bytes), code('RESOURCE_LIMIT'));
});

test('v2 release enforces every document asset MIME, size, digest and uploaded state', () => {
  const f = publicationFixture();
  for (let index = 2; index < 7; index++) {
    for (const replacement of [{ state: 'starter' }, { content_type: 'text/html' }, { size: 65537 },
      { size: f.release.assets[index]!.size + 1 }, { digest: `sha256:${'f'.repeat(64)}` },
      { id: Number.MAX_SAFE_INTEGER + 1 }]) {
      const assets: unknown[] = [...f.release.assets]; assets[index] = { ...f.release.assets[index], ...replacement };
      assert.throws(() => validatePublicationRelease({ ...f.release, assets }, f.manifest, f.bytes), code());
    }
  }
  const rights = f.release.assets.findIndex(asset => asset.name === 'rights-review.json');
  const assets = [...f.release.assets]; assets[rights] = { ...assets[rights]!, content_type: 'text/plain' };
  assert.throws(() => validatePublicationRelease({ ...f.release, assets }, f.manifest, f.bytes), code());
  const shard = [...f.release.assets]; shard[1] = { ...shard[1]!, id: '999' };
  assert.throws(() => validatePublicationRelease({ ...f.release, assets: shard }, f.manifest, f.bytes), code());
});
