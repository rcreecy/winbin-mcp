import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { WinbinError } from '../src/errors.js';
import { LocalIndex } from '../src/index.js';
import type { IndexObservation } from '../src/index.js';
import { openPublishedMetadata, syncPublishedMetadata } from '../src/publication-client.js';
import type { PublicationReader } from '../src/publication-client.js';
import { encodePublicationManifest, publicationReviewFields } from '../src/publication-manifest.js';
import type { PublicationManifest } from '../src/publication-manifest.js';
import { verifyPublicationManifestOffline } from '../src/provenance.js';
import type { ProvenanceExecutor, PublicationAttestationReceipt } from '../src/provenance.js';
import { trustedRootSha256 } from '../src/provenance.js';
import { GenerationStore } from '../src/sync.js';
import type { PublicationSyncSource, PublicationVerifier } from '../src/sync.js';
import type { releaseRead } from '../src/release-http.js';
import type { downloadAttestationBundle } from '../src/attestation-source.js';

const ROOTS = await readFile(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));
const BASE = '/repos/rcreecy/winbin-mcp';
const REVISION = 'a'.repeat(40);
const VERSION = 'gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0\n';
const IDENTITY = 'https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main';
const BUNDLE_URL = 'https://tmaproduction.blob.core.windows.net/attestations/1480954989/2026/12/03/123.json.sn?sp=r&sr=b&spr=https&sig=synthetic';
const RAW_BUNDLE = Buffer.from([2, 4, 123, 125]); // Raw Snappy literal containing {}. Not a real signature bundle.
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;

interface Asset { id: number; name: string; state: string; content_type: string; size: number; digest: string }
interface Release { id: number; url: string; html_url: string; tag_name: string; target_commitish: string;
  draft: boolean; prerelease: boolean; immutable: boolean; assets: Asset[] }
