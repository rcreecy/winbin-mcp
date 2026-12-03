import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { decodeCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { decodePublicationManifest } from '../src/publication-manifest.js';
import { preparePublication } from '../src/publication-preparation.js';
import { buildLocalBundle } from '../src/shard.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
const revision = 'a'.repeat(40);
const proposed = { releaseId: '101', shardAssetId: '202' }; // Synthetic, not actual GitHub reservations.
const now = '2026-12-03T12:00:00.000Z';
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(await realpath(tmpdir()), 'winbin-preparation-test-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const evidence = JSON.parse((await readFile(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url))).toString());
  const checkpoint = decodeCheckpoint(encodeCheckpoint(evidence.durableState.checkpoint));
  const bundle = await buildLocalBundle(checkpoint, join(root, 'build'), revision);
  const documents = new Map<string, Buffer>();
  for (const [file, source] of [['LICENSE-DATABASE.txt', '../../LICENSES/ODC-By-1.0.txt'],
    ['LICENSE-DOCUMENTATION.txt', '../../LICENSES/CC-BY-4.0.txt'], ['NOTICE.txt', '../../NOTICE'], ['CITATION.cff', '../../CITATION.cff']]) {
    documents.set(file!, await readFile(new URL(source!, import.meta.url)));
  }
  const review = JSON.parse((await readFile(new URL('../../docs/development/evidence/m4-rights-review.draft.json', import.meta.url))).toString());
  // Real local metadata inputs, but all positive rights/ownership assertions below are synthetic test claims only.
  review.indexerRevision = revision;
  review.shardSha256 = digest(bundle.sqliteBytes);
  review.ownership = { decision: 'approved', reviewer: 'Synthetic test reviewer', evidenceReference: 'synthetic-review-fixture',
    reviewedAt: '2000-01-01T00:00:00.000Z', validUntil: '2099-12-31T23:59:59.999Z' };
  for (const field of review.fields) Object.assign(field, { decision: 'approved', termsUrl: 'https://www.microsoft.com/synthetic-terms',
    termsSha256: 'f'.repeat(64), rightsHolder: 'Synthetic fixture holder', contentsTerms: 'Synthetic assessment only',
    noticesSha256: digest(documents.get('NOTICE.txt')!) });
  documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n'));
  const approval = () => digest(documents.get('rights-review.json')!);
  const prepare = () => preparePublication(bundle, documents, proposed, join(root, 'check'), approval(), now);
  return { root, bundle, documents, review, approval, prepare };
}

test('offline preparation produces exactly seven deterministic candidate assets without rewriting v1 bytes', async t => {
  const f = await fixture(t); const original = Buffer.from(f.bundle.catalogBytes);
  const first = await f.prepare(); const second = await f.prepare();
  assert.equal(first.phase, 'candidate-only'); assert.equal(first.attested, false);
  assert.equal(first.publicationAuthorized, false); assert.equal(first.releaseVerified, false);
  assert.equal(first.assets.size, 7); assert.deepEqual(first, second);
  assert.deepEqual(f.bundle.catalogBytes, original); assert.equal(decodeCatalog(original).publication.state, 'unpublished');
  const bytes = first.assets.get('catalog.json')!; const manifest = decodePublicationManifest(bytes);
  assert.equal(manifest.dataset.generation, 1); assert.equal(manifest.citation.dataReleaseId, proposed.releaseId);
  assert.equal(first.signingSubject.sha256, digest(bytes)); assert.notEqual(first.signingSubject.sha256, manifest.datasetSha256);
  assert.deepEqual(first.assets.get(manifest.dataset.shards[0].file), f.bundle.shardBytes);
  assert.equal([...first.assets.keys()].some(name => /\.(dll|pdb|cab|exe|msu)$/i.test(name)), false);
});

test('preparation defaults to denial and rejects unresolved or expired review even with its supplied digest', async t => {
  const f = await fixture(t);
  await assert.rejects(preparePublication(f.bundle, f.documents, proposed, join(f.root, 'check')), code('UNSUPPORTED'));
  const actualDraft = await readFile(new URL('../../docs/development/evidence/m4-rights-review.draft.json', import.meta.url));
  f.documents.set('rights-review.json', actualDraft);
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
  f.review.ownership.validUntil = '2001-01-01T00:00:00.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation refuses fabricated or mutated local origins before importing SQLite', async t => {
  const f = await fixture(t);
  await assert.rejects(preparePublication({ ...f.bundle }, f.documents, proposed, join(f.root, 'check'), f.approval(), now), code('UNSUPPORTED'));
  f.bundle.shardBytes[0] = 0;
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation validates document inventory, bounds and canonical legal bytes', async t => {
  const f = await fixture(t); const original = f.documents.get('NOTICE.txt')!;
  f.documents.set('NOTICE.txt', Buffer.alloc(65537));
  await assert.rejects(f.prepare(), code('RESOURCE_LIMIT'));
  f.documents.set('NOTICE.txt', original); f.documents.set('unexpected.dll', Buffer.alloc(1));
  await assert.rejects(f.prepare(), code('INVALID_INPUT'));
  f.documents.delete('unexpected.dll'); const legal = f.documents.get('LICENSE-DATABASE.txt')!; legal[0] = legal[0]! ^ 1;
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation binds review to the actual indexed source, revision and shard', async t => {
  const f = await fixture(t);
  f.review.fields[0].sourceId = 'https://www.microsoft.com/wrong-source';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
  const second = await fixture(t); second.review.indexerRevision = 'b'.repeat(40);
  second.documents.set('rights-review.json', Buffer.from(JSON.stringify(second.review)));
  await assert.rejects(second.prepare(), code('INTEGRITY_FAILURE'));
  second.review.indexerRevision = revision; second.review.shardSha256 = '0'.repeat(64);
  second.documents.set('rights-review.json', Buffer.from(JSON.stringify(second.review)));
  await assert.rejects(second.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation captures bounded document bytes once before asynchronous local validation', async t => {
  const f = await fixture(t); const original = Buffer.from(f.documents.get('NOTICE.txt')!);
  const promise = f.prepare(); f.documents.get('NOTICE.txt')!.fill(0);
  const prepared = await promise;
  assert.deepEqual(prepared.assets.get('NOTICE.txt'), original);
});

test('preparation rejects malformed release identities without claiming a real reservation', async t => {
  const f = await fixture(t);
  for (const binding of [{ ...proposed, releaseId: '../1' }, { ...proposed, shardAssetId: '0' }, { ...proposed, extra: true }]) {
    await assert.rejects(preparePublication(f.bundle, f.documents, binding, join(f.root, 'check'), f.approval(), now), code('INVALID_INPUT'));
  }
});

for (const primaryFailure of [true, false]) {
  test(`preparation safely reports denied cleanup ${primaryFailure ? 'while preserving the primary integrity code' : 'after otherwise successful validation'}`, async t => {
    const f = await fixture(t);
    if (primaryFailure) {
      f.review.fields[0].sourceId = 'https://www.microsoft.com/wrong-source';
      f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
    }
    const nativeRm = filesystem.rm;
    let denied = false;
    t.mock.method(filesystem, 'rm', async (...args: Parameters<typeof filesystem.rm>) => {
      const target = String(args[0]);
      if (target.startsWith(join(f.root, 'check')) && basename(target).startsWith('winbin-shard-')) {
        denied = true;
        throw Object.assign(new Error(`Synthetic private cleanup detail: ${target}`), { code: 'EACCES' });
      }
      return nativeRm(...args);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(f.prepare(), error => {
        assert.ok(error instanceof WinbinError, 'Cleanup errors must remain safely typed.');
        if (primaryFailure) assert.equal(error.code, 'INTEGRITY_FAILURE');
        assert.match(error.message, /manual inspection/i);
        assert.equal(error.message.includes('Synthetic private cleanup detail'), false);
        assert.equal(error.message.includes(f.root), false);
        return true;
      });
      assert.equal(denied, true);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
}