interface Fixture {
  manifest: PublicationManifest;
  manifestBytes: Buffer;
  documents: Map<string, Buffer>;
  shardBytes: Buffer;
  sqliteBytes: Buffer;
  release: Release;
  snapshotId: string;
}
async function temporary(t: TestContext): Promise<string> {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-publication-test-')));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), parent); assert.ok(basename(root).startsWith('winbin-publication-test-'));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}
function compress(bytes: Buffer): Buffer {
  const result = gzipSync(bytes, { level: 9 }); result.writeUInt32LE(0, 4); result[9] = 255; return result;
}
function refresh(f: Fixture): void {
  f.manifest.datasetSha256 = digest(encodeCatalog(f.manifest.dataset));
  for (const document of f.manifest.documents) {
    const bytes = f.documents.get(document.file)!; document.sha256 = digest(bytes); document.size = bytes.length;
  }
  f.manifestBytes = encodePublicationManifest(f.manifest);
  f.release.assets = [
    { id: 203, name: 'catalog.json', state: 'uploaded', content_type: 'application/json', size: f.manifestBytes.length, digest: `sha256:${digest(f.manifestBytes)}` },
    { id: 202, name: f.manifest.dataset.shards[0].file, state: 'uploaded', content_type: 'application/gzip',
      size: f.shardBytes.length, digest: `sha256:${digest(f.shardBytes)}` },
    ...f.manifest.documents.map((document, index) => ({ id: 301 + index, name: document.file, state: 'uploaded',
      content_type: document.file === 'rights-review.json' ? 'application/json' : 'text/plain', size: document.size, digest: `sha256:${document.sha256}` })),
  ];
}
async function fixture(root: string): Promise<Fixture> {
  await mkdir(root, { recursive: true });
  const observation: IndexObservation = { sourceId: 'https://www.microsoft.com/synthetic-policy-fixture', recordId: 'compatctrl.dll',
    packageSha256: '1'.repeat(64), updateId: 'synthetic-update', kb: 'synthetic-kb', filename: 'compatctrl.dll',
    content: { sha256: 'b'.repeat(64), machine: 34404, timestamp: 1, sizeOfImage: 4096, format: 'PE32+' }, classification: 'observed' };
  const database = join(root, 'synthetic.sqlite');
  const index = new LocalIndex(database);
  let snapshotId: string;
  try { snapshotId = index.ingest(observation).snapshotId; } finally { index.close(); }
  const sqliteBytes = await readFile(database);
  const shardBytes = compress(sqliteBytes);
  const dataset: Catalog = { schemaVersion: 1, generation: 1, minimumClientVersion: '0.0.0', sourceCompletedAt: '2026-12-02T12:00:00.000Z',
    generator: { revision: REVISION, sourceRevision: 'c'.repeat(40), nodeVersion: process.version,
      sqliteVersion: process.versions.sqlite!, zlibVersion: process.versions.zlib! },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId, compression: 'gzip', file: `${digest(shardBytes)}.sqlite.gz`,
      compressed: { sha256: digest(shardBytes), size: shardBytes.length }, uncompressed: { sha256: digest(sqliteBytes), size: sqliteBytes.length } }],
    publication: { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: '101', tag: 'data-1', immutable: true }, workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: REVISION }, assetId: '202' } };
  const documents = new Map<string, Buffer>();
  for (const [name, path] of [['LICENSE-DATABASE.txt', '../../LICENSES/ODC-By-1.0.txt'],
    ['LICENSE-DOCUMENTATION.txt', '../../LICENSES/CC-BY-4.0.txt'], ['NOTICE.txt', '../../NOTICE'], ['CITATION.cff', '../../CITATION.cff']]) {
    documents.set(name!, await readFile(new URL(path!, import.meta.url)));
  }
  // All approval assertions, IDs and verifier responses below are synthetic policy fixtures.
  // They prove neither legal rights, genuine Sigstore cryptography nor an actual published release.
  const review = { policyVersion: 1, indexerRevision: REVISION, shardSha256: digest(sqliteBytes),
    ownership: { decision: 'approved', reviewer: 'Synthetic test operator', evidenceReference: 'synthetic-policy-fixture',
      reviewedAt: '2000-01-01T00:00:00.000Z', validUntil: '2099-12-31T23:59:59.999Z' },
    fields: publicationReviewFields.map(field => ({ field, decision: 'approved', sourceId: observation.sourceId,
      recordId: 'compatctrl.dll', method: 'observed', termsUrl: 'https://www.microsoft.com/synthetic-test-terms',
      termsSha256: 'f'.repeat(64), rightsHolder: 'Synthetic fixture holder', contentsTerms: 'Synthetic fixture assessment',
      noticesSha256: digest(documents.get('NOTICE.txt')!) })) };
  documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n'));
  const manifest: PublicationManifest = { schemaVersion: 2, dataset, datasetSha256: digest(encodeCatalog(dataset)), policyVersion: 1,
    databaseLicense: 'ODC-By-1.0', scope: 'database-rights-only', exclusions: ['software-copyright', 'documentation-copyright',
      'third-party-content-rights', 'ownership-of-individual-facts', 'proprietary-payload-redistribution', 'raw-upstream-content-redistribution'],
    contentsTerms: 'source-specific', persistentIdentifier: null,
    documents: [
      { role: 'database-license', file: 'LICENSE-DATABASE.txt', sha256: digest(documents.get('LICENSE-DATABASE.txt')!), size: documents.get('LICENSE-DATABASE.txt')!.length },
      { role: 'documentation-license', file: 'LICENSE-DOCUMENTATION.txt', sha256: digest(documents.get('LICENSE-DOCUMENTATION.txt')!), size: documents.get('LICENSE-DOCUMENTATION.txt')!.length },
      { role: 'notices', file: 'NOTICE.txt', sha256: digest(documents.get('NOTICE.txt')!), size: documents.get('NOTICE.txt')!.length },
      { role: 'citation', file: 'CITATION.cff', sha256: digest(documents.get('CITATION.cff')!), size: documents.get('CITATION.cff')!.length },
      { role: 'rights-review', file: 'rights-review.json', sha256: digest(documents.get('rights-review.json')!), size: documents.get('rights-review.json')!.length },
    ], citation: { repository: 'https://github.com/rcreecy/winbin-mcp', indexerRevision: REVISION,
      softwareVersion: '0.0.0', softwareRelease: null, dataGeneration: 1, dataReleaseId: '101', persistentIdentifier: null } };
  const f: Fixture = { manifest, manifestBytes: Buffer.alloc(0), documents, shardBytes, sqliteBytes, snapshotId,
    release: { id: 101, url: 'https://api.github.com/repos/rcreecy/winbin-mcp/releases/101', html_url: 'https://github.com/rcreecy/winbin-mcp/releases/tag/data-1',
      tag_name: 'data-1', target_commitish: REVISION, draft: false, prerelease: false, immutable: true, assets: [] } };
  refresh(f); return f;
}
function output(f: Fixture, innerDigest = false) {
  return [{ attestation: {}, verificationResult: { signature: { certificate: {
    sourceRepositoryIdentifier: '1480954989', sourceRepositoryURI: 'https://github.com/rcreecy/winbin-mcp',
    subjectAlternativeName: IDENTITY, issuer: 'https://token.actions.githubusercontent.com', sourceRepositoryRef: 'refs/heads/main',
    sourceRepositoryDigest: REVISION, buildSignerURI: IDENTITY, buildSignerDigest: REVISION, runnerEnvironment: 'github-hosted',
  } }, statement: { _type: 'https://in-toto.io/Statement/v1', predicateType: 'https://slsa.dev/provenance/v1',
    subject: [{ name: 'catalog.json', digest: { sha256: innerDigest ? f.manifest.datasetSha256 : digest(f.manifestBytes) } }] } } }];
}
function mocked(f: Fixture, options: { invalidSignature?: boolean; innerDigest?: boolean; tagSha?: string } = {}) {
  const events: string[] = [];
  let signatureReturned = false;
  const execute: ProvenanceExecutor = async (_command, args) => {
    if (args[0] === '--version') return { stdout: Buffer.from(VERSION) };
    events.push('verify');
    assert.deepEqual(await readFile(args[2]!), f.manifestBytes);
    const result = output(f, options.innerDigest);
    if (options.invalidSignature) result[0]!.verificationResult.signature.certificate.sourceRepositoryIdentifier = '1';
    signatureReturned = true;
    return { stdout: Buffer.from(JSON.stringify(result)) };
  };
  const read: typeof releaseRead = async (path, maxBytes) => {
    events.push(path);
    let bytes: Buffer;
    if (path === BASE) bytes = Buffer.from(JSON.stringify({ id: 1480954989, full_name: 'rcreecy/winbin-mcp', private: false,
      visibility: 'public', archived: false, disabled: false, default_branch: 'main' }));
    else if (path === `${BASE}/releases/tags/data-1` || path === `${BASE}/releases/101`) bytes = Buffer.from(JSON.stringify(f.release));
    else if (path === `${BASE}/git/ref/tags/data-1`) bytes = Buffer.from(JSON.stringify({ ref: 'refs/tags/data-1', object: { type: 'commit', sha: options.tagSha ?? REVISION } }));
    else if (path === `${BASE}/attestations/sha256:${digest(f.manifestBytes)}?per_page=4`) bytes = Buffer.from(JSON.stringify({
      attestations: [{ repository_id: 1480954989, bundle_url: BUNDLE_URL }] }));
    else if (path === `${BASE}/releases/assets/203`) bytes = f.manifestBytes;
    else if (path === `${BASE}/releases/assets/202`) {
      assert.equal(signatureReturned, true, 'No shard fetch before verifier returns.');
      bytes = f.shardBytes;
    } else {
      const descriptor = f.release.assets.find(asset => `${BASE}/releases/assets/${asset.id}` === path);
      assert.ok(descriptor && f.documents.has(descriptor.name), 'No arbitrary mocked asset routes.');
      assert.equal(signatureReturned, true, 'No legal/document fetch before verifier returns.');
      bytes = f.documents.get(descriptor.name)!;
    }
    assert.ok(bytes.length <= maxBytes, 'Mocked wire honors requested byte cap.');
    return { status: 200, bytes: Buffer.from(bytes), etag: null };
  };
  const bundle: typeof downloadAttestationBundle = async value => {
    assert.equal(value, BUNDLE_URL); events.push('bundle'); return Buffer.from(RAW_BUNDLE);
  };
  return { seam: { read, bundle, execute }, events,
    documentReads: () => events.filter(event => /\/assets\/30[1-5]$/.test(event)).length,
    shardReads: () => events.filter(event => event === `${BASE}/releases/assets/202`).length };
}

function storedSource(f: Fixture): { source: PublicationSyncSource; verifier: PublicationVerifier } {
  return {
    source: {
      fetchPublication: async () => ({ notModified: false, manifestBytes: f.manifestBytes,
        bundleBytes: Buffer.from('synthetic bundle'), documents: f.documents, etag: `"v2-${f.manifest.dataset.generation}"` }),
      fetchShard: async () => f.shardBytes,
    },
    // Synthetic receipt tests storage policy, not genuine signature verification or publication authority.
    verifier: async bytes => ({ schemaVersion: 2, profile: 'experimental-publication-envelope-v2',
      manifestSha256: digest(bytes), datasetSha256: f.manifest.datasetSha256, sourceRevision: REVISION,
      trustedRootSha256, verifiedAttestations: 1, checkedAt: '2026-12-03T12:00:00.000Z', productionSyncAuthorized: false }),
  };
}
function generation(f: Fixture, number: number): Fixture {
  const result = { ...f, manifest: structuredClone(f.manifest), documents: new Map([...f.documents].map(([file, bytes]) => [file, Buffer.from(bytes)])),
    release: structuredClone(f.release) };
  result.manifest.dataset.generation = number;
  const publication = result.manifest.dataset.publication;
  assert.equal(publication.state, 'published');
  if (publication.state !== 'published') throw new Error('Expected synthetic published identity');
  publication.release = { id: String(100 + number), tag: `data-${number}`, immutable: true };
  result.manifest.citation.dataGeneration = number;
  result.manifest.citation.dataReleaseId = String(100 + number);
  result.documents.set('NOTICE.txt', Buffer.from(`Synthetic generation ${number} notice.\n`));
  const review = JSON.parse(result.documents.get('rights-review.json')!.toString());
  for (const field of review.fields) field.noticesSha256 = digest(result.documents.get('NOTICE.txt')!);
  result.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n'));
  refresh(result); return result;
}

test('native bridge authenticates once, persists exact context and supports an offline reopened query', async t => {
  const root = await temporary(t); const f = await fixture(root); const native = mocked(f); const path = join(root, 'store');
  const store = await GenerationStore.open(path); await store.configurePolicy({ mode: 'full' });
  const result = await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, native.seam);
  assert.equal(result.updated, true); assert.equal(result.generation, 1); assert.deepEqual(result.missingShards, []);
  assert.equal(native.events.filter(event => event === 'verify').length, 1);
  assert.equal(native.documentReads(), 5); assert.equal(native.shardReads(), 1);
  await store.configurePolicy({ mode: 'offline' });
  const reopened = await GenerationStore.open(path); const reader = await reopened.openGeneration();
  try {
    assert.equal(reader.search().snapshotId, f.snapshotId);
    const context = reader.publicationContext()!;
    assert.equal(context.receipt.manifestSha256, digest(f.manifestBytes));
    assert.equal(context.receipt.productionSyncAuthorized, false);
    for (const [file, bytes] of f.documents) assert.deepEqual(context.documents.get(file), bytes);
  } finally { await reader.close(); }
  await assert.rejects(filesystem.access(join(root, 'native', 'sessions')), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
});

test('native bridge honors lazy interval, explicit prefetch, pin and offline policy', async t => {
  const root = await temporary(t); const f = await fixture(root); const native = mocked(f);
  const store = await GenerationStore.open(join(root, 'store'));
  const first = await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, native.seam);
  assert.equal(first.missingShards.length, 1); assert.equal(native.shardReads(), 0);
  const calls = native.events.length;
  const skipped = await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, native.seam);
  assert.equal(skipped.skipped, true); assert.equal(native.events.length, calls);
  const filled = await syncPublishedMetadata(store, ROOTS, join(root, 'native'), { force: true, prefetchShards: ['windows-11-24h2-x64'] }, native.seam);
  assert.deepEqual(filled.missingShards, []); assert.equal(native.shardReads(), 1);
  const second = storedSource(generation(f, 2));
  await store.syncPublication(second.source, second.verifier, { force: true });
  await store.configurePolicy({ mode: 'pinned', pinnedGeneration: 2 });
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), { force: true }, native.seam), code('UNSUPPORTED'));
  assert.equal(native.shardReads(), 1); assert.equal((await store.status()).currentGeneration, 2);
  await store.configurePolicy({ mode: 'offline' }); const finalCalls = native.events.length;
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), { force: true }, native.seam), code('OFFLINE'));
  assert.equal(native.events.length, finalCalls);
});

test('native bridge rejects bad API/tag/signature authority before any persistent activation or shard access', async t => {
  const root = await temporary(t); const f = await fixture(root);
  for (const [number, options] of [{ invalidSignature: true }, { innerDigest: true }, { tagSha: '0'.repeat(40) }].entries()) {
    const native = mocked(f, options); const store = await GenerationStore.open(join(root, `store-${number}`));
    await store.configurePolicy({ mode: 'full' });
    await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, `native-${number}`), {}, native.seam), code('INTEGRITY_FAILURE'));
    const status = await store.status(); assert.equal(status.currentGeneration, null); assert.equal(status.stale, true);
    assert.equal(native.shardReads(), 0); assert.equal(native.documentReads(), 0);
  }
  f.release.immutable = false; const native = mocked(f); const store = await GenerationStore.open(join(root, 'mutable'));
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'mutable-native'), {}, native.seam), code('INTEGRITY_FAILURE'));
  assert.equal(native.events.includes('verify'), false); assert.equal(native.shardReads(), 0);
});

test('native bridge cannot replace an existing generation with a different signed envelope', async t => {
  const root = await temporary(t); const f = await fixture(root); const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' }); const first = mocked(f);
  await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, first.seam);
  const reader = await store.openGeneration(); const changed = mocked(generation(f, 1));
  try {
    await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), { force: true }, changed.seam), code('INTEGRITY_FAILURE'));
    assert.equal(changed.shardReads(), 0); assert.equal((await store.status()).stale, true);
    assert.equal(reader.search().snapshotId, f.snapshotId);
    assert.equal(reader.publicationContext()!.receipt.manifestSha256, digest(f.manifestBytes));
    const reopened = await store.openGeneration();
    try { assert.equal(reopened.publicationContext()!.receipt.manifestSha256, digest(f.manifestBytes)); } finally { await reopened.close(); }
  } finally { await reader.close(); }
});

test('native bridge rejects corrupt shard bytes and unresolved rights without activation', async t => {
  const root = await temporary(t); const f = await fixture(root); const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' }); f.shardBytes[0] = 0; const corrupt = mocked(f);
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, corrupt.seam), code('INTEGRITY_FAILURE'));
  assert.equal((await store.status()).currentGeneration, null); assert.deepEqual(await readdir(join(root, 'store', 'shards')), []);
  const review = JSON.parse(f.documents.get('rights-review.json')!.toString()); review.ownership.decision = 'unresolved';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review))); refresh(f); const unresolved = mocked(f);
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, unresolved.seam), code('INTEGRITY_FAILURE'));
  assert.equal(unresolved.shardReads(), 0); assert.equal((await store.status()).currentGeneration, null);
});

test('native bridge shares reader admission, releases failed operations and cannot override the policy clock', async t => {
  const root = await temporary(t); const f = await fixture(root); const store = await GenerationStore.open(join(root, 'store'));
  const first = await openPublishedMetadata(ROOTS, join(root, 'reader-1'), mocked(f).seam);
  const second = await openPublishedMetadata(ROOTS, join(root, 'reader-2'), mocked(f).seam);
  const native = mocked(f);
  try {
    await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, native.seam), code('RESOURCE_LIMIT'));
    assert.equal(native.events.length, 0);
  } finally { await first.close(); await second.close(); }
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), { now: '2000-01-01T00:00:00.000Z' } as never, native.seam), code('INVALID_INPUT'));
  await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), { prefetchShards: Array(17).fill('windows-11-24h2-x64') }, native.seam), code('INVALID_INPUT'));
  assert.equal(native.events.length, 0);
  const wrongRoots = Buffer.from(ROOTS); wrongRoots[0] = wrongRoots[0]! ^ 1;
  await assert.rejects(syncPublishedMetadata(store, wrongRoots, join(root, 'native'), {}, native.seam), code('INTEGRITY_FAILURE'));
  for (let index = 0; index < 3; index++) {
    await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, mocked(f, { invalidSignature: true }).seam), code('INTEGRITY_FAILURE'));
  }
  assert.equal((await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, native.seam)).generation, 1);
});

test('v2 store persists exact context, reopens offline and returns defensive generation-bound copies', async t => {
  const root = await temporary(t); const f = await fixture(root); const source = storedSource(f);
  const path = join(root, 'store'); const store = await GenerationStore.open(path);
  await store.configurePolicy({ mode: 'full' });
  await store.syncPublication(source.source, source.verifier);
  await store.configurePolicy({ mode: 'offline' });
  const reopened = await GenerationStore.open(path);
  const reader = await reopened.openGeneration();
  try {
    assert.equal(reader.search().snapshotId, f.snapshotId);
    const context = reader.publicationContext()!;
    assert.equal(context.manifest.schemaVersion, 2);
    assert.equal(context.receipt.manifestSha256, digest(f.manifestBytes));
    assert.equal(context.reviewEvidence, 'authenticated-publisher-assertion');
    assert.deepEqual(context.documents.get('CITATION.cff'), f.documents.get('CITATION.cff'));
    context.documents.get('CITATION.cff')!.fill(0); context.manifest.databaseLicense = 'bad' as never;
    assert.deepEqual(reader.publicationContext()!.documents.get('CITATION.cff'), f.documents.get('CITATION.cff'));
    assert.equal(reader.publicationContext()!.manifest.databaseLicense, 'ODC-By-1.0');
    await assert.rejects(reopened.syncPublication({ ...source.source, fetchPublication: async () => { throw new Error('No network'); } }, source.verifier), code('OFFLINE'));
  } finally { await reader.close(); }
  assert.throws(() => reader.publicationContext(), code('UNSUPPORTED'));
});

test('v2 readers retain their contexts across activation, rollback and lease-aware GC', async t => {
  const root = await temporary(t); const base = await fixture(root); const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });
  const first = storedSource(base); await store.syncPublication(first.source, first.verifier);
  const reader = await store.openGeneration();
  try {
    for (const number of [2, 3, 4]) { const next = storedSource(generation(base, number)); await store.syncPublication(next.source, next.verifier); }
    assert.equal(reader.publicationContext()!.manifest.dataset.generation, 1);
    assert.equal(reader.search().snapshotId, base.snapshotId);
    assert.deepEqual((await store.gc()).removedGenerations, [2]);
    await store.rollback(1);
    const rolled = await store.openGeneration();
    try { assert.deepEqual(rolled.publicationContext(), reader.publicationContext()); } finally { await rolled.close(); }
    const status = await store.status(); assert.equal(status.currentGeneration, 1); assert.equal(status.lastKnownGoodGeneration, 4);
  } finally { await reader.close(); }
});

test('v2 invalid receipt, unresolved review and wrong indexed source preserve the previous generation', async t => {
  const root = await temporary(t); const base = await fixture(root); const store = await GenerationStore.open(join(root, 'store'));
  await store.configurePolicy({ mode: 'full' });
  const initial = storedSource(base); await store.syncPublication(initial.source, initial.verifier);
  const next = generation(base, 2); const normal = storedSource(next);
  for (const receiptChange of [
    (receipt: PublicationAttestationReceipt) => ({ ...receipt, manifestSha256: next.manifest.datasetSha256 }),
    (receipt: PublicationAttestationReceipt) => ({ ...receipt, trustedRootSha256: '0'.repeat(64) }),
    (receipt: PublicationAttestationReceipt) => ({ ...receipt, productionSyncAuthorized: true as false }),
  ]) {
    await assert.rejects(store.syncPublication(normal.source, async (...args) => receiptChange(await normal.verifier(...args))), code('INTEGRITY_FAILURE'));
  }
  const review = JSON.parse(next.documents.get('rights-review.json')!.toString());
  review.ownership.decision = 'unresolved'; next.documents.set('rights-review.json', Buffer.from(JSON.stringify(review))); refresh(next);
  await assert.rejects(store.syncPublication(normal.source, normal.verifier), code('INTEGRITY_FAILURE'));
  review.ownership.decision = 'approved'; for (const field of review.fields) field.sourceId = 'https://www.microsoft.com/wrong-source';
  next.documents.set('rights-review.json', Buffer.from(JSON.stringify(review))); refresh(next);
  await assert.rejects(store.syncPublication(normal.source, normal.verifier), code('INTEGRITY_FAILURE'));
  assert.equal((await store.status()).currentGeneration, 1); assert.equal((await store.status()).stale, true);
  const reader = await store.openGeneration(); try { assert.equal(reader.publicationContext()!.manifest.dataset.generation, 1); } finally { await reader.close(); }
});

test('v2 stored context tampering fails closed while an already-open reader stays coherent', async t => {
  const root = await temporary(t); const f = await fixture(root); const source = storedSource(f); const path = join(root, 'store');
  const store = await GenerationStore.open(path); await store.syncPublication(source.source, source.verifier);
  const reader = await store.openGeneration();
  const recordPath = join(path, 'generations', 'gen-1.json'); const original = await readFile(recordPath);
  try {
    const record = JSON.parse(original.toString()); record.documents[2].base64 = Buffer.from('tampered notice').toString('base64');
    await filesystem.writeFile(recordPath, JSON.stringify(record) + '\n');
    await assert.rejects(store.openGeneration(), code('INTEGRITY_FAILURE'));
    assert.deepEqual(reader.publicationContext()!.documents.get('NOTICE.txt'), f.documents.get('NOTICE.txt'));
  } finally { await filesystem.writeFile(recordPath, original); await reader.close(); }
});

test('v2 lazy completion validates review linkage and pinned/legacy policies cannot silently replace context', async t => {
  const root = await temporary(t); const f = await fixture(root); const source = storedSource(f); const store = await GenerationStore.open(join(root, 'store'));
  await store.syncPublication(source.source, source.verifier);
  const incomplete = await store.openGeneration();
  try { assert.equal(incomplete.incomplete, true); assert.equal(incomplete.publicationContext()!.manifest.dataset.generation, 1); } finally { await incomplete.close(); }
  await store.ensureShard(f.manifest.dataset.shards[0].id, { fetchCatalog: async () => { throw new Error('Not used'); }, fetchShard: source.source.fetchShard });
  await store.configurePolicy({ mode: 'pinned', pinnedGeneration: 1 });
  const next = storedSource(generation(f, 2));
  await assert.rejects(store.syncPublication(next.source, next.verifier), code('UNSUPPORTED'));
  let legacyCalls = 0;
  await assert.rejects(store.sync({ fetchCatalog: async () => { legacyCalls++; throw new Error('Must not fetch'); },
    fetchShard: source.source.fetchShard }, async () => { throw new Error('Must not verify'); }), code('INTEGRITY_FAILURE'));
  assert.equal(legacyCalls, 0); assert.equal((await store.status()).currentGeneration, 1);
});

test('v1 records stay byte-identical through v2 activation and explicit rollback', async t => {
  const root = await temporary(t); const f = await fixture(root); const path = join(root, 'store');
  const store = await GenerationStore.open(path); const catalogBytes = encodeCatalog(f.manifest.dataset);
  const receipt = { schemaVersion: 1, profile: 'experimental-developer-offline', verifier: { name: 'GitHub CLI', version: '2.101.0' },
    catalogSha256: digest(catalogBytes), trustedRootSha256, sourceRevision: REVISION, verifiedAttestations: 1,
    checkedAt: '2026-12-03T12:00:00.000Z', checks: { softwareRootPin: 'matched', sigstoreBundle: 'verified-by-gh',
      catalogDigest: 'matched', publisherCertificate: 'matched', sourceAndSignerRevisions: 'matched' },
    productionSyncAuthorized: false, limitations: ['Synthetic v1 migration fixture.'] } as const;
  await store.sync({ fetchCatalog: async () => ({ notModified: false, catalogBytes, bundleBytes: Buffer.from('{}'), etag: '"legacy-etag"' }),
    fetchShard: async () => f.shardBytes }, async () => ({ ...receipt, limitations: [...receipt.limitations] }));
  const original = await readFile(join(path, 'generations', 'gen-1.json'));
  const legacy = await store.openGeneration();
  try {
    assert.equal(legacy.publicationContext(), null);
    const next = storedSource(generation(f, 2)); let etag: string | null | undefined;
    await store.syncPublication({ ...next.source, fetchPublication: async input => { etag = input; return next.source.fetchPublication(input); } }, next.verifier);
    assert.equal(etag, null, 'Profile transition cannot reuse a v1 conditional response or skip interval.');
    assert.deepEqual(await readFile(join(path, 'generations', 'gen-1.json')), original);
    assert.equal(legacy.publicationContext(), null);
    await store.rollback(1);
    const rolled = await store.openGeneration(); try { assert.equal(rolled.publicationContext(), null); } finally { await rolled.close(); }
    assert.deepEqual(await readFile(join(path, 'generations', 'gen-1.json')), original);
  } finally { await legacy.close(); }
});

test('interruption of v2 state activation preserves old data/context and permits verified retry', async t => {
  const root = await temporary(t); const f = await fixture(root); const path = join(root, 'store');
  const store = await GenerationStore.open(path); await store.configurePolicy({ mode: 'full' });
  const first = storedSource(f); await store.syncPublication(first.source, first.verifier);
  const reader = await store.openGeneration(); const next = storedSource(generation(f, 2));
  let interrupted = false; const rename = filesystem.rename;
  const mock = t.mock.method(filesystem, 'rename', async (from: Parameters<typeof rename>[0], to: Parameters<typeof rename>[1]) => {
    if (!interrupted && to === join(path, 'state.json')) {
      const state = JSON.parse((await readFile(from)).toString());
      if (state.currentGeneration === 2) { interrupted = true; throw Object.assign(new Error('Synthetic interruption'), { code: 'EIO' }); }
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(store.syncPublication(next.source, next.verifier), code('INTERNAL'));
    assert.equal(interrupted, true); assert.equal((await store.status()).currentGeneration, 1);
    assert.equal((await store.status()).stale, true);
    assert.equal(reader.publicationContext()!.manifest.dataset.generation, 1);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); await reader.close(); }
  const reopened = await GenerationStore.open(path);
  await reopened.syncPublication(next.source, next.verifier);
  const current = await reopened.openGeneration();
  try { assert.equal(current.publicationContext()!.manifest.dataset.generation, 2); } finally { await current.close(); }
  assert.equal((await reopened.status()).lastKnownGoodGeneration, 1);
});

test('v2 conditional reuse retains authenticated context and refuses a changed envelope for the same generation', async t => {
  const root = await temporary(t); const f = await fixture(root); const source = storedSource(f);
  const store = await GenerationStore.open(join(root, 'store')); await store.syncPublication(source.source, source.verifier);
  const reused = await store.syncPublication({ ...source.source, fetchPublication: async etag => {
    assert.equal(etag, '"v2-1"'); return { notModified: true };
  } }, async () => { throw new Error('Cached exact context needs no new signature'); }, { force: true });
  assert.equal(reused.notModified, true);
  const changed = storedSource(generation(f, 1));
  await assert.rejects(store.syncPublication(changed.source, changed.verifier, { force: true }), code('INTEGRITY_FAILURE'));
  const reader = await store.openGeneration();
  try { assert.equal(reader.publicationContext()!.receipt.manifestSha256, digest(f.manifestBytes)); } finally { await reader.close(); }
});
async function scratchEmpty(path: string): Promise<void> {
  // Stable empty scaffold directories may remain; failed/closed sessions must retain no files or links.
  try {
    const entries = await readdir(path, { recursive: true, withFileTypes: true });
    assert.ok(entries.every(entry => entry.isDirectory() && !entry.isSymbolicLink()), 'No session or verifier files remain.');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

test('synthetic v2 client exposes a bound read-only query/context and defensive document copies', { timeout: 10000 }, async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture')), mock = mocked(f), scratch = join(root, 'client');
  const reader = await openPublishedMetadata(ROOTS, scratch, mock.seam);
  try {
    const result = reader.resolve({ filename: 'compatctrl.dll' });
    assert.equal(result.snapshotId, f.snapshotId);
    assert.equal(result.candidate.id, `sha256:${'b'.repeat(64)}`);
    assert.equal(reader.search({ filename: 'compatctrl.dll' }).candidates.length, 1);
    assert.equal(reader.coverage().denominator, null);
    assert.equal('ingest' in reader, false);
    const context = reader.context();
    assert.equal(context.receipt.schemaVersion, 2);
    assert.equal(context.receipt.profile, 'experimental-publication-envelope-v2');
    assert.equal(context.receipt.manifestSha256, digest(f.manifestBytes));
    assert.deepEqual(context.manifest, f.manifest);
    context.manifest.citation.dataGeneration = 999;
    assert.equal(reader.context().manifest.citation.dataGeneration, 1);
    const copy = reader.document('NOTICE.txt'); copy.fill(0);
    assert.deepEqual(reader.document('NOTICE.txt'), f.documents.get('NOTICE.txt'));
    for (const name of ['../NOTICE.txt', 'C:\\private', 'unknown.txt', 'catalog.json']) {
      assert.throws(() => reader.document(name), (error: unknown) => error instanceof WinbinError);
    }
    assert.equal(mock.documentReads(), 5); assert.equal(mock.shardReads(), 1);
  } finally { await reader.close(); }
  await reader.close();
  assert.throws(() => reader.search(), code('UNSUPPORTED'));
  await scratchEmpty(scratch);
});

test('root pin mismatch fails before any native source or verifier call', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture')), mock = mocked(f);
  const bad = Buffer.from(ROOTS); bad[0] = bad[0]! ^ 1;
  await assert.rejects(openPublishedMetadata(bad, join(root, 'client'), mock.seam), code('INTEGRITY_FAILURE'));
  assert.deepEqual(mock.events, []);
});

test('bad publisher identity and an inner-only signed digest fail before legal assets or shard access', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  for (const policy of [{ invalidSignature: true }, { innerDigest: true }]) {
    const mock = mocked(f, policy), scratch = join(root, 'client');
    await assert.rejects(openPublishedMetadata(ROOTS, scratch, mock.seam), code('INTEGRITY_FAILURE'));
    assert.equal(mock.documentReads(), 0); assert.equal(mock.shardReads(), 0);
    await scratchEmpty(scratch);
  }
});

test('mutable release or wrong tag commit cannot lead to shard access', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  f.release.immutable = false;
  const mutable = mocked(f);
  await assert.rejects(openPublishedMetadata(ROOTS, join(root, 'mutable'), mutable.seam), code('INTEGRITY_FAILURE'));
  assert.equal(mutable.shardReads(), 0);
  f.release.immutable = true;
  const wrongTag = mocked(f, { tagSha: 'f'.repeat(40) });
  await assert.rejects(openPublishedMetadata(ROOTS, join(root, 'tag'), wrongTag.seam), code('INTEGRITY_FAILURE'));
  assert.equal(wrongTag.shardReads(), 0);
});

test('signed but unapproved rights assertions are rejected before gzip download', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  const review = JSON.parse(f.documents.get('rights-review.json')!.toString('utf8')) as Record<string, unknown>;
  review.ownership = { ...review.ownership as object, decision: 'pending' };
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n')); refresh(f);
  const mock = mocked(f), scratch = join(root, 'client');
  await assert.rejects(openPublishedMetadata(ROOTS, scratch, mock.seam), code('INTEGRITY_FAILURE'));
  assert.equal(mock.events.includes('verify'), true); assert.equal(mock.shardReads(), 0);
  await scratchEmpty(scratch);
});

test('reviewed source identities must match the indexed observation before a reader is returned', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  const review = JSON.parse(f.documents.get('rights-review.json')!.toString('utf8')) as { fields: Array<{ sourceId: string }> };
  review.fields[0]!.sourceId = 'https://www.microsoft.com/different-reviewed-source';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n')); refresh(f);
  const mock = mocked(f), scratch = join(root, 'client');
  let escaped: PublicationReader | undefined;
  try {
    await assert.rejects(async () => { escaped = await openPublishedMetadata(ROOTS, scratch, mock.seam); }, code('INTEGRITY_FAILURE'));
  } finally { await escaped?.close(); }
  assert.equal(mock.shardReads(), 1);
  await scratchEmpty(scratch);
});

test('corrupt gzip and digest-consistent unsupported SQLite fail without retaining client files', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  const original = Buffer.from(f.shardBytes);
  f.shardBytes[0] = f.shardBytes[0]! ^ 1;
  const corrupt = mocked(f), firstScratch = join(root, 'corrupt');
  await assert.rejects(openPublishedMetadata(ROOTS, firstScratch, corrupt.seam), code('INTEGRITY_FAILURE'));
  assert.equal(corrupt.shardReads(), 1); await scratchEmpty(firstScratch);
  f.shardBytes = original;
  const database = join(root, 'fixture', 'unsupported.sqlite');
  const sqlite = new DatabaseSync(database); sqlite.exec('CREATE TABLE unsupported (value TEXT)'); sqlite.close();
  f.sqliteBytes = await readFile(database); f.shardBytes = compress(f.sqliteBytes);
  const shard = f.manifest.dataset.shards[0];
  shard.file = `${digest(f.shardBytes)}.sqlite.gz`;
  shard.compressed = { sha256: digest(f.shardBytes), size: f.shardBytes.length };
  shard.uncompressed = { sha256: digest(f.sqliteBytes), size: f.sqliteBytes.length };
  const review = JSON.parse(f.documents.get('rights-review.json')!.toString('utf8')) as Record<string, unknown>;
  review.shardSha256 = shard.uncompressed.sha256;
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n')); refresh(f);
  const incompatible = mocked(f), secondScratch = join(root, 'incompatible');
  await assert.rejects(openPublishedMetadata(ROOTS, secondScratch, incompatible.seam), (error: unknown) =>
    error instanceof WinbinError && ['INCOMPATIBLE_SCHEMA', 'INTEGRITY_FAILURE'].includes(error.code));
  assert.equal(incompatible.shardReads(), 1); await scratchEmpty(secondScratch);
});

test('two live sessions are bounded; failed opens release admission and close permits retry', { timeout: 10000 }, async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  for (let attempt = 0; attempt < 3; attempt++) {
    const rejected = mocked(f, { invalidSignature: true });
    await assert.rejects(openPublishedMetadata(ROOTS, join(root, 'failed'), rejected.seam), code('INTEGRITY_FAILURE'));
  }
  const sessions: PublicationReader[] = [];
  try {
    sessions.push(await openPublishedMetadata(ROOTS, join(root, 'one'), mocked(f).seam));
    sessions.push(await openPublishedMetadata(ROOTS, join(root, 'two'), mocked(f).seam));
    const denied = mocked(f);
    await assert.rejects(openPublishedMetadata(ROOTS, join(root, 'third'), denied.seam), code('RESOURCE_LIMIT'));
    assert.deepEqual(denied.events, []);
    await sessions.shift()!.close();
    sessions.push(await openPublishedMetadata(ROOTS, join(root, 'third'), mocked(f).seam));
    assert.equal(sessions[1]!.search().candidates.length, 1);
  } finally { for (const reader of sessions) await reader.close(); }
});

test('v2 attestation receipt signs the outer envelope and remains distinct from schema-v1 synchronization receipts', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture')), mock = mocked(f);
  const receipt = await verifyPublicationManifestOffline(f.manifestBytes, Buffer.from('{}\n'), ROOTS, join(root, 'verify'), mock.seam.execute);
  assert.equal(receipt.schemaVersion, 2);
  assert.equal(receipt.profile, 'experimental-publication-envelope-v2');
  assert.equal(receipt.manifestSha256, digest(f.manifestBytes));
  assert.equal(receipt.datasetSha256, f.manifest.datasetSha256);
  assert.equal(receipt.productionSyncAuthorized, false);
  assert.equal('catalogSha256' in receipt, false);
  const wrong = mocked(f, { innerDigest: true });
  await assert.rejects(verifyPublicationManifestOffline(f.manifestBytes, Buffer.from('{}\n'), ROOTS, join(root, 'verify'), wrong.seam.execute), code('INTEGRITY_FAILURE'));
  await scratchEmpty(join(root, 'verify'));
});

test('session directory admission serializes the retained quota before creating another reader', { timeout: 10000 }, async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture')), scratch = join(root, 'client');
  const parent = join(scratch, 'sessions');
  await mkdir(parent, { recursive: true });
  for (let index = 0; index < 7; index++) await mkdir(join(parent, `publication-retained${index}`));
  const native = filesystem.mkdtemp;
  let attempted = false;
  let escaped: PublicationReader | undefined;
  let nestedFailure: unknown;
  let outer: PublicationReader | undefined;
  t.mock.method(filesystem, 'mkdtemp', async (...args: Parameters<typeof mkdtemp>) => {
    if (String(args[0]) === join(parent, 'publication-') && !attempted) {
      attempted = true;
      try { escaped = await openPublishedMetadata(ROOTS, scratch, mocked(f).seam); }
      catch (error) { nestedFailure = error; }
    }
    return native(...args);
  });
  syncBuiltinESMExports();
  try {
    outer = await openPublishedMetadata(ROOTS, scratch, mocked(f).seam);
    assert.equal(attempted, true);
    assert.ok(code('RESOURCE_LIMIT')(nestedFailure), 'Nested admission must fail while the directory quota is claimed.');
    assert.equal(escaped, undefined);
    assert.equal((await readdir(parent)).length, 8, 'Seven retained directories plus one admitted reader; no lingering lock.');
    assert.equal(outer.search().candidates.length, 1);
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    await escaped?.close(); await outer?.close();
  }
});

test('failure to establish a created session identity is visible and never deletes an unproven directory', async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture')), scratch = join(root, 'client');
  const native = filesystem.lstat;
  t.mock.method(filesystem, 'lstat', async (...args: Parameters<typeof filesystem.lstat>) => {
    if (String(args[0]).startsWith(join(scratch, 'sessions', 'publication-'))) {
      throw Object.assign(new Error('private filesystem detail'), { code: 'EACCES' });
    }
    return native(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(openPublishedMetadata(ROOTS, scratch, mocked(f).seam), error =>
      error instanceof WinbinError && /manual inspection/.test(error.message) && !error.message.includes('private filesystem detail'));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  const entries = await readdir(join(scratch, 'sessions'), { withFileTypes: true });
  assert.equal(entries.length, 1);
  assert.ok(entries[0]!.isDirectory());
  assert.deepEqual(await readdir(join(scratch, 'sessions', entries[0]!.name)), []);
});

for (const boundary of ['shard', 'generation'] as const) {
  test(`native bridge rejects rights expiry during ${boundary} staging before activation`, { timeout: 10000 }, async t => {
    const root = await temporary(t), f = await fixture(join(root, 'fixture'));
    const review = JSON.parse(f.documents.get('rights-review.json')!.toString());
    review.ownership.validUntil = '2026-12-03T12:00:01.000Z';
    f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n')); refresh(f);
    const path = join(root, 'store'), store = await GenerationStore.open(path);
    await store.configurePolicy({ mode: 'full' });
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-03T12:00:00.000Z') });
    const nativeLink = filesystem.link;
    let advanced = false;
    t.mock.method(filesystem, 'link', async (...args: Parameters<typeof filesystem.link>) => {
      const target = String(args[1]);
      if (!advanced && (boundary === 'shard' ? target.endsWith('.sqlite') : basename(target) === 'gen-1.json')) {
        advanced = true; t.mock.timers.tick(2000);
      }
      return nativeLink(...args);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, mocked(f).seam), code('INTEGRITY_FAILURE'));
      assert.equal(advanced, true, 'The review expires during the selected immutable-file staging boundary.');
      const status = await store.status();
      assert.equal(status.currentGeneration, null); assert.equal(status.stale, true);
      assert.equal(status.lastErrorCode, 'INTEGRITY_FAILURE');
    } finally {
      t.mock.restoreAll(); t.mock.timers.reset(); syncBuiltinESMExports();
    }
  });
}

test('native bridge records fresh admission time after delayed but still eligible shard staging', { timeout: 10000 }, async t => {
  const root = await temporary(t), f = await fixture(join(root, 'fixture'));
  const review = JSON.parse(f.documents.get('rights-review.json')!.toString());
  review.ownership.validUntil = '2026-12-03T12:00:10.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n')); refresh(f);
  const path = join(root, 'store'), store = await GenerationStore.open(path);
  await store.configurePolicy({ mode: 'full' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-03T12:00:00.000Z') });
  const nativeLink = filesystem.link;
  let advanced = false;
  t.mock.method(filesystem, 'link', async (...args: Parameters<typeof filesystem.link>) => {
    if (!advanced && String(args[1]).endsWith('.sqlite')) { advanced = true; t.mock.timers.tick(2000); }
    return nativeLink(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.equal((await syncPublishedMetadata(store, ROOTS, join(root, 'native'), {}, mocked(f).seam)).updated, true);
    assert.equal(advanced, true);
    const record = JSON.parse(await readFile(join(path, 'generations', 'gen-1.json'), 'utf8'));
    assert.equal(record.activatedAt, '2026-12-03T12:00:02.000Z');
  } finally {
    t.mock.restoreAll(); t.mock.timers.reset(); syncBuiltinESMExports();
  }
});
